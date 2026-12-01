import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle, findRepoKey } from '../hooks/delegation-guard.mjs';

const HOOK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'delegation-guard.mjs');
const COMPANION = 'C:/Users/Usuario/.claude/plugins/cache/openai-codex/codex/1.0.6/scripts/codex-companion.mjs';
const taskCmd = (extra = '') => `node "${COMPANION}" task ${extra} "p"`.replace('  ', ' ');

function mkHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ccd-guard-'));
}
function statePath(home) { return path.join(home, '.claude', 'delegation-state.json'); }
function writeState(home, s) {
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(statePath(home), typeof s === 'string' ? s : JSON.stringify(s));
}
function run(home, input) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [HOOK], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    env: { ...process.env, CCD_HOME: home }, encoding: 'utf8',
  });
  return { stdout: r.stdout, status: r.status, ms: Date.now() - t0 };
}
const bash = (command, extra = {}) => ({
  session_id: 's1', cwd: os.tmpdir(), hook_event_name: 'PreToolUse', tool_name: 'Bash',
  tool_input: { command }, tool_use_id: 'tu1', ...extra,
});
const hso = (r) => JSON.parse(r.stdout).hookSpecificOutput;
const now = () => Math.floor(Date.now() / 1000);
const budgetState = (over = {}) => ({
  budget: {
    sessionId: 's1', grantedAt: now() - 10, expiresAt: now() + 3600, codexPctLimit: 50,
    startCodexUsedPct: 0, delegationsLimit: 5, delegationsUsed: 0, backgroundLimit: 1, ...over,
  },
  activeTasks: [], rounds: {},
});

test('comando sin relación: salida vacía, exit 0, < 300 ms (RNF-03)', () => {
  const home = mkHome();
  const r = run(home, bash('git status'));
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.ok(r.ms < 300, `tardó ${r.ms} ms`);
});

test('JSON inválido: allow sin salida', () => {
  const r = run(mkHome(), '{no json');
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

test('task real sin presupuesto: ask (CA-07)', () => {
  const r = run(mkHome(), bash(taskCmd()));
  assert.equal(r.status, 0);
  const o = hso(r);
  assert.equal(o.hookEventName, 'PreToolUse');
  assert.equal(o.permissionDecision, 'ask');
  assert.match(o.permissionDecisionReason, /presupuesto/i);
});

test('--effort ultra: ask restringida (CA-08)', () => {
  const o = hso(run(mkHome(), bash(taskCmd('--effort ultra'))));
  assert.equal(o.permissionDecision, 'ask');
  assert.match(o.permissionDecisionReason, /restringida/i);
});

test('prompt que menciona --effort ultra entre comillas: no restringida', () => {
  const cmd = `node "${COMPANION}" task "usa --effort ultra por favor"`;
  const o = hso(run(mkHome(), bash(cmd)));
  assert.equal(o.permissionDecision, 'ask');
  assert.doesNotMatch(o.permissionDecisionReason, /restringida/i);
  assert.match(o.permissionDecisionReason, /presupuesto/i);
});

test('estado corrupto y cuota ilegible: normal allow con aviso, restringida ask (CA-15)', () => {
  const home = mkHome();
  writeState(home, '%%% basura {');
  fs.writeFileSync(path.join(home, '.codex'), 'no soy un directorio');
  const normal = run(home, bash(`node "${COMPANION}" review`));
  assert.equal(normal.status, 0);
  const o = hso(normal);
  assert.equal(o.permissionDecision, undefined);
  assert.match(o.additionalContext, /cuota/i);
  const restricted = run(home, bash(`node "${COMPANION}" review --effort ultra`));
  assert.equal(hso(restricted).permissionDecision, 'ask');
});

test('Write sobre delegation-state.json: ask', () => {
  const home = mkHome();
  const r = run(home, {
    session_id: 's1', cwd: home, tool_name: 'Write',
    tool_input: { file_path: statePath(home), content: '{}' }, tool_use_id: 't',
  });
  const o = hso(r);
  assert.equal(o.permissionDecision, 'ask');
  assert.match(o.permissionDecisionReason, /presupuesto/i);
});

test('Write sobre otro archivo: salida vacía', () => {
  const home = mkHome();
  const r = run(home, { session_id: 's1', cwd: home, tool_name: 'Write', tool_input: { file_path: path.join(home, 'a.txt') } });
  assert.equal(r.stdout, '');
});

test('llamada de subagente (agent_id) se evalúa igual', () => {
  const o = hso(run(mkHome(), bash(taskCmd(), { agent_id: 'a1', agent_type: 'general-purpose' })));
  assert.equal(o.permissionDecision, 'ask');
});

test('presupuesto vigente: delegación larga allow vacía y delegationsUsed++', () => {
  const home = mkHome();
  writeState(home, budgetState());
  const r = run(home, bash(taskCmd()));
  assert.equal(r.status, 0);
  assert.equal(r.stdout.includes('permissionDecision'), false);
  const saved = JSON.parse(fs.readFileSync(statePath(home), 'utf8'));
  assert.equal(saved.budget.delegationsUsed, 1);
});

test('un .claude enlazado no permite al hook leer ni escribir estado ajeno', () => {
  const home = mkHome();
  const outside = mkHome();
  try {
    writeState(outside, budgetState());
    const before = fs.readFileSync(statePath(outside));
    fs.symlinkSync(path.dirname(statePath(outside)), path.dirname(statePath(home)), 'junction');
    const result = hso(run(home, bash(taskCmd())));
    assert.equal(result.permissionDecision, 'ask');
    assert.match(result.permissionDecisionReason, /presupuesto/i);
    assert.deepEqual(fs.readFileSync(statePath(outside)), before);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('rondas en el tope: deny', () => {
  const home = mkHome();
  const st = budgetState();
  st.rounds[findRepoKey(os.tmpdir())] = 3;
  writeState(home, st);
  const o = hso(run(home, bash(`node "${COMPANION}" review`)));
  assert.equal(o.permissionDecision, 'deny');
  assert.match(o.permissionDecisionReason, /rondas/i);
  const saved = JSON.parse(fs.readFileSync(statePath(home), 'utf8'));
  assert.equal(saved.rounds[findRepoKey(os.tmpdir())], 3);
});

test('handle: excepción con config restringida => ask (regla 8)', () => {
  const home = mkHome();
  const deps = { homeDir: home, nowSec: now(), readCodexDefaults: () => { throw new Error('boom'); } };
  const { stdout } = handle(JSON.stringify(bash(`node "${COMPANION}" review --effort ultra`)), deps);
  const o = JSON.parse(stdout).hookSpecificOutput;
  assert.equal(o.permissionDecision, 'ask');
  assert.match(o.permissionDecisionReason, /restringida/i);
  assert.match(o.permissionDecisionReason, /falló/i);
});

test('handle: excepción con llamada normal => allow con aviso', () => {
  const deps = { homeDir: mkHome(), nowSec: now(), readCodexDefaults: () => { throw new Error('boom'); } };
  const { stdout } = handle(JSON.stringify(bash(`node "${COMPANION}" review`)), deps);
  const o = JSON.parse(stdout).hookSpecificOutput;
  assert.equal(o.permissionDecision, undefined);
  assert.match(o.additionalContext, /falló/i);
});

test('handle: allow con cuota fiable => salida vacía, nunca allow explícito', () => {
  const home = mkHome();
  writeState(home, budgetState());
  const quota = { available: true, stale: false, sevenDay: { usedPct: 1 }, effectiveRemainingPct: 80 };
  const { stdout } = handle(JSON.stringify(bash(taskCmd())), { homeDir: home, nowSec: now(), readCodexQuota: () => quota });
  assert.equal(stdout, '');
});

function homeWithClaudeAsFile() {
  const home = mkHome();
  fs.writeFileSync(path.join(home, '.claude'), 'soy un archivo');
  return home;
}

test('directorio de estado imposible (.claude es archivo): restringida conserva el texto específico', () => {
  const o = hso(run(homeWithClaudeAsFile(), bash(`node "${COMPANION}" review --effort ultra`)));
  assert.equal(o.permissionDecision, 'ask');
  assert.match(o.permissionDecisionReason, /Configuración restringida detectada/);
  assert.match(o.permissionDecisionReason, /no se pudo guardar/i);
  assert.doesNotMatch(o.permissionDecisionReason, /freno de delegación falló/i);
});

test('directorio de estado imposible: delegación larga sin presupuesto sigue en ask', () => {
  const o = hso(run(homeWithClaudeAsFile(), bash(taskCmd())));
  assert.equal(o.permissionDecision, 'ask');
  assert.match(o.permissionDecisionReason, /presupuesto/i);
  assert.match(o.permissionDecisionReason, /no se pudo guardar/i);
});

test('readCodexQuota que lanza: se aplican las reglas y hay aviso', () => {
  const deps = { homeDir: mkHome(), nowSec: now(), readCodexQuota: () => { throw new Error('boom'); } };
  const ask = JSON.parse(handle(JSON.stringify(bash(taskCmd())), deps).stdout).hookSpecificOutput;
  assert.equal(ask.permissionDecision, 'ask');
  assert.match(ask.permissionDecisionReason, /presupuesto/i);
  const home = mkHome();
  writeState(home, budgetState());
  const ok = JSON.parse(handle(JSON.stringify(bash(taskCmd())), { ...deps, homeDir: home }).stdout).hookSpecificOutput;
  assert.equal(ok.permissionDecision, undefined);
  assert.match(ok.additionalContext, /cuota/i);
});

test('findRepoKey: tres grafías del mismo directorio dan una clave', { skip: process.platform !== 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccd-repo-'));
  const back = path.resolve(dir);
  const fwd = back.split(path.sep).join('/');
  const msys = `/${back[0].toLowerCase()}/${fwd.slice(3)}`;
  const k = findRepoKey(back);
  assert.equal(findRepoKey(fwd), k);
  assert.equal(findRepoKey(msys), k);
  assert.equal(findRepoKey(back.toUpperCase()), k);
});
