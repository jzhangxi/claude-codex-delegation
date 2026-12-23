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
const quota = (o = {}) => ({
  available: true, source: 'x', ageSeconds: 1, fiveHour: null,
  sevenDay: { usedPct: 22 }, effectiveRemainingPct: 60, stale: false, ...o,
});
const st = (o = {}) => ({ ...emptyState(), ...o });
const ev = (o = {}) => evaluate({
  parsed: parsed(), codexQuota: quota(), state: st(), sessionId: 's1',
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

test('restringida -> ask con justificación, sin necesitar presupuesto (CA-08)', () => {
  const r = ev({ parsed: parsed({ effort: 'xhigh' }) });
  assert.equal(r.decision, 'ask');
  for (const w of ['xhigh', 'tarea', 'rondas', 'coste no medido', '60 %']) assert.ok(r.reason.includes(w), w);
  assert.ok(ev({ parsed: parsed({ model: 'gpt-6.2-astra' }), codexQuota: null }).reason.includes('sin dato'));
});

test('restringida siempre ask: modelo astra y esfuerzos xhigh/max/ultra, con cuota alta, corta o en segundo plano', () => {
  for (const p of [{ model: 'gpt-6.2-astra' }, { effort: 'xhigh' }, { effort: 'max' }, { effort: 'ultra' }]) {
    for (const extra of [{}, { long: false, subcommand: 'review' }, { background: true }]) {
      const r = ev({ parsed: parsed({ ...p, ...extra }), codexQuota: quota({ effectiveRemainingPct: 99 }) });
      assert.equal(r.decision, 'ask', JSON.stringify([p, extra]));
      assert.match(r.reason, /Configuración restringida detectada/);
    }
  }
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
  let s = st();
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
  assert.equal(ev({ parsed: parsed({ subcommand: 'review', long: false }), state: s, roundCap: 4 }).decision, 'allow');
});

test('deny no cambia contadores ni tareas', () => {
  const r = ev({ parsed: parsed({ resume: true, background: true }), state: st({ rounds: { r1: 3 } }) });
  assert.equal(r.decision, 'deny');
  assert.equal(r.nextState.activeTasks.length, 0);
});

test('delegación larga no-resume reinicia rounds', () => {
  const r = ev({ state: st({ rounds: { r1: 3, r2: 1 } }) });
  assert.equal(r.decision, 'allow');
  assert.equal(r.nextState.rounds.r1, 0);
  assert.equal(r.nextState.rounds.r2, 1);
});

test('codex-cli resume cuenta como ronda aunque parsed.resume sea false', () => {
  const p = parsed({ tool: 'codex-cli', subcommand: 'resume', resume: false });
  const r = ev({ parsed: p, state: st({ rounds: { r1: 2 } }) });
  assert.equal(r.decision, 'allow');
  assert.equal(r.nextState.rounds.r1, 3);
  const denied = ev({ parsed: p, state: r.nextState });
  assert.equal(denied.decision, 'deny');
  assert.equal(denied.nextState.rounds.r1, 3);
});

test('otra tarea activa en el repo -> ask; en otro repo o expirada no (una sola tarea en segundo plano por repo)', () => {
  const t = (o) => ({ id: 'a', repo: 'r1', startedAt: NOW - 10, background: true, ...o });
  const r = ev({ state: st({ activeTasks: [t()] }) });
  assert.equal(r.decision, 'ask');
  assert.ok(r.reason.includes('paraleliza'));
  assert.equal(ev({ state: st({ activeTasks: [t({ repo: 'r2' })] }) }).decision, 'allow');
  const e = ev({ state: st({ activeTasks: [t({ startedAt: NOW - 7200 })] }) });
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

test('delegación larga sin presupuesto: permitida sin salida con cuota fresca y suficiente', () => {
  for (const sessionId of ['s1', 'otra', undefined]) {
    const r = ev({ sessionId });
    assert.equal(r.decision, 'allow');
    assert.equal(r.reason, '');
    assert.deepEqual(r.warnings, []);
  }
});

test('cuota fresca: < 15 % -> ask (cuota muy baja); 15 % o más -> permitir (CA-09)', () => {
  const r = ev({ codexQuota: quota({ effectiveRemainingPct: 14.9 }) });
  assert.equal(r.decision, 'ask');
  assert.match(r.reason, /Cuota efectiva de Codex baja \(14\.9 %/);
  assert.equal(ev({ codexQuota: quota({ effectiveRemainingPct: 10 }) }).decision, 'ask');
  for (const pct of [15, 15.1, 100]) {
    const ok = ev({ codexQuota: quota({ effectiveRemainingPct: pct }) });
    assert.equal(ok.decision, 'allow', String(pct));
    assert.deepEqual(ok.warnings, []);
  }
  assert.equal(ev({ parsed: parsed({ subcommand: 'review', long: false }), codexQuota: quota({ effectiveRemainingPct: 10 }) }).decision, 'allow');
});

test('cuota antigua o ausente (aunque baja) -> permitir con aviso de cuota no fiable', () => {
  for (const q of [null, quota({ stale: true, effectiveRemainingPct: 3 }), quota({ available: false, effectiveRemainingPct: null })]) {
    const r = ev({ codexQuota: q });
    assert.equal(r.decision, 'allow');
    assert.equal(r.reason, '');
    assert.match(r.warnings.join(' '), /cuota.*(ausente|antiguo).*fiable/i);
  }
});

test('ventana reiniciada: dato antiguo sin porcentaje efectivo -> permitir con aviso', () => {
  const r = ev({ codexQuota: quota({ stale: true, effectiveRemainingPct: null, fiveHour: { unknown: true }, sevenDay: { remainingPct: 80 } }) });
  assert.equal(r.decision, 'allow');
  assert.ok(r.warnings.length >= 1);
});

test('cuota antigua o ausente en comandos cortos -> allow con warning', () => {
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

test('nextState no comparte referencias con input.state', () => {
  const s = st({ activeTasks: [{ id: 'a', repo: 'r9', startedAt: NOW - 5, background: true }], rounds: { r1: 1 } });
  const snap = JSON.stringify(s);
  const r = ev({ state: s, parsed: parsed({ background: true }) });
  r.nextState.activeTasks[0].id = 'zzz';
  r.nextState.rounds.r1 = 77;
  assert.equal(JSON.stringify(s), snap);
});

test('evaluate inicializa activeTasks y rounds cuando faltan', () => {
  const state = {};
  const r = ev({ state });
  assert.equal(r.decision, 'allow');
  assert.deepEqual(r.nextState.activeTasks, []);
  assert.deepEqual(r.nextState.rounds, { r1: 0 });
  const skipped = ev({ state, parsed: null });
  assert.deepEqual(skipped.nextState, { activeTasks: [], rounds: {} });
  assert.deepEqual(state, {});
});

test('evaluate no tiene tope de delegaciones por sesión ni lee presupuesto', () => {
  let s = st({ budget: { sessionId: 's1', delegationsLimit: 1, delegationsUsed: 9 } });
  for (let i = 0; i < 30; i++) {
    const r = ev({ state: s });
    assert.equal(r.decision, 'allow', `delegación ${i}`);
    s = r.nextState;
  }
});

test('protectsState documenta el alcance de su detección textual', () => {
  const source = readFileSync(new URL('../lib/guard-rules.mjs', import.meta.url), 'utf8');
  const comment = source.match(/((?:^\/\/[^\r\n]*\r?\n)+)export function protectsState\(/m)?.[1] ?? '';
  assert.match(comment, /coincidencia de texto/i);
  assert.match(comment, /ofuscados.*eludir/i);
  assert.match(comment, /estado de delegación/i);
  assert.match(comment, /pide confirmación.*intento visible/i);
});

test('protectsState', () => {
  const cases = [
    ['', 'Write', 'C:\\Users\\x\\.claude\\delegation-state.json', true],
    ['', 'Edit', '/home/x/.claude/Delegation-State.JSON', true],
    ['', 'NotebookEdit', 'a/delegation-state.json', true],
    ['', 'Write', 'C:\\Users\\x\\otro.json', false],
    ['cat ~/.claude/delegation-state.json', 'Bash', undefined, true],
    ['node install.mjs budget --codex-pct 10', 'Bash', undefined, false],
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

test('alias cortos que Codex rechaza con cuenta ChatGPT -> deny con el id completo', () => {
  for (const model of ['astra', 'Sol', 'terra', 'luna']) {
    const r = ev({ parsed: parsed({ model }) });
    assert.equal(r.decision, 'deny', model);
    assert.ok(r.reason.includes('id completo'), r.reason);
    assert.ok(!/gpt-d/.test(r.reason), 'sin versión fija');
  }
  assert.equal(ev({ parsed: parsed({ model: 'gpt-6.2-sol' }) }).decision, 'allow');
  assert.equal(ev({ parsed: parsed({ model: 'spark' }) }).decision, 'allow');
});
