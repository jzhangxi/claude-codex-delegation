import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claudeQuotaFromReport, describeIgnoredWindows } from '../lib/quota-claude.mjs';

const NOW = 1_800_000_000;
const H = 3600;

test('ambas ventanas válidas: usedPct 36 y 15 con ageSeconds 0', () => {
  const q = claudeQuotaFromReport({
    fiveHourPct: 36, fiveHourResetsAt: NOW + 2 * H,
    sevenDayPct: 15, sevenDayResetsAt: NOW + 72 * H,
  }, NOW);
  assert.equal(q.available, true);
  assert.equal(q.source, 'reported');
  assert.equal(q.ageSeconds, 0);
  assert.equal(q.fiveHour.usedPct, 36);
  assert.equal(q.fiveHour.windowMin, 300);
  assert.equal(q.sevenDay.usedPct, 15);
  assert.equal(q.sevenDay.windowMin, 10080);
  assert.equal(q.effectiveRemainingPct, 64);
  assert.equal(q.stale, false);
});

test('falta resetsAt: ventana ignorada y available según la otra', () => {
  const r = { fiveHourPct: 36, sevenDayPct: 15, sevenDayResetsAt: NOW + 72 * H };
  const q = claudeQuotaFromReport(r, NOW);
  assert.equal(q.fiveHour, null);
  assert.equal(q.sevenDay.usedPct, 15);
  assert.equal(q.available, true);
  assert.equal(describeIgnoredWindows(r).length, 1);
});

test('sin ninguna ventana: available false', () => {
  const q = claudeQuotaFromReport({}, NOW);
  assert.equal(q.available, false);
  assert.equal(q.fiveHour, null);
  assert.equal(q.sevenDay, null);
  assert.equal(q.effectiveRemainingPct, null);
  assert.equal(describeIgnoredWindows({}).length, 2);
});

test('porcentaje fuera de 0-100 o no finito: ventana ignorada', () => {
  const q = claudeQuotaFromReport({
    fiveHourPct: 120, fiveHourResetsAt: NOW + H,
    sevenDayPct: NaN, sevenDayResetsAt: NOW + H,
  }, NOW);
  assert.equal(q.available, false);
  const q2 = claudeQuotaFromReport({ fiveHourPct: -1, fiveHourResetsAt: NOW + H, sevenDayPct: 0, sevenDayResetsAt: NOW + H }, NOW);
  assert.equal(q2.fiveHour, null);
  assert.equal(q2.sevenDay.usedPct, 0);
});

test('resetsAt no numérico: ventana ignorada', () => {
  const q = claudeQuotaFromReport({ fiveHourPct: 10, fiveHourResetsAt: '2026-12-01T10:00:00Z' }, NOW);
  assert.equal(q.available, false);
});

test('resetsAt pasado: ventana expired y agente stale', () => {
  const q = claudeQuotaFromReport({ fiveHourPct: 36, fiveHourResetsAt: NOW - 10 }, NOW);
  assert.equal(q.fiveHour.expired, true);
  assert.equal(q.stale, true);
});
