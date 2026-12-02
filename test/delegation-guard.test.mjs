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
const companionCmd = (args) => `node "${COMPANION}" ${args}`;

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
const baseState = () => ({ activeTasks: [], rounds: {} });
const readState = (home) => JSON.parse(fs.readFileSync(statePath(home), 'utf8'));
const reliableDeps = (homeDir) => ({
  homeDir, nowSec: now(),
  readCodexQuota: () => ({ available: true, stale: false, sevenDay: { usedPct: 1 }, effectiveRemainingPct: 80 }),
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

test('task real sin presupuesto: permitida; sin cuota solo avisa, no pregunta (CA-07 v3.2)', () => {
  const r = run(mkHome(), bash(taskCmd()));
  assert.equal(r.status, 0);
  const o = hso(r);
  assert.equal(o.hookEventName, 'PreToolUse');
  assert.equal(o.permissionDecision, undefined);
  assert.match(o.additionalContext, /cuota.*(ausente|antiguo).*fiable/i);
  assert.equal(r.stdout.includes('"allow"'), false);
});
test('--effort ultra: ask restringida (CA-08)', () => {
  const o = hso(run(mkHome(), bash(taskCmd('--effort ultra'))));
  assert.equal(o.permissionDecision, 'ask');
  assert.match(o.permissionDecisionReason, /restringida/i);
});

test('prompt que menciona --effort ultra entre comillas: no restringida, se permite', () => {
  const cmd = `node "${COMPANION}" task "usa --effort ultra por favor"`;
  const o = hso(run(mkHome(), bash(cmd)));
  assert.equal(o.permissionDecision, undefined);
  assert.doesNotMatch(JSON.stringify(o), /restringida/i);
});

test('--model astra: ask restringida aunque la cuota sea fresca y alta', () => {
  const home = mkHome();
  const o = hso(handle(JSON.stringify(bash(taskCmd('--model gpt-6.2-astra'))), reliableDeps(home)));
  assert.equal(o.permissionDecision, 'ask');
  assert.match(o.permissionDecisionReason, /Configuración restringida detectada.*astra/s);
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
  assert.match(o.permissionDecisionReason, /estado de delegación/i);
  assert.doesNotMatch(o.permissionDecisionReason, /presupuesto/i);
});

test('comando que lee o escribe delegation-state.json: ask; el subcomando budget ya no se vigila', () => {
  const home = mkHome();
  const o = hso(run(home, bash('cat ~/.claude/delegation-state.json')));
  assert.equal(o.permissionDecision, 'ask');
  assert.equal(run(home, bash('node install.mjs budget --codex-pct 10')).stdout, '');
});
test('Write sobre otro archivo: salida vacía', () => {
  const home = mkHome();
  const r = run(home, { session_id: 's1', cwd: home, tool_name: 'Write', tool_input: { file_path: path.join(home, 'a.txt') } });
  assert.equal(r.stdout, '');
});

test('llamada de subagente (agent_id) se evalúa igual', () => {
  const o = hso(run(mkHome(), bash(taskCmd('--effort ultra'), { agent_id: 'a1', agent_type: 'general-purpose' })));
  assert.equal(o.permissionDecision, 'ask');
  const plain = hso(run(mkHome(), bash(taskCmd(), { agent_id: 'a1', agent_type: 'general-purpose' })));
  assert.equal(plain.permissionDecision, undefined);
});
test('delegación larga con cuota fresca suficiente: salida vacía y sin presupuesto; ignora un budget legacy', () => {
  const home = mkHome();
  writeState(home, { ...baseState(), budget: { sessionId: 'otra', delegationsLimit: 1, delegationsUsed: 1 } });
  const deps = reliableDeps(home);
  for (let i = 0; i < 3; i++) {
    const r = handle(JSON.stringify(bash(taskCmd(), { cwd: home })), deps);
    assert.equal(r.stdout, '', `delegación ${i}`);
  }
  const saved = readState(home);
  assert.equal('budget' in saved, false);
  assert.deepEqual(Object.values(saved.rounds), [0]);
});
test('un .claude enlazado no permite al hook leer ni escribir estado ajeno', () => {
  const home = mkHome();
  const outside = mkHome();
  try {
    writeState(outside, baseState());
    const before = fs.readFileSync(statePath(outside));
    fs.symlinkSync(path.dirname(statePath(outside)), path.dirname(statePath(home)), 'junction');
    const result = hso(handle(JSON.stringify(bash(taskCmd(), { cwd: home })), reliableDeps(home)));
    assert.equal(result.permissionDecision, undefined);
    assert.match(result.additionalContext, /no se pudo guardar el estado/i);
    assert.deepEqual(fs.readFileSync(statePath(outside)), before);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
test('rondas en el tope: deny', () => {
  const home = mkHome();
  const st = baseState();
  st.rounds[findRepoKey(os.tmpdir())] = 3;
  writeState(home, st);
  const o = hso(run(home, bash(`node "${COMPANION}" review`)));
  assert.equal(o.permissionDecision, 'deny');
  assert.match(o.permissionDecisionReason, /rondas/i);
  const saved = JSON.parse(fs.readFileSync(statePath(home), 'utf8'));
  assert.equal(saved.rounds[findRepoKey(os.tmpdir())], 3);
});

test('I1: las reanudaciones reales consumen una ronda y respetan el tope', () => {
  for (const command of [taskCmd('--resume-last'), 'codex exec resume --last']) {
    const home = mkHome();
    const repo = findRepoKey(home);
    const st = baseState();
    st.rounds[repo] = 2;
    writeState(home, st);
    const input = JSON.stringify(bash(command, { cwd: home }));
    const deps = reliableDeps(home);
    assert.equal(handle(input, deps).stdout, '');
    assert.equal(readState(home).rounds[repo], 3, command);
    assert.equal(hso(handle(input, deps)).permissionDecision, 'deny');
    assert.equal(readState(home).rounds[repo], 3);
  }
});

test('I3: status y result seguidos de un lanzamiento restringido no ocultan la confirmación', () => {
  for (const [sub, operator] of [['status', '&&'], ['result', ';']]) {
    const r = run(mkHome(), bash(`${companionCmd(sub)} ${operator} ${taskCmd('--effort max')}`));
    assert.ok(r.stdout, sub);
    const o = hso(r);
    assert.equal(o.permissionDecision, 'ask');
    assert.match(o.permissionDecisionReason, /restringida/i);
  }
});
test('I3: status protegido seguido de una reanudación al tope devuelve deny', () => {
  const home = mkHome();
  const st = baseState();
  st.rounds[findRepoKey(home)] = 3;
  writeState(home, st);
  const command = `${companionCmd('status')} < delegation-state.json && ${taskCmd('--resume-last')}`;
  const result = run(home, bash(command, { cwd: home }));
  assert.equal(result.status, 0);
  const o = hso(result);
  assert.equal(o.permissionDecision, 'deny');
  assert.match(o.permissionDecisionReason, /delegation-state\.json.*Tope de rondas alcanzado/s);
  assert.deepEqual(readState(home), st);
});

test('I3: status y dos lanzamientos permitidos no dan salida', () => {
  const home = mkHome();
  writeState(home, baseState());
  const command = `${companionCmd('status')} && ${taskCmd()} && ${taskCmd()}`;
  const result = handle(JSON.stringify(bash(command, { cwd: home })), reliableDeps(home));
  assert.equal(result.stdout, '');
  assert.equal(readState(home).rounds[findRepoKey(home)], 0);
});
test('I3: dos lanzamientos restringidos muestran el motivo una sola vez', () => {
  const home = mkHome();
  const input = (command) => JSON.stringify(bash(command, { cwd: home }));
  const deps = reliableDeps(home);
  const single = hso(handle(input(taskCmd('--effort ultra')), deps));
  const pair = hso(handle(input(`${taskCmd('--effort ultra')} && ${taskCmd('--effort ultra')}`), deps));
  assert.equal(pair.permissionDecision, 'ask');
  assert.match(single.permissionDecisionReason, /Configuración restringida/i);
  assert.equal(pair.permissionDecisionReason, single.permissionDecisionReason);
});
test('I3: una cadena combina motivos y avisos sin duplicar el aviso de cuota', () => {
  const home = mkHome();
  writeState(home, baseState());
  const command = `${taskCmd()}; ${taskCmd()} | ${taskCmd('--effort="ultra"')}`;
  const o = hso(handle(JSON.stringify(bash(command, { cwd: home })), {
    ...reliableDeps(home), readCodexQuota: () => null,
  }));
  assert.equal(o.permissionDecision, 'ask');
  assert.match(o.permissionDecisionReason, /Configuración restringida.*ultra/s);
  assert.equal((o.additionalContext.match(/Dato de cuota de Codex/g) ?? []).length, 1);
  assert.doesNotMatch(o.additionalContext, /presupuesto/i);
});
test('I3: deny prevalece sobre ask y una cadena bloqueada conserva el estado inicial', () => {
  const home = mkHome();
  const st = baseState();
  st.rounds[findRepoKey(home)] = 2;
  writeState(home, st);
  const review = companionCmd('review');
  const command = `${review}; ${companionCmd('review --effort max')} && ${review}`;
  const o = hso(handle(JSON.stringify(bash(command, { cwd: home })), reliableDeps(home)));
  assert.equal(o.permissionDecision, 'deny');
  assert.match(o.permissionDecisionReason, /Configuración restringida.*Tope de rondas alcanzado/s);
  assert.deepEqual(readState(home), st);
});

test('I4: setup que habilita el review gate pide confirmación', () => {
  const home = mkHome();
  const r = run(home, bash(companionCmd('setup --enable-review-gate')));
  assert.ok(r.stdout);
  const o = hso(r);
  assert.equal(o.permissionDecision, 'ask');
  assert.match(o.permissionDecisionReason, /lanzaría Codex automáticamente al final de cada turno/i);
  for (const args of ['setup', 'setup --disable-review-gate']) {
    assert.equal(run(home, bash(companionCmd(args))).stdout, '');
  }
});

test('I2: Bash con run_in_background true registra una tarea y aplica el límite', () => {
  const home = mkHome();
  const deps = reliableDeps(home);
  const call = (command, background) => handle(JSON.stringify(bash(command, {
    cwd: home, tool_input: { command, run_in_background: background },
  })), deps);
  writeState(home, baseState());
  assert.equal(call(companionCmd('review'), 'true').stdout, '');
  assert.deepEqual(readState(home).activeTasks, []);
  assert.equal(call(companionCmd('review'), true).stdout, '');
  assert.deepEqual(readState(home).activeTasks, [
    { id: 'tu1', repo: findRepoKey(home), startedAt: deps.nowSec, background: true },
  ]);
  const o = hso(call(taskCmd(), true));
  assert.equal(o.permissionDecision, 'ask');
  assert.match(o.permissionDecisionReason, /otra tarea de Codex en segundo plano activa/);
});

test('I2: --cwd sobre el cd inicial sobre cwd del hook para rondas y activas', () => {
  const home = mkHome();
  for (const dir of ['.git', 'repo base/.git', 'repo destino/.git']) {
    fs.mkdirSync(path.join(home, dir), { recursive: true });
  }
  const base = findRepoKey(path.join(home, 'repo base'));
  const target = findRepoKey(path.join(home, 'repo destino'));
  const hookRepo = findRepoKey(home);
  const deps = reliableDeps(home);
  writeState(home, baseState());
  const command = `cd "repo base" && ${companionCmd('review --background')}; `
    + companionCmd('review --background --cwd "../repo destino"');
  assert.equal(handle(JSON.stringify(bash(command, { cwd: home })), deps).stdout, '');
  assert.deepEqual(readState(home).rounds, { [base]: 1, [target]: 1 });
  assert.deepEqual(readState(home).activeTasks.map((task) => task.repo), [base, target]);

  const noLeadingCd = `cd "repo base"; ${companionCmd('review')}`;
  assert.equal(handle(JSON.stringify(bash(noLeadingCd, { cwd: home })), deps).stdout, '');
  assert.equal(readState(home).rounds[hookRepo], 1);
});

test('I6a: fallo del guardado avisa en delegaciones permitidas y conserva el ask en restringidas', (t) => {
  const home = mkHome();
  const st = baseState();
  writeState(home, st);
  t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); });
  const deps = reliableDeps(home);
  const call = (command, extra = {}) => hso(handle(JSON.stringify(bash(command, extra)), deps));
  const long = call(taskCmd());
  assert.equal(long.permissionDecision, undefined);
  assert.match(long.additionalContext, /no se pudo guardar el estado/i);
  const short = call(companionCmd('review'));
  assert.equal(short.permissionDecision, undefined);
  assert.match(short.additionalContext, /no se pudo guardar el estado/i);
  const restricted = call(taskCmd('--effort ultra'));
  assert.equal(restricted.permissionDecision, 'ask');
  assert.match(restricted.permissionDecisionReason, /Configuración restringida.*no se pudo guardar el estado/si);
  assert.deepEqual(readState(home), st);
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
  writeState(home, baseState());
  const quota = { available: true, stale: false, sevenDay: { usedPct: 1 }, effectiveRemainingPct: 80 };
  const { stdout } = handle(JSON.stringify(bash(taskCmd())), { homeDir: home, nowSec: now(), readCodexQuota: () => quota });
  assert.equal(stdout, '');
});

// Rollout con un evento de cuota a partir del cual se prueban las reglas de frescura y reinicio.
const EVENT_ISO = '2026-11-30T22:02:01.770Z';
const EVENT_SEC = Math.floor(Date.parse(EVENT_ISO) / 1000);
function homeWithRollout({ primaryUsed = 5, secondaryUsed = 23, primaryReset = EVENT_SEC + 3 * 3600, secondaryReset = EVENT_SEC + 5 * 86400 } = {}) {
  const home = mkHome();
  const dir = path.join(home, '.codex', 'sessions', '2026', '11', '30');
  fs.mkdirSync(dir, { recursive: true });
  const line = JSON.stringify({
    timestamp: EVENT_ISO, type: 'event_msg',
    payload: {
      type: 'token_count',
      rate_limits: {
        primary: { used_percent: primaryUsed, window_minutes: 300, resets_at: primaryReset },
        secondary: { used_percent: secondaryUsed, window_minutes: 10080, resets_at: secondaryReset },
      },
    },
  });
  fs.writeFileSync(path.join(dir, 'rollout-a.jsonl'), line + '\n');
  return home;
}
const realQuotaCall = (home, nowSec, command = taskCmd()) => handle(
  JSON.stringify(bash(command, { cwd: home })), { homeDir: home, nowSec },
);

test('cuota real fresca y >= 15 %: delegación larga sin salida', () => {
  const home = homeWithRollout({ primaryUsed: 5, secondaryUsed: 84 });
  assert.equal(realQuotaCall(home, EVENT_SEC + 60).stdout, '');
});

test('cuota real fresca y < 15 %: ask por cuota muy baja', () => {
  const home = homeWithRollout({ primaryUsed: 5, secondaryUsed: 86 });
  const o = hso(realQuotaCall(home, EVENT_SEC + 60));
  assert.equal(o.permissionDecision, 'ask');
  assert.match(o.permissionDecisionReason, /Cuota efectiva de Codex baja \(14 %/);
});

test('cuota real antigua (> 30 min): permite con aviso aunque el porcentaje sea bajo', () => {
  const home = homeWithRollout({ primaryUsed: 5, secondaryUsed: 97 });
  const o = hso(realQuotaCall(home, EVENT_SEC + 1801));
  assert.equal(o.permissionDecision, undefined);
  assert.match(o.additionalContext, /cuota.*antiguo.*fiable/i);
});

test('una ventana reiniciada no anula a la otra: la ventana válida baja pide permiso', () => {
  const home = homeWithRollout({ primaryUsed: 99, secondaryUsed: 97, primaryReset: EVENT_SEC + 10 });
  const o = hso(realQuotaCall(home, EVENT_SEC + 60));
  assert.equal(o.permissionDecision, 'ask');
  assert.match(o.permissionDecisionReason, /Cuota efectiva de Codex baja/);
});

test('ambas ventanas reiniciadas: uso desconocido, se permite con aviso', () => {
  const home = homeWithRollout({ primaryUsed: 99, secondaryUsed: 97, primaryReset: EVENT_SEC + 10, secondaryReset: EVENT_SEC + 10 });
  const o = hso(realQuotaCall(home, EVENT_SEC + 60));
  assert.equal(o.permissionDecision, undefined);
  assert.match(o.additionalContext, /antiguo.*fiable/i);
});

test('cuota ausente (sin sesiones de Codex): permite con aviso', () => {
  const o = hso(realQuotaCall(mkHome(), now()));
  assert.equal(o.permissionDecision, undefined);
  assert.match(o.additionalContext, /ausente.*fiable/i);
});

test('restringida sigue en ask con cuota real fresca y alta', () => {
  const home = homeWithRollout({ primaryUsed: 1, secondaryUsed: 1 });
  const o = hso(realQuotaCall(home, EVENT_SEC + 60, taskCmd('--effort xhigh')));
  assert.equal(o.permissionDecision, 'ask');
  assert.match(o.permissionDecisionReason, /Configuración restringida/);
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

test('directorio de estado imposible: delegación larga se permite con aviso de guardado', () => {
  const o = hso(handle(JSON.stringify(bash(taskCmd())), reliableDeps(homeWithClaudeAsFile())));
  assert.equal(o.permissionDecision, undefined);
  assert.match(o.additionalContext, /no se pudo guardar/i);
});
test('readCodexQuota que lanza: se permite con aviso de cuota', () => {
  const deps = { homeDir: mkHome(), nowSec: now(), readCodexQuota: () => { throw new Error('boom'); } };
  const ok = JSON.parse(handle(JSON.stringify(bash(taskCmd())), deps).stdout).hookSpecificOutput;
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
