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
