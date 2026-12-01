import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

test('acepta exactamente 100 % en ambas ventanas sin modificar el informe', () => {
  const report = Object.freeze({
    fiveHourPct: 100, fiveHourResetsAt: NOW + H,
    sevenDayPct: 100, sevenDayResetsAt: NOW + H,
  });
  const quota = claudeQuotaFromReport(report, NOW);
  assert.equal(quota.fiveHour.usedPct, 100);
  assert.equal(quota.sevenDay.usedPct, 100);
  assert.equal(quota.effectiveRemainingPct, 0);
  assert.deepEqual(describeIgnoredWindows(report), []);
});

test('ignora Infinity y un porcentaje numérico pasado como string', () => {
  const report = {
    fiveHourPct: Infinity, fiveHourResetsAt: NOW + H,
    sevenDayPct: '36', sevenDayResetsAt: NOW + H,
  };
  const quota = claudeQuotaFromReport(report, NOW);
  assert.equal(quota.fiveHour, null);
  assert.equal(quota.sevenDay, null);
  assert.equal(quota.available, false);
  assert.equal(describeIgnoredWindows(report).length, 2);
});

test('undefined y null dejan las dos ventanas sin dato', () => {
  for (const report of [undefined, null]) {
    const quota = claudeQuotaFromReport(report, NOW);
    assert.equal(quota.available, false);
    assert.equal(quota.fiveHour, null);
    assert.equal(quota.sevenDay, null);
    assert.equal(describeIgnoredWindows(report).length, 2);
  }
});

test('las duraciones de las ventanas de Claude se definen una sola vez', () => {
  const source = readFileSync(new URL('../lib/quota-claude.mjs', import.meta.url), 'utf8');
  for (const duration of [300, 10080]) {
    assert.equal(source.match(new RegExp(`\\b${duration}\\b`, 'g'))?.length, 1, `${duration} min`);
  }
});
