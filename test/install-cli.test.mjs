import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import {
  copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { run } from '../bin/install.mjs';

const nowSec = Date.parse('2026-11-30T22:10:00Z') / 1000;
const rtk = { matcher: 'Bash', hooks: [{ type: 'command', command: 'rtk hook claude' }] };
const originalSettings = '\uFEFF' + JSON.stringify({
  hooks: { PreToolUse: [rtk] }, statusLine: { type: 'command', command: 'status' },
}, null, 4) + '\r\n';
const originalClaude = '# Reglas\r\nTexto sin salto final';
const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const manifestName = 'install-manifest.json';

function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'ccd install-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const claude = join(home, '.claude');
  const settings = join(claude, 'settings.json');
  const claudeMd = join(claude, 'CLAUDE.md');
  const installed = join(claude, 'claude-codex-delegation');
  const guard = join(installed, 'hooks', 'delegation-guard.mjs');
  const state = join(claude, 'delegation-state.json');
  function seed() {
    mkdirSync(claude);
    writeFileSync(settings, originalSettings);
    writeFileSync(claudeMd, originalClaude);
  }
  async function cli(args, input = '', time = nowSec, isTTY = false) {
    let stdout = '';
    let stderr = '';
    const code = await run([...args, '--home', home], {
      stdin: Object.assign(Readable.from(typeof input === 'string' ? (input ? [input] : []) : input), { isTTY }),
      stdout: { write: (chunk) => { stdout += chunk; } },
      stderr: { write: (chunk) => { stderr += chunk; } },
      nowSec: time,
      packageRoot,
    });
    return { code, stdout, stderr };
  }
  return { home, claude, settings, claudeMd, installed, guard, state, seed, cli };
}

function snapshot(dir) {
  return Object.fromEntries(readdirSync(dir, { withFileTypes: true }).map((entry) => {
    const file = join(dir, entry.name);
    return [entry.name, entry.isDirectory() ? snapshot(file) : readFileSync(file)];
  }));
}

test('CA-18: dry-run de instalación y desinstalación deja intacto el árbol', async (t) => {
  const f = fixture(t);
  f.seed();
  const before = snapshot(f.home);
  const preview = await f.cli(['install', '--dry-run']);
  assert.equal(preview.code, 0, preview.stderr);
  assert.match(preview.stdout, /settings\.json.*PreToolUse/);
  assert.match(preview.stdout, /CLAUDE\.md.*@CODEXDELEGATION\.md/);
  assert.deepEqual(snapshot(f.home), before);
  assert.equal((await f.cli(['--yes'])).code, 0);
  const installed = snapshot(f.home);
  assert.equal((await f.cli(['--uninstall', '--dry-run'])).code, 0);
  assert.deepEqual(snapshot(f.home), installed);
});

test('CA-17 y CA-18: instala, respalda, repite sin cambios y retira solo lo instalado', async (t) => {
  const f = fixture(t);
  f.seed();
  writeFileSync(f.state, '{}\n');
  const result = await f.cli(['install'], 'SÍ\n', nowSec, true);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /¿Aplicar estos cambios\? \[s\/N\]/);
  const settings = JSON.parse(readFileSync(f.settings, 'utf8'));
  assert.deepEqual(settings.hooks.PreToolUse, [
    rtk,
    { matcher: 'Bash|Write|Edit', hooks: [{ type: 'command', command: `node "${f.guard.replaceAll('\\', '/')}"` }] },
  ]);
  assert.deepEqual(settings.statusLine, { type: 'command', command: 'status' });
  assert.equal(readFileSync(f.claudeMd, 'utf8'), `${originalClaude}\r\n\r\n@CODEXDELEGATION.md\r\n`);
  assert.equal(readFileSync(`${f.settings}.bak-20261130-221000`, 'utf8'), originalSettings);
  assert.equal(readFileSync(`${f.claudeMd}.bak-20261130-221000`, 'utf8'), originalClaude);
  for (const relative of ['hooks', 'lib', 'agent-quota.mjs']) {
    assert.ok(statSync(join(f.installed, relative)));
  }
  assert.deepEqual(readFileSync(join(f.claude, 'CODEXDELEGATION.md')),
    readFileSync(join(packageRoot, 'CODEXDELEGATION.md')));

  const before = snapshot(f.home);
  const second = await f.cli(['install']);
  assert.equal(second.code, 0, second.stderr);
  assert.match(second.stdout, /ya instalado/i);
  assert.deepEqual(snapshot(f.home), before);
  const cancelled = await f.cli(['--uninstall'], 'no\nsí\n', nowSec, true);
  assert.equal(cancelled.code, 1);
  assert.deepEqual(snapshot(f.home), before);

  const uninstall = await f.cli(['--uninstall', '--yes']);
  assert.equal(uninstall.code, 0, uninstall.stderr);
  assert.deepEqual(JSON.parse(readFileSync(f.settings, 'utf8')), {
    hooks: { PreToolUse: [rtk] }, statusLine: { type: 'command', command: 'status' },
  });
  assert.equal(readFileSync(f.claudeMd, 'utf8'), originalClaude);
  assert.equal(readFileSync(f.state, 'utf8'), '{}\n');
  assert.throws(() => statSync(f.installed), { code: 'ENOENT' });
  assert.throws(() => statSync(join(f.claude, 'CODEXDELEGATION.md')), { code: 'ENOENT' });
  assert.equal(readdirSync(f.claude).filter((name) => name.includes('.bak-')).length, 2);
});

test('un stdin no interactivo vacío cancela sin crear archivos', async (t) => {
  const f = fixture(t);
  const result = await f.cli([]);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /terminal.*--yes/i);
  assert.deepEqual(snapshot(f.home), {});
});

test('una respuesta afirmativa por tubería no autoriza la escritura', (t) => {
  const f = fixture(t);
  const result = spawnSync(process.execPath, [
    join(packageRoot, 'bin', 'install.mjs'), '--home', f.home,
  ], { input: 'sí\n', encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /terminal.*--yes/i);
  assert.deepEqual(snapshot(f.home), {});
});

test('instalar rechaza .claude enlazado', async (t) => {
  const f = fixture(t);
  const outside = fixture(t);
  symlinkSync(outside.home, f.claude, 'junction');
  const result = await f.cli(['--yes']);
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /enlace/i);
  assert.deepEqual(snapshot(outside.home), {});
});

test('rechaza un ancestro enlazado de los archivos instalados', async (t) => {
  const f = fixture(t);
  const outside = fixture(t);
  mkdirSync(f.installed, { recursive: true });
  symlinkSync(outside.home, join(f.installed, 'hooks'), 'junction');
  const result = await f.cli(['--yes']);
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /enlace/i);
  assert.deepEqual(snapshot(outside.home), {});
});

test('desinstalar rechaza archivos administrados detrás de un ancestro enlazado', async (t) => {
  const f = fixture(t);
  const outside = fixture(t);
  assert.equal((await f.cli(['--yes'])).code, 0);
  const hooks = join(f.installed, 'hooks');
  copyFileSync(f.guard, join(outside.home, 'delegation-guard.mjs'));
  rmSync(f.guard);
  rmSync(hooks, { recursive: true });
  symlinkSync(outside.home, hooks, 'junction');
  const before = readFileSync(f.settings);
  const result = await f.cli(['--uninstall', '--yes']);
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /enlace/i);
  assert.deepEqual(readFileSync(f.settings), before);
  assert.ok(statSync(join(outside.home, 'delegation-guard.mjs')).isFile());
});

test('respalda reemplazos y al retirar conserva archivos editados y ajenos', async (t) => {
  const f = fixture(t);
  mkdirSync(f.installed, { recursive: true });
  const quota = join(f.installed, 'agent-quota.mjs');
  const foreign = join(f.installed, 'ajeno.txt');
  writeFileSync(quota, 'original');
  writeFileSync(foreign, 'ajeno');
  const preview = await f.cli(['--dry-run']);
  assert.match(preview.stdout, /Reemplazar .*agent-quota\.mjs/);
  assert.equal(readFileSync(quota, 'utf8'), 'original');
  const install = await f.cli(['--yes']);
  assert.equal(install.code, 0, install.stderr);
  assert.equal(readFileSync(quota + '.bak-20261130-221000', 'utf8'), 'original');
  writeFileSync(f.guard, 'editado');
  const uninstall = await f.cli(['--uninstall', '--yes']);
  assert.equal(uninstall.code, 0, uninstall.stderr);
  assert.match(uninstall.stdout, /Conservar .*delegation-guard\.mjs/);
  assert.match(uninstall.stdout, /Conservar .*ajeno\.txt/);
  assert.throws(() => statSync(quota), { code: 'ENOENT' });
  assert.equal(readFileSync(quota + '.bak-20261130-221000', 'utf8'), 'original');
  assert.equal(readFileSync(f.guard, 'utf8'), 'editado');
  assert.equal(readFileSync(foreign, 'utf8'), 'ajeno');
});

test('desinstalación limpia retira los archivos y el directorio instalado que creó', async (t) => {
  const f = fixture(t);
  assert.equal((await f.cli(['--yes'])).code, 0);
  assert.equal((await f.cli(['--uninstall', '--yes'])).code, 0);
  for (const path of [f.settings, f.claudeMd, f.installed, join(f.claude, 'CODEXDELEGATION.md')]) {
    assert.throws(() => statSync(path), { code: 'ENOENT' });
  }
  assert.deepEqual(snapshot(f.claude), {});
});

test('sin manifiesto conserva los archivos y comunica que falta prueba de propiedad', async (t) => {
  const f = fixture(t);
  f.seed();
  mkdirSync(join(f.installed, 'hooks'), { recursive: true });
  writeFileSync(f.guard, 'guard de una instalación antigua');
  writeFileSync(f.settings, JSON.stringify({
    hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: `node "${f.guard.replaceAll('\\', '/')}"` }] }] },
  }));
  writeFileSync(f.claudeMd, '@CODEXDELEGATION.md\n');
  writeFileSync(join(f.claude, 'CODEXDELEGATION.md'), 'reglas ajenas');
  writeFileSync(join(f.installed, 'ajeno.txt'), 'ajeno');
  const before = snapshot(f.home);
  const uninstall = await f.cli(['--uninstall', '--yes']);
  assert.equal(uninstall.code, 0, uninstall.stderr);
  assert.match(uninstall.stdout, /conservar.*manifiesto/i);
  assert.deepEqual(snapshot(f.home), before);
});

test('desinstala solo su configuración y conserva la inclusión previa y las ediciones', async (t) => {
  const f = fixture(t);
  f.seed();
  const md = originalClaude + '\n@CODEXDELEGATION.md\n';
  writeFileSync(f.claudeMd, md);
  writeFileSync(f.settings, '{}');
  assert.equal((await f.cli(['--yes'])).code, 0);
  const settings = JSON.parse(readFileSync(f.settings, 'utf8'));
  settings.enabled = true;
  writeFileSync(f.settings, JSON.stringify(settings));
  assert.equal((await f.cli(['--uninstall', '--yes'])).code, 0);
  assert.deepEqual(JSON.parse(readFileSync(f.settings, 'utf8')), { enabled: true });
  assert.equal(readFileSync(f.claudeMd, 'utf8'), md);
});

test('desinstalar conserva los saltos añadidos por el usuario junto a la inclusión', async (t) => {
  const f = fixture(t);
  assert.equal((await f.cli(['--yes'])).code, 0);
  writeFileSync(f.claudeMd, 'Texto del usuario\n\n@CODEXDELEGATION.md\n');
  const uninstall = await f.cli(['--uninstall', '--yes']);
  assert.equal(uninstall.code, 0, uninstall.stderr);
  assert.equal(readFileSync(f.claudeMd, 'utf8'), 'Texto del usuario\n\n');
});

test('instalar, editar, reinstalar y desinstalar conserva las ediciones posteriores', async (t) => {
  const f = fixture(t);
  f.seed();
  assert.equal((await f.cli(['--yes'])).code, 0);
  const command = JSON.parse(readFileSync(f.settings, 'utf8')).hooks.PreToolUse[1].hooks[0].command;
  const edited = { hooks: { PreToolUse: [rtk] }, enabled: true };
  writeFileSync(f.settings, JSON.stringify(edited));
  writeFileSync(f.claudeMd, 'Texto nuevo del usuario\n');
  const reinstall = await f.cli(['--yes']);
  assert.equal(reinstall.code, 0, reinstall.stderr);
  assert.equal(JSON.parse(readFileSync(f.settings, 'utf8')).hooks.PreToolUse[1].hooks[0].command, command);
  assert.equal((await f.cli(['--uninstall', '--yes'])).code, 0);
  assert.deepEqual(JSON.parse(readFileSync(f.settings, 'utf8')), edited);
  assert.equal(readFileSync(f.claudeMd, 'utf8'), 'Texto nuevo del usuario\n');
  assert.equal(readFileSync(f.settings + '.bak-20261130-221000', 'utf8'), originalSettings);
});

test('un fallo durante la copia deja ambos archivos intactos y permite reintentar', async (t) => {
  const f = fixture(t);
  f.seed();
  const before = [readFileSync(f.settings), readFileSync(f.claudeMd)];
  const target = join(f.claude, 'CODEXDELEGATION.md');
  const rename = fs.renameSync;
  const fault = t.mock.method(fs, 'renameSync', (source, dest) => {
    if (dest === target) throw new Error('Fallo de copia inyectado');
    return rename(source, dest);
  });
  syncBuiltinESMExports();
  let result;
  try {
    result = await f.cli(['--yes']);
  } finally {
    fault.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /configuración intacta/i);
  assert.match(result.stderr, /Copiado.*delegation-guard\.mjs/i);
  assert.deepEqual([readFileSync(f.settings), readFileSync(f.claudeMd)], before);
  assert.throws(() => statSync(join(f.installed, manifestName)), { code: 'ENOENT' });
  assert.equal((await f.cli(['--yes'])).code, 0);
  assert.equal((await f.cli(['--uninstall', '--yes'])).code, 0);
  assert.throws(() => statSync(f.installed), { code: 'ENOENT' });
});

test('un fallo al activar conserva la propiedad inicial al reintentar', async (t) => {
  const f = fixture(t);
  const rename = fs.renameSync;
  const fault = t.mock.method(fs, 'renameSync', (source, dest) => {
    if (dest === f.claudeMd) throw new Error('Fallo de activación inyectado');
    return rename(source, dest);
  });
  syncBuiltinESMExports();
  let result;
  try {
    result = await f.cli(['--yes']);
  } finally {
    fault.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Aplicado.*settings\.json/i);
  assert.doesNotMatch(result.stderr, /Aplicado.*CLAUDE\.md/i);
  assert.ok(statSync(f.guard).isFile());
  assert.throws(() => statSync(join(f.installed, manifestName)), { code: 'ENOENT' });
  assert.equal((await f.cli(['--yes'])).code, 0);
  assert.equal((await f.cli(['--uninstall', '--yes'])).code, 0);
  assert.deepEqual(snapshot(f.claude), {});
});

test('comprueba también el hash de los componentes que no se vuelven a copiar', async (t) => {
  const f = fixture(t);
  f.seed();
  mkdirSync(join(f.installed, 'hooks'), { recursive: true });
  copyFileSync(join(packageRoot, 'hooks', 'delegation-guard.mjs'), f.guard);
  const before = [readFileSync(f.settings), readFileSync(f.claudeMd)];
  const rename = fs.renameSync;
  const fault = t.mock.method(fs, 'renameSync', (source, dest) => {
    rename(source, dest);
    if (dest === join(f.claude, 'CODEXDELEGATION.md')) writeFileSync(f.guard, 'corrompido');
  });
  syncBuiltinESMExports();
  let result;
  try {
    result = await f.cli(['--yes']);
  } finally {
    fault.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /hash.*delegation-guard.mjs/i);
  assert.match(result.stderr, /configuración intacta/i);
  assert.deepEqual([readFileSync(f.settings), readFileSync(f.claudeMd)], before);
  assert.throws(() => statSync(join(f.installed, manifestName)), { code: 'ENOENT' });
});

test('un manifiesto v1 permite retirar la configuración de forma quirúrgica', async (t) => {
  const f = fixture(t);
  f.seed();
  assert.equal((await f.cli(['--yes'])).code, 0);
  const path = join(f.installed, manifestName);
  const { initial, containers, files, config, directories } = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, JSON.stringify({
    version: 1, initial, containers, files: { ...files, ...config }, directories,
  }));
  const settings = { hooks: { PreToolUse: [rtk] }, enabled: true };
  const current = JSON.parse(readFileSync(f.settings, 'utf8'));
  writeFileSync(f.settings, JSON.stringify({ ...settings, hooks: current.hooks }));
  const result = await f.cli(['--uninstall', '--yes']);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(readFileSync(f.settings, 'utf8')), settings);
  assert.equal(readFileSync(f.claudeMd, 'utf8'), originalClaude);
  assert.equal(readFileSync(f.settings + '.bak-20261130-221000', 'utf8'), originalSettings);
});

test('un manifiesto con un módulo ajeno impide toda desinstalación', async (t) => {
  const f = fixture(t);
  assert.equal((await f.cli(['--yes'])).code, 0);
  const manifestPath = join(f.installed, manifestName);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const relative = 'lib/ajeno.mjs';
  writeFileSync(join(f.installed, relative), 'ajeno');
  manifest.files['claude-codex-delegation/' + relative] = {
    original: null, backups: [], hash: createHash('sha256').update('ajeno').digest('hex'),
  };
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const before = snapshot(f.home);
  const result = await f.cli(['--uninstall', '--yes']);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /manifiesto.*inválido/i);
  assert.deepEqual(snapshot(f.home), before);
});

test('rechaza un home UNC antes de resolverlo', async () => {
  let stderr = '';
  const code = await run(['--yes', '--home', String.raw`\\ccd-host\ccd-share`], {
    stderr: { write: (chunk) => { stderr += chunk; } },
  });
  assert.equal(code, 1);
  assert.match(stderr, /home.*UNC/i);
});

test('dos grafías del home y del guard registran un solo hook en Windows', { skip: process.platform !== 'win32' }, async (t) => {
  const f = fixture(t);
  assert.equal((await f.cli(['--yes'])).code, 0);
  const settings = JSON.parse(readFileSync(f.settings, 'utf8'));
  const hook = settings.hooks.PreToolUse[0].hooks[0];
  hook.command = 'node "' + (f.home.toUpperCase() + f.guard.slice(f.home.length)).replaceAll('\\', '/') + '"';
  writeFileSync(f.settings, JSON.stringify(settings));
  const child = spawnSync(process.execPath, [
    join(packageRoot, 'bin', 'install.mjs'), '--home', f.home.toUpperCase(), '--yes',
  ], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(readFileSync(f.settings, 'utf8')).hooks.PreToolUse, settings.hooks.PreToolUse);
  assert.equal(JSON.parse(readFileSync(join(f.installed, manifestName), 'utf8')).command, hook.command);
  hook.command = 'node "' + f.guard.replaceAll('\\', '/').toLowerCase() + '"';
  writeFileSync(f.settings, JSON.stringify(settings));
  assert.equal((await f.cli(['--uninstall', '--yes'])).code, 0);
  assert.throws(() => statSync(f.settings), { code: 'ENOENT' });
});

test('rechaza un home con caracteres que el shell expandiría en el comando registrado', async (t) => {
  const f = fixture(t);
  const special = join(f.home, '$CCD_HOME');
  mkdirSync(special);
  const child = spawnSync(process.execPath, [
    join(packageRoot, 'bin', 'install.mjs'), '--home', special, '--yes',
  ], { cwd: f.home, encoding: 'utf8' });
  assert.equal(child.status, 1, child.stderr);
  assert.match(child.stderr, /comando.*ruta|ruta.*comando/i);
  assert.deepEqual(snapshot(special), {});
});

test('usa el home canónico al registrar el hook desde un alias', (t) => {
  const f = fixture(t);
  const alias = join(fixture(t).home, 'alias');
  symlinkSync(f.home, alias, 'junction');
  const child = spawnSync(process.execPath, [
    join(packageRoot, 'bin', 'install.mjs'), '--home', alias, '--yes',
  ], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  const command = JSON.parse(readFileSync(f.settings, 'utf8')).hooks.PreToolUse[0].hooks[0].command;
  assert.equal(command, 'node "' + f.guard.replaceAll('\\', '/') + '"');
});

test('comprueba de nuevo el home canónico después de confirmar', async (t) => {
  const f = fixture(t);
  const outside = fixture(t);
  const previous = join(fixture(t).home, 'original');
  async function* answer() {
    renameSync(f.home, previous);
    symlinkSync(outside.home, f.home, 'junction');
    yield 'sí\n';
  }
  const install = await f.cli([], answer(), nowSec, true);
  assert.equal(install.code, 1, install.stderr);
  assert.match(install.stderr, /home.*canónico/i);
  assert.deepEqual(snapshot(outside.home), {});
});

test('settings.json inválido detiene la instalación sin tocar el archivo', async (t) => {
  const f = fixture(t);
  f.seed();
  writeFileSync(f.settings, '\uFEFF{ roto\r\n');
  const before = snapshot(f.home);
  const result = await f.cli(['--yes']);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /settings\.json.*inválido/i);
  assert.deepEqual(snapshot(f.home), before);
});

test('CA-19: avisa del esfuerzo xhigh y conserva config.toml', async (t) => {
  const f = fixture(t);
  const codex = join(f.home, '.codex');
  mkdirSync(codex);
  const config = join(codex, 'config.toml');
  const original = 'model_reasoning_effort = "xhigh"\r\n';
  writeFileSync(config, original);
  const result = await f.cli(['--yes']);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout + result.stderr, /restringid[^\n]*xhigh/i);
  assert.equal(readFileSync(config, 'utf8'), original);
});

test('el comando registrado usa el estado del home con espacios sin CCD_HOME', async (t) => {
  const f = fixture(t);
  const processHome = fixture(t).home;
  const env = { ...process.env, HOME: processHome, USERPROFILE: processHome };
  delete env.CCD_HOME;
  const result = spawnSync(process.execPath, [
    join(packageRoot, 'bin', 'install.mjs'), 'install', '--home', f.home, '--yes',
  ], { cwd: f.home, encoding: 'utf8', env });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readFileSync(f.claudeMd, 'utf8'), '@CODEXDELEGATION.md\n');
  const registered = JSON.parse(readFileSync(f.settings, 'utf8')).hooks.PreToolUse[0].hooks[0].command;
  assert.match(registered, /ccd install-/);
  function invoke(command, hookCommand = registered) {
    const child = spawnSync(hookCommand, {
      cwd: processHome, env, encoding: 'utf8', shell: true,
      input: JSON.stringify({
        session_id: 'sesion-1', cwd: f.home, tool_name: 'Bash', tool_input: { command },
      }),
    });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    return child.stdout;
  }
  assert.equal(invoke('git status'), '');
  const sessions = join(f.home, '.codex', 'sessions');
  mkdirSync(sessions, { recursive: true });
  copyFileSync(join(packageRoot, 'test', 'fixtures', 'rollout-ok.jsonl'), join(sessions, 'rollout-ok.jsonl'));
  const hookCommand = process.platform === 'win32'
    ? 'node "' + (f.home.toUpperCase() + f.guard.slice(f.home.length)).replaceAll('\\', '/') + '"' : registered;
  const output = invoke('node "C:/fake/codex-companion.mjs" task "Revisa este cambio"', hookCommand);
  if (output) assert.equal(JSON.parse(output).hookSpecificOutput.permissionDecision, undefined);
  const rounds = JSON.parse(readFileSync(f.state, 'utf8')).rounds;
  assert.deepEqual(Object.values(rounds), [0]);
  assert.deepEqual(snapshot(processHome), {});
});

test('el subcomando budget ya no existe y no toca nada', async (t) => {
  const f = fixture(t);
  const result = await f.cli(['budget', '--codex-pct', '10', '--delegations', '3', '--session', 's']);
  assert.equal(result.code, 2);
  assert.deepEqual(snapshot(f.home), {});
  const help = await f.cli(['--help']);
  assert.equal(help.code, 0);
  assert.doesNotMatch(help.stdout, /budget|presupuesto/i);
});

const retiredName = 'claude-codex-delegation/lib/budget-cmd.mjs';
const sha = (text) => createHash('sha256').update(text).digest('hex');

async function installWithRetired(f, content = 'modulo retirado\n') {
  f.seed();
  assert.equal((await f.cli(['--yes'])).code, 0);
  const manifestPath = join(f.installed, manifestName);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const file = join(f.installed, 'lib', 'budget-cmd.mjs');
  writeFileSync(file, content);
  manifest.files[retiredName] = { original: null, backups: [], hash: sha(content) };
  writeFileSync(manifestPath, JSON.stringify(manifest));
  return { file, manifestPath };
}

test('actualizar desde un manifiesto antiguo retira el archivo obsoleto sin editar', async (t) => {
  const f = fixture(t);
  const { file, manifestPath } = await installWithRetired(f);
  const settingsBefore = readFileSync(f.settings);
  const preview = await f.cli(['install', '--dry-run']);
  assert.equal(preview.code, 0, preview.stderr);
  assert.match(preview.stdout, /Retirar archivo obsoleto .*budget-cmd\.mjs/);
  assert.equal(fs.existsSync(file), true);
  const result = await f.cli(['install', '--yes']);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(fs.existsSync(file), false);
  assert.equal(JSON.parse(readFileSync(manifestPath, 'utf8')).files[retiredName], undefined);
  assert.deepEqual(readFileSync(f.settings), settingsBefore);
  const again = await f.cli(['install', '--yes']);
  assert.match(again.stdout, /Ya instalado/);
});

test('actualizar conserva con aviso el archivo obsoleto editado', async (t) => {
  const f = fixture(t);
  const { file, manifestPath } = await installWithRetired(f);
  writeFileSync(file, 'editado por el usuario\n');
  const result = await f.cli(['install', '--yes']);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /Conservar .*budget-cmd\.mjs/);
  assert.equal(readFileSync(file, 'utf8'), 'editado por el usuario\n');
  assert.equal(JSON.parse(readFileSync(manifestPath, 'utf8')).files[retiredName], undefined);
  const again = await f.cli(['install', '--yes']);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(readFileSync(file, 'utf8'), 'editado por el usuario\n');
});

test('una ruta desconocida sigue invalidando el manifiesto aunque haya archivos retirados', async (t) => {
  const f = fixture(t);
  const { manifestPath } = await installWithRetired(f);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.files['claude-codex-delegation/lib/otro-cmd.mjs'] = { original: null, backups: [], hash: sha('x') };
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const result = await f.cli(['install', '--yes']);
  assert.equal(result.code, 1);
  assert.match(result.stderr, /manifiesto.*inválido/i);
});

test('desinstalar desde un manifiesto antiguo retira el archivo obsoleto', async (t) => {
  const f = fixture(t);
  const { file } = await installWithRetired(f);
  const result = await f.cli(['--uninstall', '--yes']);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(JSON.parse(readFileSync(f.settings, 'utf8').replace(/^﻿/, '')), JSON.parse(originalSettings.slice(1)));
  assert.equal(readFileSync(f.claudeMd, 'utf8'), originalClaude);
  assert.equal(fs.existsSync(f.installed), false);
});

test('--status informa de la versión instalada y de lo pendiente sin escribir nada', async (t) => {
  const f = fixture(t);
  f.seed();
  const { version } = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
  const absent = await f.cli(['--status']);
  assert.equal(absent.code, 0, absent.stderr);
  assert.match(absent.stdout, /Instalada: no instalado/);
  assert.ok(absent.stdout.includes(`Este paquete: ${version}`), absent.stdout);

  assert.equal((await f.cli(['--yes'])).code, 0);
  const before = snapshot(f.home);
  const current = await f.cli(['--status']);
  assert.ok(current.stdout.includes(`Instalada: ${version}`), current.stdout);
  assert.match(current.stdout, /Todo al día/);
  assert.deepEqual(snapshot(f.home), before);

  writeFileSync(f.claudeMd, 'sin referencia\n');
  const drift = await f.cli(['--status']);
  assert.match(drift.stdout, /Pendiente:[\s\S]*CLAUDE\.md/);
  assert.equal((await f.cli(['--status', '--uninstall'])).code, 2);
});
