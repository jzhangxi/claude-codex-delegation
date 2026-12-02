import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync, utimesSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCodexQuota } from '../lib/quota-codex.mjs';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
// 2026-11-30T22:10:00Z, dentro de ambas ventanas de las fixtures
const NOW = Math.floor(Date.parse('2026-11-30T22:10:00Z') / 1000);

function setup() {
  const home = mkdtempSync(join(tmpdir(), 'codex-quota-'));
  const dir = join(home, '.codex', 'sessions', '2026', '11', '30');
  mkdirSync(dir, { recursive: true });
  return { home, dir, done: () => rmSync(home, { recursive: true, force: true }) };
}
const touch = (p, sec) => utimesSync(p, sec, sec);

test('devuelve primary y secondary del último evento', () => {
  const t = setup();
  try {
    copyFileSync(join(FIX, 'rollout-ok.jsonl'), join(t.dir, 'rollout-a.jsonl'));
    const r = readCodexQuota({ homeDir: t.home, nowSec: NOW });
    assert.equal(r.available, true);
    assert.equal(r.source, 'rollout');
    assert.equal(r.fiveHour.usedPct, 5);
    assert.equal(r.sevenDay.usedPct, 23);
    assert.equal(r.fiveHour.windowMin, 300);
    assert.equal(r.sevenDay.windowMin, 10080);
    assert.equal(r.fiveHour.resetsAt, 1796093065);
    assert.equal(r.ageSeconds, NOW - Math.floor(Date.parse('2026-11-30T22:02:01.770Z') / 1000) );
  } finally { t.done(); }
});

test('ignora la última línea truncada y usa la anterior', () => {
  const t = setup();
  try {
    copyFileSync(join(FIX, 'rollout-truncated.jsonl'), join(t.dir, 'rollout-a.jsonl'));
    const r = readCodexQuota({ homeDir: t.home, nowSec: NOW });
    assert.equal(r.available, true);
    assert.equal(r.fiveHour.usedPct, 7);
    assert.equal(r.sevenDay.usedPct, 30);
  } finally { t.done(); }
});

test('carpeta de sesiones inexistente → available false', () => {
  const home = mkdtempSync(join(tmpdir(), 'codex-quota-'));
  try {
    const r = readCodexQuota({ homeDir: home, nowSec: NOW });
    assert.equal(r.available, false);
    assert.equal(r.source, 'rollout');
    assert.equal(r.fiveHour, null);
    assert.equal(r.sevenDay, null);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('archivo más reciente sin rate_limits → usa el siguiente archivo', () => {
  const t = setup();
  try {
    const old = join(t.dir, 'rollout-old.jsonl');
    const recent = join(t.dir, 'rollout-new.jsonl');
    copyFileSync(join(FIX, 'rollout-ok.jsonl'), old);
    writeFileSync(recent, '{"timestamp":"2026-11-30T22:09:00.000Z","type":"session_meta","payload":{}}\n');
    touch(old, 1000);
    touch(recent, 2000);
    const r = readCodexQuota({ homeDir: t.home, nowSec: NOW });
    assert.equal(r.available, true);
    assert.equal(r.fiveHour.usedPct, 5);
  } finally { t.done(); }
});

test('lee solo la cola del archivo (512 KB)', () => {
  const t = setup();
  try {
    const okLine = readFileSync(join(FIX, 'rollout-ok.jsonl'), 'utf8').trim().split('\n')[2];
    const filler = JSON.stringify({ timestamp: '2026-11-30T22:00:00.000Z', type: 'x', pad: 'x'.repeat(1000) }) + '\n';
    const head = okLine + '\n';
    const body = filler.repeat(Math.ceil((600 * 1024) / filler.length));
    writeFileSync(join(t.dir, 'rollout-big.jsonl'), head + body);
    const r = readCodexQuota({ homeDir: t.home, nowSec: NOW });
    assert.equal(r.available, false, 'el evento fuera de la cola de 512 KB no debe leerse');
  } finally { t.done(); }
});

const EVENT = Math.floor(Date.parse('2026-11-30T22:02:01.770Z') / 1000);

test('evento de más de 30 min -> dato antiguo; hasta 30 min -> fresco', () => {
  const t = setup();
  try {
    copyFileSync(join(FIX, 'rollout-ok.jsonl'), join(t.dir, 'rollout-a.jsonl'));
    assert.equal(readCodexQuota({ homeDir: t.home, nowSec: EVENT + 1800 }).stale, false);
    const old = readCodexQuota({ homeDir: t.home, nowSec: EVENT + 1801 });
    assert.equal(old.stale, true);
    assert.equal(old.effectiveRemainingPct, 77);
  } finally { t.done(); }
});

test('ventana de 5 h reiniciada: uso desconocido y la semanal decide', () => {
  const t = setup();
  try {
    copyFileSync(join(FIX, 'rollout-ok.jsonl'), join(t.dir, 'rollout-a.jsonl'));
    const r = readCodexQuota({ homeDir: t.home, nowSec: 1796093070 });
    assert.equal(r.available, true);
    assert.equal(r.fiveHour.unknown, true);
    assert.equal(r.fiveHour.usedPct, null);
    assert.equal(r.sevenDay.remainingPct, 77);
    assert.equal(r.effectiveRemainingPct, 77);
    assert.equal(r.stale, true);
  } finally { t.done(); }
});

test('ambas ventanas reiniciadas: sin porcentaje efectivo', () => {
  const t = setup();
  try {
    copyFileSync(join(FIX, 'rollout-ok.jsonl'), join(t.dir, 'rollout-a.jsonl'));
    const r = readCodexQuota({ homeDir: t.home, nowSec: 1796592790 });
    assert.equal(r.effectiveRemainingPct, null);
    assert.equal(r.stale, true);
  } finally { t.done(); }
});

test('evento sin marca de tiempo válida: dato antiguo', () => {
  const t = setup();
  try {
    const line = readFileSync(join(FIX, 'rollout-ok.jsonl'), 'utf8').trim().split('\n')[2]
      .replace(/"timestamp":"[^"]*"/, '"timestamp":"no"');
    writeFileSync(join(t.dir, 'rollout-a.jsonl'), line + '\n');
    const r = readCodexQuota({ homeDir: t.home, nowSec: EVENT });
    assert.equal(r.available, true);
    assert.equal(r.ageSeconds, null);
    assert.equal(r.stale, true);
  } finally { t.done(); }
});
