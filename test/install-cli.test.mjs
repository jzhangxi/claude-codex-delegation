import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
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

test('CA-17 y CA-18: instala, hace copias, repite sin cambios y restaura los bytes originales', async (t) => {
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
  assert.equal(readFileSync(f.settings, 'utf8'), originalSettings);
  assert.equal(readFileSync(f.claudeMd, 'utf8'), originalClaude);
  assert.equal(readFileSync(f.state, 'utf8'), '{}\n');
  assert.throws(() => statSync(f.installed), { code: 'ENOENT' });
  assert.throws(() => statSync(join(f.claude, 'CODEXDELEGATION.md')), { code: 'ENOENT' });
  assert.equal(readdirSync(f.claude).filter((name) => name.includes('.bak-')).length, 4);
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

test('budget rechaza .claude enlazado', async (t) => {
  const f = fixture(t);
  const outside = fixture(t);
  symlinkSync(outside.home, f.claude, 'junction');
  const sessions = join(f.home, '.codex', 'sessions');
  mkdirSync(sessions, { recursive: true });
  copyFileSync(join(packageRoot, 'test', 'fixtures', 'rollout-ok.jsonl'), join(sessions, 'rollout-ok.jsonl'));
  const result = await f.cli([...budgetArgs, '--session', 's']);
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
  assert.equal(readFileSync(quota, 'utf8'), 'original');
  assert.equal(readFileSync(f.guard, 'utf8'), 'editado');
  assert.equal(readFileSync(foreign, 'utf8'), 'ajeno');
});

test('desinstalación limpia restaura la ausencia original', async (t) => {
  const f = fixture(t);
  assert.equal((await f.cli(['--yes'])).code, 0);
  assert.equal((await f.cli(['--uninstall', '--yes'])).code, 0);
  for (const path of [f.settings, f.claudeMd, f.installed, join(f.claude, 'CODEXDELEGATION.md')]) {
    assert.throws(() => statSync(path), { code: 'ENOENT' });
  }
  assert.deepEqual(snapshot(f.home), {});
});

test('sin manifiesto conserva los archivos y comunica que falta prueba de propiedad', async (t) => {
  const f = fixture(t);
  f.seed();
  mkdirSync(f.installed);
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

test('restaura los bytes del respaldo registrado aunque haya otro posterior equivalente', async (t) => {
  const f = fixture(t);
  f.seed();
  assert.equal((await f.cli(['--yes'])).code, 0);
  writeFileSync(f.settings + '.bak-20261130-221200', originalSettings.replace(/    /g, '  '));
  assert.equal((await f.cli(['--uninstall', '--yes'])).code, 0);
  assert.equal(readFileSync(f.settings, 'utf8'), originalSettings);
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

const budgetArgs = ['budget', '--codex-pct', '2.5', '--delegations', '3'];

test('budget guarda los límites, el uso semanal inicial y la caducidad', async (t) => {
  const f = fixture(t);
  const sessions = join(f.home, '.codex', 'sessions');
  mkdirSync(sessions, { recursive: true });
  copyFileSync(join(packageRoot, 'test', 'fixtures', 'rollout-ok.jsonl'), join(sessions, 'rollout-ok.jsonl'));
  const result = await f.cli([...budgetArgs, '--background', '2', '--session', 'sesion-1']);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(readFileSync(f.state, 'utf8')).budget, {
    sessionId: 'sesion-1', grantedAt: nowSec, expiresAt: nowSec + 14400,
    codexPctLimit: 2.5, startCodexUsedPct: 23, delegationsLimit: 3, delegationsUsed: 0,
    backgroundLimit: 2,
  });
  assert.match(result.stdout, /4 horas.*sesión/i);
});

test('budget rechaza sesión ausente, decimales en contadores y cuota desconocida', async (t) => {
  const f = fixture(t);
  for (const [args, error] of [
    [budgetArgs, /--session/],
    [[...budgetArgs, '--session'], /--session/],
    [[...budgetArgs.slice(0, -1), '1.5', '--session', 's'], /--delegations.*entero/],
    [[...budgetArgs, '--background', '1.5', '--session', 's'], /--background.*entero/],
  ]) {
    const result = await f.cli(args);
    assert.equal(result.code, 2);
    assert.match(result.stderr, error);
  }
  const unavailable = await f.cli([...budgetArgs, '--session', 's']);
  assert.equal(unavailable.code, 1);
  assert.match(unavailable.stderr, /cuota semanal de Codex/i);
  assert.deepEqual(snapshot(f.home), {});

  const sessions = join(f.home, '.codex', 'sessions');
  mkdirSync(sessions, { recursive: true });
  copyFileSync(join(packageRoot, 'test', 'fixtures', 'rollout-ok.jsonl'), join(sessions, 'rollout-ok.jsonl'));
  const expired = await f.cli([...budgetArgs, '--session', 's'], '', nowSec + 14 * 86400);
  assert.equal(expired.code, 1);
  assert.match(expired.stderr, /cuota semanal de Codex/i);
  assert.throws(() => statSync(f.state), { code: 'ENOENT' });
});

test('el comando registrado usa el presupuesto del home con espacios sin CCD_HOME', async (t) => {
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
  function invoke(command) {
    const child = spawnSync(registered, {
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
  assert.equal((await f.cli([...budgetArgs, '--session', 'sesion-1'])).code, 0);
  const state = JSON.parse(readFileSync(f.state, 'utf8'));
  state.budget.grantedAt = Math.floor(Date.now() / 1000);
  state.budget.expiresAt = state.budget.grantedAt + 14400;
  writeFileSync(f.state, JSON.stringify(state));
  const output = invoke('node "C:/fake/codex-companion.mjs" task "Revisa este cambio"');
  if (output) assert.equal(JSON.parse(output).hookSpecificOutput.permissionDecision, undefined);
  assert.equal(JSON.parse(readFileSync(f.state, 'utf8')).budget.delegationsUsed, 1);
  assert.deepEqual(snapshot(processHome), {});
});
