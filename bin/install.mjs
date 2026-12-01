#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import {
  constants, copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync,
  rmSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { grantBudget } from '../lib/budget-cmd.mjs';
import { isRestricted, readCodexDefaults } from '../lib/command-parse.mjs';
import {
  parseSettingsText, planClaudeMdChange, planSettingsChange, removeClaudeMdLine, removeInstalled,
} from '../lib/install-plan.mjs';
import { readCodexQuota } from '../lib/quota-codex.mjs';

const directoryName = 'claude-codex-delegation';
const rulesName = 'CODEXDELEGATION.md';
const backupStamp = /^\d{8}-\d{6}$/;
const help = [
  'Uso: claude-codex-delegation [install] [--dry-run] [--uninstall] [--yes] [--home <directorio>] [--help]',
  '     claude-codex-delegation budget --codex-pct <n> --delegations <n> [--background <n>] --session <id> [--home <directorio>]',
].join('\n');

function readOptional(path) {
  try {
    return readFileSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function exists(path) {
  return Boolean(lstatSync(path, { throwIfNoEntry: false }));
}

function jsonText(settings) {
  return JSON.stringify(settings, null, 2) + '\n';
}

function originalFromBackup(path, matches) {
  const prefix = basename(path) + '.bak-';
  const names = readdirSync(dirname(path)).filter((name) =>
    name.startsWith(prefix) && backupStamp.test(name.slice(prefix.length)));
  // Only restore a backup whose installation reproduces the current bytes.
  for (const name of names.sort().reverse()) {
    const original = readFileSync(join(dirname(path), name), 'utf8');
    if (matches(original)) return original;
  }
  return null;
}

function backup(path, nowSec) {
  for (let sec = nowSec; ; sec += 1) {
    const stamp = new Date(sec * 1000).toISOString().slice(0, 19).replaceAll(':', '').replaceAll('-', '').replace('T', '-');
    try {
      copyFileSync(path, `${path}.bak-${stamp}`, constants.COPYFILE_EXCL);
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

function writeAtomic(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  const temp = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
  try {
    const mode = lstatSync(path, { throwIfNoEntry: false })?.mode;
    writeFileSync(temp, data, { flag: 'wx', mode });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

function planCopy(source, path, changes) {
  if (lstatSync(source).isDirectory()) {
    for (const name of readdirSync(source)) planCopy(join(source, name), join(path, name), changes);
    return;
  }
  const data = readFileSync(source);
  const current = readOptional(path);
  if (!current?.equals(data)) changes.push({ path, data, message: `Copiar ${path}` });
}

function planInstall(homeDir, packageRoot, uninstall) {
  const claude = join(homeDir, '.claude');
  const installed = join(claude, directoryName);
  const rules = join(claude, rulesName);
  const settingsPath = join(claude, 'settings.json');
  const claudeMd = join(claude, 'CLAUDE.md');
  const files = { guard: join(installed, 'hooks', 'delegation-guard.mjs').split(sep).join('/') };
  const settingsText = readOptional(settingsPath)?.toString() ?? null;
  const mdText = readOptional(claudeMd)?.toString() ?? null;
  const settings = parseSettingsText(settingsText ?? '');
  const config = [];
  const assets = [];

  if (uninstall) {
    const next = removeInstalled(settings);
    if (!isDeepStrictEqual(settings, next)) {
      const original = originalFromBackup(settingsPath, (candidate) => {
        let previous;
        try {
          previous = parseSettingsText(candidate);
        } catch {
          return false;
        }
        const plan = planSettingsChange(previous, files);
        return plan.changes.length && isDeepStrictEqual(previous, removeInstalled(previous))
          && jsonText(plan.next) === settingsText;
      });
      config.push({
        path: settingsPath, before: settingsText, data: original ?? jsonText(next),
        message: 'settings.json: quitar de PreToolUse el comando del guard',
      });
    }

    const nextMd = removeClaudeMdLine(mdText ?? '');
    if (nextMd !== (mdText ?? '')) {
      config.push({
        path: claudeMd, before: mdText, data: nextMd,
        message: `CLAUDE.md: quitar la línea @${rulesName}`,
      });
    }
    for (const path of [rules, installed]) {
      if (exists(path)) assets.push({ path, message: `Eliminar ${path}` });
    }
  } else {
    const settingsPlan = planSettingsChange(settings, files);
    if (settingsPlan.changes.length) {
      config.push({
        path: settingsPath, before: settingsText, data: jsonText(settingsPlan.next),
        message: settingsPlan.changes[0],
      });
    }
    const mdPlan = planClaudeMdChange(mdText ?? '');
    if (mdPlan.changed) {
      config.push({
        path: claudeMd, before: mdText, data: mdPlan.next,
        message: `CLAUDE.md: añadir la línea @${rulesName}`,
      });
    }
    for (const name of ['hooks', 'lib', 'agent-quota.mjs']) {
      planCopy(join(packageRoot, name), join(installed, name), assets);
    }
    planCopy(join(packageRoot, rulesName), rules, assets);
  }
  return { config, assets };
}

async function confirm(stdin, stdout) {
  stdout.write('¿Aplicar estos cambios? [s/N] ');
  const lines = createInterface({ input: stdin, crlfDelay: Infinity });
  try {
    for await (const line of lines) return /^(s|si|sí|y|yes)$/i.test(line.trim());
    return false;
  } finally {
    lines.close();
  }
}

function budgetOptions(values) {
  if (!values.session?.trim()) throw new Error('Falta --session <id>.');
  const codexPct = Number(values['codex-pct']);
  const delegations = Number(values.delegations);
  const background = Number(values.background ?? 1);
  if (!Number.isFinite(codexPct) || codexPct <= 0) throw new Error('--codex-pct debe ser un número positivo.');
  if (!Number.isInteger(delegations) || delegations <= 0) throw new Error('--delegations debe ser un entero positivo.');
  if (!Number.isInteger(background) || background <= 0) throw new Error('--background debe ser un entero positivo.');
  return { sessionId: values.session, codexPct, delegations, background };
}

export async function run(argv, {
  stdin = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr,
  nowSec = Math.floor(Date.now() / 1000),
  packageRoot = fileURLToPath(new URL('../', import.meta.url)),
} = {}) {
  const subcommand = ['install', 'budget'].includes(argv[0]) ? argv[0] : null;
  const isBudget = subcommand === 'budget';
  const string = { type: 'string' };
  const boolean = { type: 'boolean' };
  let values;
  let budget;
  try {
    ({ values } = parseArgs({
      args: subcommand ? argv.slice(1) : argv,
      options: {
        home: string, help: boolean,
        ...(isBudget
          ? { 'codex-pct': string, delegations: string, background: string, session: string }
          : { 'dry-run': boolean, uninstall: boolean, yes: boolean }),
      },
    }));
    if (values.home === '') throw new Error('--home requiere un directorio.');
    if (isBudget && !values.help) budget = budgetOptions(values);
  } catch (error) {
    const option = error.message.match(/--[\w-]+/)?.[0];
    if (error.code?.startsWith('ERR_PARSE_ARGS')) {
      stderr.write(option ? `Opción inválida o incompleta: ${option}.\n`
        : 'Opciones inválidas o incompletas. Consulta --help.\n');
    } else {
      stderr.write(`${error.message}\n`);
    }
    return 2;
  }
  if (values.help) {
    stdout.write(help + '\n');
    return 0;
  }
  const homeDir = resolve(values.home ?? homedir());
  try {
    if (isBudget) {
      const weekly = readCodexQuota({ homeDir, nowSec }).sevenDay;
      const used = weekly?.usedPct;
      if (weekly?.expired || !Number.isFinite(used) || used < 0 || used > 100) {
        stderr.write('No se pudo leer la cuota semanal de Codex. Presupuesto sin conceder.\n');
        return 1;
      }
      const limits = grantBudget({
        ...budget, statePath: join(homeDir, '.claude', 'delegation-state.json'),
        nowSec, currentCodexUsedPct: used,
      });
      stdout.write(`Presupuesto concedido: ${limits.codexPctLimit} % de Codex, ${limits.delegationsLimit} delegaciones y ${limits.backgroundLimit} en segundo plano. Caduca en 4 horas o al terminar la sesión.\n`);
      return 0;
    }

    const { config, assets } = planInstall(homeDir, packageRoot, values.uninstall);
    const defaults = readCodexDefaults({ homeDir });
    if (isRestricted(null, null, defaults)) {
      stdout.write(`Aviso: config.toml tiene un ajuste restringido por defecto (${[defaults.model, defaults.effort].filter(Boolean).join(', ')}).\n`);
    }
    const changes = [...config, ...assets];
    if (!changes.length) {
      stdout.write(values.uninstall ? 'No hay cambios que desinstalar.\n' : 'Ya instalado.\n');
      return 0;
    }
    for (const { message } of changes) stdout.write(message + '\n');
    if (values['dry-run']) return 0;
    if (!values.yes && !(await confirm(stdin, stdout))) {
      stdout.write('Cambios cancelados.\n');
      return 1;
    }

    for (const { path, before } of config) {
      if ((readOptional(path)?.toString() ?? null) !== before) {
        throw new Error(`${basename(path)} cambió después de la vista previa. Vuelve a ejecutar el comando.`);
      }
    }
    for (const { path, before } of config) {
      if (before !== null) backup(path, nowSec);
    }
    if (!values.uninstall) {
      for (const { path, data } of assets) writeAtomic(path, data);
    }
    for (const { path, data } of config) writeAtomic(path, data);
    if (values.uninstall) {
      for (const { path } of assets) rmSync(path, { recursive: true, force: true });
    }
    return 0;
  } catch (error) {
    stderr.write(`Error: ${error.message}\n`);
    return 1;
  }
}

if (process.argv[1] && exists(resolve(process.argv[1]))
  && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  process.exitCode = await run(process.argv.slice(2));
}
