import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluate, protectsState } from '../lib/guard-rules.mjs';
import { emptyState } from '../lib/state.mjs';

const NOW = 5000;
const defaults = { model: 'gpt-6.2-sol', effort: 'medium' };
const parsed = (o = {}) => ({
  tool: 'companion', subcommand: 'task', model: null, effort: null,
  background: false, resume: false, long: true, write: false, ...o,
});
const budget = (o = {}) => ({
  sessionId: 's1', grantedAt: 4000, expiresAt: 4000 + 14400, codexPctLimit: 10,
  startCodexUsedPct: 20, delegationsLimit: 5, delegationsUsed: 0, backgroundLimit: 1, ...o,
});
const quota = (o = {}) => ({
  available: true, source: 'x', ageSeconds: 1, fiveHour: null,
  sevenDay: { usedPct: 22 }, effectiveRemainingPct: 60, stale: false, ...o,
});
const st = (o = {}) => ({ ...emptyState(), ...o });
const ev = (o = {}) => evaluate({
  parsed: parsed(), codexQuota: quota(), state: st({ budget: budget() }), sessionId: 's1',
  repoKey: 'r1', toolUseId: 't1', nowSec: NOW, defaults, ...o,
});

test('parsed null -> allow sin cambios', () => {
  const s = st({ rounds: { r1: 2 } });
  const r = ev({ parsed: null, state: s });
  assert.equal(r.decision, 'allow');
  assert.equal(r.reason, '');
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.nextState, s);
  assert.notEqual(r.nextState, s);
});

test('restringida con presupuesto vigente -> ask con justificación (CA-08)', () => {
  const r = ev({ parsed: parsed({ effort: 'xhigh' }) });
  assert.equal(r.decision, 'ask');
  for (const w of ['xhigh', 'tarea', 'rondas', 'coste no medido', '60 %']) assert.ok(r.reason.includes(w), w);
  assert.ok(ev({ parsed: parsed({ model: 'gpt-6.2-astra' }), codexQuota: null }).reason.includes('sin dato'));
});

test('restringida gana a ronda sobre tope', () => {
  const r = ev({ parsed: parsed({ subcommand: 'review', long: false, effort: 'max' }), state: st({ rounds: { r1: 3 } }) });
  assert.equal(r.decision, 'ask');
});

test('restringida informa también del tope de rondas alcanzado', () => {
  const p = parsed({ subcommand: 'review', long: false, effort: 'max' });
  const s = st({ rounds: { r1: 4 } });
  const r = ev({ parsed: p, state: s, roundCap: 4 });
  assert.equal(r.decision, 'ask');
  assert.match(r.reason, /Configuración restringida.*Además, el tope de rondas está superado \(4 de 4\)\.$/);
  assert.doesNotMatch(ev({ parsed: p, state: s, roundCap: 5 }).reason, /está superado/);
});

test('rondas 1-3 incrementan por review/adversarial-review/resume; la 4 con tope 3 -> deny (CA-11)', () => {
  let s = st({ budget: budget() });
  const cmds = [
    parsed({ subcommand: 'review', long: false }),
    parsed({ subcommand: 'adversarial-review', long: false }),
    parsed({ subcommand: 'task', resume: true }),
  ];
  cmds.forEach((p, i) => {
    const r = ev({ parsed: p, state: s });
    assert.equal(r.decision, 'allow', `ronda ${i + 1}`);
    assert.equal(r.nextState.rounds.r1, i + 1);
    s = r.nextState;
  });
  const d = ev({ parsed: parsed({ subcommand: 'resume', resume: true }), state: s });
  assert.equal(d.decision, 'deny');
  assert.ok(d.reason.length > 0);
  assert.equal(d.nextState.rounds.r1, 3);
  assert.equal(d.nextState.budget.delegationsUsed, s.budget.delegationsUsed);
  assert.equal(ev({ parsed: parsed({ subcommand: 'review', long: false }), state: s, roundCap: 4 }).decision, 'allow');
});

test('deny no cambia contadores ni tareas', () => {
  const r = ev({ parsed: parsed({ resume: true, background: true }), state: st({ budget: budget(), rounds: { r1: 3 } }) });
  assert.equal(r.decision, 'deny');
  assert.equal(r.nextState.activeTasks.length, 0);
});

test('delegación larga no-resume reinicia rounds', () => {
  const r = ev({ state: st({ budget: budget(), rounds: { r1: 3, r2: 1 } }) });
  assert.equal(r.decision, 'allow');
  assert.equal(r.nextState.rounds.r1, 0);
  assert.equal(r.nextState.rounds.r2, 1);
});

test('codex-cli resume cuenta como ronda aunque parsed.resume sea false', () => {
  const p = parsed({ tool: 'codex-cli', subcommand: 'resume', resume: false });
  const r = ev({ parsed: p, state: st({ budget: budget(), rounds: { r1: 2 } }) });
  assert.equal(r.decision, 'allow');
  assert.equal(r.nextState.rounds.r1, 3);
  const denied = ev({ parsed: p, state: r.nextState });
  assert.equal(denied.decision, 'deny');
  assert.equal(denied.nextState.rounds.r1, 3);
});

test('larga sin presupuesto -> ask (CA-07); otra sesión también', () => {
  assert.equal(ev({ state: st() }).decision, 'ask');
  const r = ev({ sessionId: 'otra' });
  assert.equal(r.decision, 'ask');
  assert.ok(r.reason.includes('persona usuaria'));
});

test('ask sin presupuesto no incrementa delegationsUsed (no hay presupuesto)', () => {
  const r = ev({ state: st() });
  assert.equal(r.nextState.budget, null);
});

test('delegationsUsed = delegationsLimit -> ask (CA-14)', () => {
  const r = ev({ state: st({ budget: budget({ delegationsUsed: 5 }) }) });
  assert.equal(r.decision, 'ask');
  assert.ok(r.reason.includes('agotado'));
  assert.equal(r.nextState.budget.delegationsUsed, 6);
});

test('cuota semanal consumida desde la concesión >= límite -> ask', () => {
  const r = ev({ codexQuota: quota({ sevenDay: { usedPct: 30 } }) });
  assert.equal(r.decision, 'ask');
  assert.equal(ev({ codexQuota: quota({ sevenDay: { usedPct: 29 } }) }).decision, 'allow');
});

test('I6b: descenso de cuota semanal pide confirmación y mantiene los otros límites', () => {
  const codexQuota = quota({ sevenDay: { usedPct: 19 } });
  const r = ev({ codexQuota });
  assert.equal(r.decision, 'ask');
  assert.match(r.reason, /no se puede medir.*ventana semanal.*reiniciado/i);
  assert.equal(r.nextState.budget.delegationsUsed, 1);
  assert.equal(ev({ codexQuota: quota({ sevenDay: { usedPct: 20 } }) }).decision, 'allow');

  const used = ev({ codexQuota, state: st({ budget: budget({ delegationsUsed: 5 }) }) });
  assert.match(used.reason, /delegaciones usadas 5 de 5/);
  const activeTasks = [{ id: 'a', repo: 'r1', startedAt: NOW - 10, background: true }];
  const background = ev({ codexQuota, parsed: parsed({ background: true }),
    state: st({ budget: budget(), activeTasks }) });
  assert.match(background.reason, /tareas en segundo plano activas/);
});

test('presupuesto vigente con porcentajes inválidos se considera agotado', () => {
  for (const field of ['startCodexUsedPct', 'codexPctLimit']) {
    for (const value of [NaN, Infinity, -Infinity, '10', null, undefined]) {
      const state = st({ budget: budget({ [field]: value }) });
      const r = ev({ state });
      assert.equal(r.decision, 'ask', `${field}: ${value}`);
      assert.match(r.reason, /Presupuesto.*agotado.*presupuesto inválido/i);
    }
  }
});

test('cuota ausente en presupuesto -> allow con warning', () => {
  for (const q of [null, quota({ sevenDay: null })]) {
    const r = ev({ codexQuota: q });
    assert.equal(r.decision, 'allow');
    assert.ok(r.warnings.length >= 1);
  }
});

test('segundo plano: límite de tareas del presupuesto -> ask', () => {
  const s = st({ budget: budget({ backgroundLimit: 1 }), activeTasks: [{ id: 'a', repo: 'r1', startedAt: NOW - 10, background: true }] });
  const r = ev({ parsed: parsed({ background: true }), state: s });
  assert.equal(r.decision, 'ask');
  assert.ok(r.reason.includes('segundo plano'));
});

test('otra tarea activa en el repo -> ask; en otro repo o expirada no', () => {
  const t = (o) => ({ id: 'a', repo: 'r1', startedAt: NOW - 10, background: true, ...o });
  const r = ev({ state: st({ budget: budget(), activeTasks: [t()] }) });
  assert.equal(r.decision, 'ask');
  assert.ok(r.reason.includes('paraleliza'));
  assert.equal(ev({ state: st({ budget: budget(), activeTasks: [t({ repo: 'r2' })] }) }).decision, 'allow');
  const e = ev({ state: st({ budget: budget(), activeTasks: [t({ startedAt: NOW - 7200 })] }) });
  assert.equal(e.decision, 'allow');
  assert.equal(e.nextState.activeTasks.length, 0);
});

test('tarea en primer plano nunca se añade; en segundo plano añade una', () => {
  assert.equal(ev().nextState.activeTasks.length, 0);
  const r = ev({ parsed: parsed({ background: true }) });
  assert.deepEqual(r.nextState.activeTasks, [{ id: 't1', repo: 'r1', startedAt: NOW, background: true }]);
});

test('I2: result y cancel permiten y conservan las tareas hasta los 7200 s', () => {
  const tasks = [
    { id: 'a', repo: 'r1', startedAt: NOW - 10, background: true },
    { id: 'b', repo: 'r2', startedAt: NOW - 10, background: true },
  ];
  for (const sub of ['result', 'cancel']) {
    const p = parsed({ subcommand: sub, long: false });
    const r = ev({ parsed: p, state: st({ activeTasks: tasks }) });
    assert.equal(r.decision, 'allow');
    assert.deepEqual(r.nextState.activeTasks, tasks);
    const beforeTtl = ev({ parsed: p, state: r.nextState, nowSec: NOW - 10 + 7199 });
    assert.deepEqual(beforeTtl.nextState.activeTasks, tasks);
    const atTtl = ev({ parsed: p, state: r.nextState, nowSec: NOW - 10 + 7200 });
    assert.deepEqual(atTtl.nextState.activeTasks, []);
  }
});

test('status y setup -> allow sin tocar tareas', () => {
  const tasks = [{ id: 'a', repo: 'r1', startedAt: NOW - 10, background: true }];
  for (const sub of ['status', 'setup']) {
    const r = ev({ parsed: parsed({ subcommand: sub, long: false }), state: st({ activeTasks: tasks }) });
    assert.equal(r.decision, 'allow');
    assert.equal(r.nextState.activeTasks.length, 1);
  }
});

test('cuota efectiva 10 % en delegación larga -> ask (CA-09)', () => {
  const r = ev({ codexQuota: quota({ effectiveRemainingPct: 10 }) });
  assert.equal(r.decision, 'ask');
  assert.ok(r.reason.includes('10 %'));
  assert.equal(ev({ parsed: parsed({ subcommand: 'review', long: false }), codexQuota: quota({ effectiveRemainingPct: 10 }) }).decision, 'allow');
});

test('cuota caducada o ausente -> allow con warning', () => {
  for (const q of [null, quota({ stale: true }), quota({ available: false })]) {
    const r = ev({ codexQuota: q, parsed: parsed({ subcommand: 'review', long: false }) });
    assert.equal(r.decision, 'allow');
    assert.ok(r.warnings.length >= 1);
  }
  assert.deepEqual(ev().warnings, []);
});

test('delegación larga avisa si la cuota vigente no tiene porcentaje efectivo finito', () => {
  for (const value of [NaN, Infinity, -Infinity, '60', null, undefined]) {
    const codexQuota = quota({ effectiveRemainingPct: value });
    const r = ev({ codexQuota });
    assert.equal(r.decision, 'allow');
    assert.match(r.warnings.join(' '), /porcentaje efectivo.*Codex/i);
    assert.deepEqual(ev({ codexQuota, parsed: parsed({ subcommand: 'review', long: false }) }).warnings, []);
    assert.doesNotMatch(ev({ codexQuota: { ...codexQuota, stale: true } }).warnings.join(' '), /porcentaje efectivo/i);
  }
});

test('review sin presupuesto -> allow (no es delegación larga) y no reinicia rondas', () => {
  const r = ev({ parsed: parsed({ subcommand: 'review', long: false }), state: st({ rounds: { r1: 1 } }) });
  assert.equal(r.decision, 'allow');
  assert.equal(r.nextState.rounds.r1, 2);
});

test('delegación larga permitida incrementa delegationsUsed', () => {
  const r = ev();
  assert.equal(r.nextState.budget.delegationsUsed, 1);
});

test('nextState no comparte referencias con input.state', () => {
  const s = st({ budget: budget(), activeTasks: [{ id: 'a', repo: 'r9', startedAt: NOW - 5, background: true }], rounds: { r1: 1 } });
  const snap = JSON.stringify(s);
  const r = ev({ state: s, parsed: parsed({ background: true }) });
  r.nextState.budget.delegationsUsed = 99;
  r.nextState.activeTasks[0].id = 'zzz';
  r.nextState.rounds.r1 = 77;
  assert.equal(JSON.stringify(s), snap);
});

test('evaluate inicializa activeTasks y rounds cuando faltan', () => {
  const state = { budget: budget() };
  const r = ev({ state });
  assert.equal(r.decision, 'allow');
  assert.deepEqual(r.nextState.activeTasks, []);
  assert.deepEqual(r.nextState.rounds, { r1: 0 });
  const skipped = ev({ state, parsed: null });
  assert.deepEqual(skipped.nextState, { ...state, activeTasks: [], rounds: {} });
  assert.deepEqual(state, { budget: budget() });
});

test('protectsState documenta el alcance de su detección textual', () => {
  const source = readFileSync(new URL('../lib/guard-rules.mjs', import.meta.url), 'utf8');
  const comment = source.match(/((?:^\/\/[^\r\n]*\r?\n)+)export function protectsState\(/m)?.[1] ?? '';
  assert.match(comment, /coincidencia de texto/i);
  assert.match(comment, /ofuscados.*eludir/i);
  assert.match(comment, /solo la persona usuaria puede conceder.*presupuesto/i);
  assert.match(comment, /pide confirmación.*intento visible/i);
});

test('protectsState', () => {
  const cases = [
    ['', 'Write', 'C:\\Users\\x\\.claude\\delegation-state.json', true],
    ['', 'Edit', '/home/x/.claude/Delegation-State.JSON', true],
    ['', 'NotebookEdit', 'a/delegation-state.json', true],
    ['', 'Write', 'C:\\Users\\x\\otro.json', false],
    ['cat ~/.claude/delegation-state.json', 'Bash', undefined, true],
    ['node install.mjs budget --codex-pct 10', 'Bash', undefined, true],
    ['npx claude-codex-delegation budget --delegations 5', 'Bash', undefined, true],
    ['node install.mjs status', 'Bash', undefined, false],
    ['git status', 'Bash', undefined, false],
    ['echo delegation-state.json', 'Read', undefined, false],
    [undefined, 'Bash', undefined, false],
    ['git status', undefined, undefined, false],
    ['', 'Write', undefined, false],
    [{}, 'Bash', undefined, false],
  ];
  for (const [c, t, f, want] of cases) assert.equal(protectsState(c, t, f), want, `${t} ${c} ${f}`);
});
