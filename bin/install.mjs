#!/usr/bin/env node
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isRestricted, readCodexDefaults } from '../lib/command-parse.mjs';
import { canonicalHome, pathIdentity, realPath } from '../lib/home-path.mjs';
import { applyInstall, planInstall } from '../lib/install-files.mjs';
import { installDir, manifestName } from '../lib/install-manifest.mjs';

const help = 'Uso: claude-codex-delegation [install] [--dry-run] [--status] [--uninstall] [--yes] [--home <directorio>] [--help]';

function versionIn(dir) {
  try { return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version; } catch { return null; }
}

// Solo lectura: reutiliza el plan de instalación para saber qué difiere de este paquete.
function status(homeDir, packageRoot, stdout) {
  const claude = join(homeDir, '.claude');
  const installed = existsSync(join(claude, manifestName));
  const current = installed
    ? versionIn(join(claude, installDir)) ?? 'desconocida (anterior a 2.2.0)' : 'no instalado';
  const lines = [`Instalada: ${current}`, `Este paquete: ${versionIn(packageRoot)}`];
  if (installed) {
    const plan = planInstall(homeDir, packageRoot, false);
    lines.push(...plan.notices);
    if (!plan.changes.length) lines.push('Todo al día.');
    else lines.push('Pendiente:', ...plan.changes.map((change) => change.message));
  }
  stdout.write(lines.join('\n') + '\n');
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

export async function run(argv, {
  stdin = process.stdin,
  stdout = process.stdout,
  stderr = process.stderr,
  nowSec = Math.floor(Date.now() / 1000),
  packageRoot = fileURLToPath(new URL('../', import.meta.url)),
} = {}) {
  const subcommand = argv[0] === 'install' ? argv[0] : null;
  const string = { type: 'string' };
  const boolean = { type: 'boolean' };
  let values;
  try {
    ({ values } = parseArgs({
      args: subcommand ? argv.slice(1) : argv,
      options: {
        home: string, help: boolean, 'dry-run': boolean, status: boolean, uninstall: boolean, yes: boolean,
      },
    }));
    if (values.home === '') throw new Error('--home requiere un directorio.');
    if (values.status && values.uninstall) throw new Error('--status no se combina con --uninstall.');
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
  try {
    const homeDir = canonicalHome(values.home ?? homedir());
    if (values.status) {
      status(homeDir, packageRoot, stdout);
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
