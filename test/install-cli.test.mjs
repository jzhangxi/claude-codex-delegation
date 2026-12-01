import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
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
  const home = mkdtempSync(join(tmpdir(), 'ccd-install-'));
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
  async function cli(args, input = '', time = nowSec) {
    let stdout = '';
    let stderr = '';
    const code = await run([...args, '--home', home], {
      stdin: Readable.from(input ? [input] : []),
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
  const result = await f.cli(['install'], 'SÍ\n');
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
  const cancelled = await f.cli(['--uninstall'], 'no\nsí\n');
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
  assert.match(result.stdout, /¿Aplicar estos cambios\? \[s\/N\]/);
  assert.deepEqual(snapshot(f.home), {});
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

test('el CLI ejecutable instala un guard funcional en el home temporal', (t) => {
  const f = fixture(t);
  const env = { ...process.env, CCD_HOME: f.home };
  const result = spawnSync(process.execPath, [
    join(packageRoot, 'bin', 'install.mjs'), 'install', '--home', f.home, '--yes',
  ], { cwd: f.home, encoding: 'utf8', env });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readFileSync(f.claudeMd, 'utf8'), '@CODEXDELEGATION.md\n');
  function invoke(command) {
    const child = spawnSync(process.execPath, [f.guard], {
      cwd: f.home, env, encoding: 'utf8',
      input: JSON.stringify({
        session_id: 'sesion-1', cwd: f.home, tool_name: 'Bash', tool_input: { command },
      }),
    });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    return child.stdout;
  }
  assert.equal(invoke('git status'), '');
  const ask = JSON.parse(invoke('node "C:/fake/codex-companion.mjs" task "Revisa este cambio"'));
  assert.equal(ask.hookSpecificOutput.permissionDecision, 'ask');
});
