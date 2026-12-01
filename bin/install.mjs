#!/usr/bin/env node
import { lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { grantBudget } from '../lib/budget-cmd.mjs';
import { isRestricted, readCodexDefaults } from '../lib/command-parse.mjs';
import { canonicalHome, inspectHomeFile, pathIdentity, realPath } from '../lib/home-path.mjs';
import { applyInstall, planInstall } from '../lib/install-files.mjs';
import { readCodexQuota } from '../lib/quota-codex.mjs';

const help = [
  'Uso: claude-codex-delegation [install] [--dry-run] [--uninstall] [--yes] [--home <directorio>] [--help]',
  '     claude-codex-delegation budget --codex-pct <n> --delegations <n> [--background <n>] --session <id> [--home <directorio>]',
].join('\n');

const budgetHelp = [
  'Pide a Claude el id para --session. Claude puede leerlo de su sesión.',
  'Ejecuta el comando desde PowerShell, en la raíz del repositorio.',
  '  $sessionId = Read-Host \'Id de la sesión de Claude\'; node ./bin/install.mjs budget --codex-pct 10 --delegations 5 --background 1 --session "$sessionId"',
].join('\n');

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
  const sessionId = values.session;
  if (!sessionId?.trim()) throw new Error('Falta --session <id>.');
  if (sessionId !== sessionId.trim()) throw new Error('--session no admite espacios en blanco al principio ni al final.');
  const codexPct = Number(values['codex-pct']);
  const delegations = Number(values.delegations);
  const background = Number(values.background ?? 1);
  if (!Number.isFinite(codexPct) || codexPct <= 0 || codexPct > 100) throw new Error('--codex-pct debe ser mayor que 0 y como máximo 100.');
  if (!Number.isSafeInteger(delegations) || delegations <= 0) throw new Error('--delegations debe ser un entero positivo seguro.');
  if (!Number.isSafeInteger(background) || background <= 0) throw new Error('--background debe ser un entero positivo seguro.');
  return { sessionId, codexPct, delegations, background };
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
    if (isBudget) stdout.write('\n' + budgetHelp + '\n');
    return 0;
  }
  try {
    const homeDir = canonicalHome(values.home ?? homedir());
    if (isBudget) {
      const statePath = join(homeDir, '.claude', 'delegation-state.json');
      inspectHomeFile(homeDir, statePath);
      const weekly = readCodexQuota({ homeDir, nowSec }).sevenDay;
      const used = weekly?.usedPct;
      if (weekly?.expired || !Number.isFinite(used) || used < 0 || used > 100) {
        stderr.write('No se pudo leer la cuota semanal de Codex. Presupuesto sin conceder.\n');
        return 1;
      }
      const limits = grantBudget({
        ...budget, statePath,
        nowSec, currentCodexUsedPct: used,
      });
      stdout.write(`Presupuesto concedido: ${limits.codexPctLimit} % de Codex, ${limits.delegationsLimit} delegaciones y ${limits.backgroundLimit} en segundo plano. Caduca en 4 horas o al terminar la sesión.\n`);
      return 0;
    }

    let plan;
    try {
      plan = planInstall(homeDir, packageRoot, values.uninstall);
    } catch (error) {
      if (!values.uninstall) throw new Error(error.message + ' Configuración intacta.');
      throw error;
    }
    const defaults = readCodexDefaults({ homeDir });
    if (isRestricted(null, null, defaults)) {
      stdout.write(`Aviso: config.toml tiene un ajuste restringido por defecto (${[defaults.model, defaults.effort].filter(Boolean).join(', ')}).\n`);
    }
    for (const notice of plan.notices) stdout.write(notice + '\n');
    const changes = [...plan.changes, ...(plan.metadata ? [plan.metadata] : [])];
    if (!changes.length) {
      stdout.write(values.uninstall ? 'No hay cambios que desinstalar.\n' : 'Ya instalado.\n');
      return 0;
    }
    for (const { message } of changes) stdout.write(message + '\n');
    if (values['dry-run']) return 0;
    if (!values.yes) {
      if (!stdin.isTTY) {
        stderr.write('Se necesita una terminal para confirmar los cambios. Usa --yes para autorizarlos sin interacción.\n');
        return 1;
      }
      if (!(await confirm(stdin, stdout))) {
        stdout.write('Cambios cancelados.\n');
        return 1;
      }
    }

    applyInstall(homeDir, plan, values.uninstall, nowSec);
    return 0;
  } catch (error) {
    stderr.write(`Error: ${error.message}\n`);
    return 1;
  }
}

if (process.argv[1] && lstatSync(resolve(process.argv[1]), { throwIfNoEntry: false })
  && pathIdentity(fileURLToPath(import.meta.url)) === pathIdentity(realPath(process.argv[1]))) {
  process.exitCode = await run(process.argv.slice(2));
}
