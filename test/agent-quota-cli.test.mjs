import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { run } from '../agent-quota.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(ROOT, 'test', 'fixtures');
const NOW = Math.floor(Date.parse('2026-11-30T22:10:00Z') / 1000);

function setup(withCodex = true) {
  const home = mkdtempSync(join(tmpdir(), 'agent-quota-cli-'));
  if (withCodex) {
    const dir = join(home, '.codex', 'sessions', '2026', '11', '30');
    mkdirSync(dir, { recursive: true });
    copyFileSync(join(FIX, 'rollout-ok.jsonl'), join(dir, 'rollout-a.jsonl'));
  }
  return { home, done: () => rmSync(home, { recursive: true, force: true }) };
}

function exec(argv, home) {
  let out = '';
  let err = '';
  const code = run([...argv, '--home', home], {
    nowSec: NOW,
    stdout: { write: (s) => { out += s; } },
    stderr: { write: (s) => { err += s; } },
  });
  return { code, out, err };
}

const claudeArgs = ['--claude-5h', '36', '--claude-5h-resets', String(NOW + 3 * 3600),
  '--claude-7d', '15', '--claude-7d-resets', String(NOW + 22 * 3600)];

test('--json produce agents.claude, agents.codex y recommendation', () => {
  const t = setup();
  try {
    const r = exec(['--json'], t.home);
    assert.equal(r.code, 0);
    const j = JSON.parse(r.out);
    assert.equal(j.generatedAt, new Date(NOW * 1000).toISOString());
    assert.ok(j.agents.claude);
    assert.equal(j.agents.codex.available, true);
    assert.equal(j.agents.codex.source, 'rollout');
    assert.equal(j.agents.codex.fiveHour.usedPct, 5);
    assert.equal(j.agents.codex.sevenDay.usedPct, 23);
    assert.ok(j.recommendation);
    assert.ok(Array.isArray(j.recommendation.notes));
    assert.ok('route' in j.recommendation && 'modelTier' in j.recommendation && 'restrictedPossible' in j.recommendation);
  } finally { t.done(); }
});

test('sin --claude-*: Claude sin dato, exit 0', () => {
  const t = setup();
  try {
    const j = JSON.parse(exec(['--json'], t.home).out);
    assert.equal(j.agents.claude.available, false);
    const h = exec([], t.home);
    assert.equal(h.code, 0);
    assert.match(h.out, /sin dato/i);
  } finally { t.done(); }
});

test('con 36/15 y reinicios futuros: Claude source reported', () => {
  const t = setup();
  try {
    const r = exec(['--json', ...claudeArgs], t.home);
    assert.equal(r.code, 0);
    const c = JSON.parse(r.out).agents.claude;
    assert.equal(c.available, true);
    assert.equal(c.source, 'reported');
    assert.equal(c.fiveHour.usedPct, 36);
    assert.equal(c.sevenDay.usedPct, 15);
    assert.equal(c.effectiveRemainingPct, 64);
    const h = exec(claudeArgs, t.home);
    assert.match(h.out, /reported|informado/i);
    assert.match(h.out, /36/);
  } finally { t.done(); }
});

test('solo flags de 5h: añade nota de ventana ignorada', () => {
  const t = setup();
  try {
    const r = exec(['--json', '--claude-5h', '36', '--claude-5h-resets', String(NOW + 3600)], t.home);
    const j = JSON.parse(r.out);
    assert.equal(j.agents.claude.available, true);
    assert.ok(j.recommendation.notes.some((n) => /semanal/.test(n) && /ignorada/.test(n)));
  } finally { t.done(); }
});

test('valor no numérico → exit 2 y error en español', () => {
  const t = setup();
  try {
    const r = exec(['--claude-5h', 'abc', '--claude-5h-resets', '1'], t.home);
    assert.equal(r.code, 2);
    assert.match(r.err, /Error/);
    assert.equal(r.out, '');
    assert.equal(exec(['--claude-7d-resets', 'x'], t.home).code, 2);
    assert.equal(exec(['--claude-5h'], t.home).code, 2);
    assert.equal(exec(['--nope'], t.home).code, 2);
  } finally { t.done(); }
});

test('--help explica get_usage y segundos Unix', () => {
  const r = exec(['--help'], tmpdir());
  assert.equal(r.code, 0);
  assert.match(r.out, /get_usage/);
  assert.match(r.out, /segundos Unix/);
});

function runAt(argv, nowSec, home) {
  let out = '';
  const code = run([...argv, '--home', home], { nowSec, stdout: { write: (x) => { out += x; } }, stderr: { write() {} } });
  return { code, out };
}
const EVENT = Math.floor(Date.parse('2026-11-30T22:02:01.770Z') / 1000);

test('datos antiguos (más de 30 min) se muestran como antiguo, con la edad', () => {
  const t = setup();
  try {
    const text = runAt([], EVENT + 3600, t.home);
    assert.equal(text.code, 0);
    assert.match(text.out, /Codex \(rollout de Codex, antigüedad 60 min, antiguo\)/);
    const j = JSON.parse(runAt(['--json'], EVENT + 3600, t.home).out);
    assert.equal(j.agents.codex.stale, true);
    assert.equal(j.agents.codex.ageSeconds, 3600);
    assert.equal(JSON.parse(runAt(['--json'], EVENT + 600, t.home).out).agents.codex.stale, false);
  } finally { t.done(); }
});

test('ventana reiniciada: texto y JSON muestran reiniciada, uso desconocido, y la otra ventana decide', () => {
  const t = setup();
  try {
    const nowSec = 1796093070; // pasa el reinicio de 5 h; la semanal sigue vigente
    const text = runAt([], nowSec, t.home).out;
    assert.match(text, /Ventana de 5 h: reiniciada: uso desconocido/);
    assert.match(text, /Ventana semanal: usado 23 %/);
    assert.match(text, /Restante efectivo: 77 %/);
    const j = JSON.parse(runAt(['--json'], nowSec, t.home).out);
    assert.equal(j.agents.codex.fiveHour.unknown, true);
    assert.equal(j.agents.codex.fiveHour.usedPct, null);
    assert.equal(j.agents.codex.fiveHour.remainingPct, null);
    assert.equal(j.agents.codex.sevenDay.remainingPct, 77);
    assert.equal(j.agents.codex.effectiveRemainingPct, 77);
    assert.equal(j.agents.codex.stale, true);
  } finally { t.done(); }
});

test('ambas ventanas reiniciadas: sin porcentaje efectivo válido', () => {
  const t = setup();
  try {
    const text = runAt([], NOW + 7 * 24 * 3600 * 2, t.home).out;
    assert.match(text, /reiniciada: uso desconocido/);
    assert.match(text, /Restante efectivo: sin dato válido/);
    assert.match(text, /antiguo/);
    const j = JSON.parse(runAt(['--json'], NOW + 7 * 24 * 3600 * 2, t.home).out);
    assert.equal(j.agents.codex.effectiveRemainingPct, null);
  } finally { t.done(); }
});

test('CA-05: ninguna salida recomienda Astra ni esfuerzo restringido', () => {
  const t = setup();
  try {
    for (const argv of [[], ['--json'], claudeArgs, ['--json', ...claudeArgs]]) {
      const r = exec(argv, t.home);
      assert.doesNotMatch(r.out + r.err, /astra|xhigh|ultra/i);
    }
  } finally { t.done(); }
});

test('extremo a extremo con node agent-quota.mjs --json --home', () => {
  const t = setup();
  try {
    const r = spawnSync(process.execPath, [join(ROOT, 'agent-quota.mjs'), '--json', '--home', t.home], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.ok(j.agents.claude && j.agents.codex && j.recommendation);
  } finally { t.done(); }
});

test('RF-04: lo restringido posible indica que exige permiso (texto y JSON)', () => {
  const t = setup();
  try {
    const j = JSON.parse(exec(['--json'], t.home).out);
    assert.equal(j.recommendation.restrictedPossible, true);
    assert.ok(j.recommendation.notes.some((n) => /restringido/i.test(n) && /solo con permiso/.test(n)));
    const h = exec([], t.home).out;
    assert.match(h, /Esfuerzo restringido posible: sí \(solo con permiso/);
    assert.match(h, /Notas:[\s\S]*solo con permiso/);
  } finally { t.done(); }
});
