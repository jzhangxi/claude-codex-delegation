import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWindow, buildAgentQuota, recommend } from '../lib/quota-core.mjs';

const NOW = 1_800_000_000;
const q = (eff, extra = {}) => ({
  available: true, source: 'rollout', ageSeconds: 0, fiveHour: null, sevenDay: null,
  effectiveRemainingPct: eff, stale: false, ...extra,
});

test('ventana expirada se marca expired y stale y usedPct 0', () => {
  const w = normalizeWindow({ usedPct: 80, windowMin: 300, resetsAt: NOW - 10 }, NOW);
  assert.equal(w.expired, true);
  assert.equal(w.stale, true);
  assert.equal(w.usedPct, 0);
  assert.equal(w.remainingPct, 100);
});

test('ritmo = usedPct menos porcentaje transcurrido', () => {
  const w = normalizeWindow({ usedPct: 40, windowMin: 300, resetsAt: NOW + 150 * 60 }, NOW);
  assert.equal(w.pace, -10);
  assert.equal(w.remainingPct, 60);
  assert.equal(w.resetsInMin, 150);
  assert.equal(w.expired, false);
});

test('stale cuando la antigüedad supera el 10 % de la ventana', () => {
  const raw = { usedPct: 10, windowMin: 300, resetsAt: NOW + 3600 };
  const fresh = buildAgentQuota({ source: 'rollout', eventEpochSec: NOW - 1800, fiveHour: raw, sevenDay: null }, NOW);
  const old = buildAgentQuota({ source: 'rollout', eventEpochSec: NOW - 1801, fiveHour: raw, sevenDay: null }, NOW);
  assert.equal(fresh.stale, false);
  assert.equal(old.stale, true);
  assert.equal(old.ageSeconds, 1801);
});

test('cuota efectiva es el menor restante entre ventanas', () => {
  const a = buildAgentQuota({
    source: 'snapshot', eventEpochSec: NOW,
    fiveHour: { usedPct: 20, windowMin: 300, resetsAt: NOW + 3600 },
    sevenDay: { usedPct: 70, windowMin: 10080, resetsAt: NOW + 86400 },
  }, NOW);
  assert.equal(a.effectiveRemainingPct, 30);
  assert.equal(a.available, true);
});

test('ambos por encima de 30 % → route table', () => {
  const r = recommend({ claude: q(80), codex: q(60) });
  assert.equal(r.route, 'table');
  assert.equal(r.modelTier, 'default');
});

test('uno entre 15 y 30 y el otro >30 → route el otro', () => {
  assert.equal(recommend({ claude: q(20), codex: q(60) }).route, 'codex');
  assert.equal(recommend({ claude: q(60), codex: q(20) }).route, 'claude');
});

test('uno por debajo de 15 → ese agente excluido', () => {
  assert.equal(recommend({ claude: q(10), codex: q(25) }).route, 'codex');
  assert.equal(recommend({ claude: q(90), codex: q(5) }).route, 'claude');
});

test('ambos por debajo de 15 → route none', () => {
  assert.equal(recommend({ claude: q(10), codex: q(5) }).route, 'none');
});

test('por debajo de 30 % → modelTier reduced', () => {
  assert.equal(recommend({ claude: q(20), codex: q(5) }).modelTier, 'reduced');
  assert.equal(recommend({ claude: q(80), codex: q(80) }).modelTier, 'default');
});

test('restrictedPossible solo si la cuota efectiva de Codex supera 50', () => {
  assert.equal(recommend({ claude: q(80), codex: q(51) }).restrictedPossible, true);
  assert.equal(recommend({ claude: q(80), codex: q(50) }).restrictedPossible, false);
  assert.equal(recommend({ claude: q(80), codex: null }).restrictedPossible, false);
});

test('agente sin dato o stale añade nota de advertencia', () => {
  const a = recommend({ claude: q(80), codex: null });
  assert.ok(a.notes.length >= 1);
  const b = recommend({ claude: q(80), codex: q(80, { stale: true }) });
  assert.ok(b.notes.some((n) => /codex/i.test(n)));
  const c = recommend({ claude: q(80), codex: q(80) });
  assert.deepEqual(c.notes, []);
});

const RAW5 = (o = {}) => ({ usedPct: 90, windowMin: 300, resetsAt: NOW + 3600, ...o });
const RAW7 = (o = {}) => ({ usedPct: 40, windowMin: 10080, resetsAt: NOW + 86400, ...o });
const CODEX_OPTS = { resetUnknown: true, staleAfterSec: 1800 };

test('modo estricto: ventana reiniciada = uso desconocido, sin porcentaje viejo', () => {
  const w = normalizeWindow(RAW5({ resetsAt: NOW - 1 }), NOW, 0, CODEX_OPTS);
  assert.equal(w.expired, true);
  assert.equal(w.unknown, true);
  assert.equal(w.stale, true);
  assert.equal(w.usedPct, null);
  assert.equal(w.remainingPct, null);
  assert.equal(w.pace, null);
  assert.equal(w.resetsInMin, 0);
});

test('modo estricto: dato antiguo si el evento supera 30 min (1800 s exactos aún vale)', () => {
  const at = (age) => buildAgentQuota({
    source: 'rollout', eventEpochSec: NOW - age, fiveHour: RAW5(), sevenDay: RAW7(), ...CODEX_OPTS,
  }, NOW);
  assert.equal(at(1800).stale, false);
  assert.equal(at(1801).stale, true);
  assert.equal(at(1801).effectiveRemainingPct, 10);
});

test('modo estricto: una ventana reiniciada deja la otra decidir y el dato sigue siendo utilizable', () => {
  const q = buildAgentQuota({
    source: 'rollout', eventEpochSec: NOW - 60,
    fiveHour: RAW5({ resetsAt: NOW - 5 }), sevenDay: RAW7({ usedPct: 80 }), ...CODEX_OPTS,
  }, NOW);
  assert.equal(q.available, true);
  assert.equal(q.fiveHour.unknown, true);
  assert.notEqual(q.sevenDay.unknown, true);
  assert.equal(q.effectiveRemainingPct, 20);
  assert.equal(q.stale, false);
});

test('modo estricto: ambas ventanas reiniciadas -> sin porcentaje efectivo y antiguo', () => {
  const q = buildAgentQuota({
    source: 'rollout', eventEpochSec: NOW - 60,
    fiveHour: RAW5({ resetsAt: NOW - 5 }), sevenDay: RAW7({ resetsAt: NOW - 5 }), ...CODEX_OPTS,
  }, NOW);
  assert.equal(q.effectiveRemainingPct, null);
  assert.equal(q.stale, true);
});

test('modo estricto: cuota efectiva = la menor de las ventanas con dato válido', () => {
  const q = buildAgentQuota({
    source: 'rollout', eventEpochSec: NOW, fiveHour: RAW5({ usedPct: 20 }), sevenDay: RAW7({ usedPct: 95 }), ...CODEX_OPTS,
  }, NOW);
  assert.equal(q.effectiveRemainingPct, 5);
  assert.equal(q.stale, false);
});

test('sin modo estricto (Claude) el comportamiento anterior no cambia', () => {
  const w = normalizeWindow(RAW5({ resetsAt: NOW - 1 }), NOW);
  assert.equal(w.usedPct, 0);
  assert.equal(w.remainingPct, 100);
  assert.equal(w.unknown, undefined);
});
