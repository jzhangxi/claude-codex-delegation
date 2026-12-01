import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadState, saveState, budgetActive, emptyState } from '../lib/state.mjs';

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'state-test-'));
}
function cleanup(d) {
  fs.rmSync(d, { recursive: true, force: true });
}
const budget = (o = {}) => ({
  sessionId: 's1', grantedAt: 1000, expiresAt: 1000 + 14400,
  codexPctLimit: 50, startCodexUsedPct: 10, delegationsLimit: 5,
  delegationsUsed: 0, backgroundLimit: 2, ...o,
});

test('archivo ausente -> estado vacío', () => {
  const d = tmp();
  try {
    assert.deepEqual(loadState(path.join(d, 'nope.json')), emptyState());
    assert.deepEqual(emptyState(), { budget: null, activeTasks: [], rounds: {} });
  } finally { cleanup(d); }
});

test('archivo corrupto -> estado vacío sin lanzar', () => {
  const d = tmp();
  try {
    const p = path.join(d, 's.json');
    fs.writeFileSync(p, '{no json');
    assert.deepEqual(loadState(p), emptyState());
    fs.writeFileSync(p, '[1,2]');
    assert.deepEqual(loadState(p), emptyState());
    fs.writeFileSync(p, JSON.stringify({ budget: 'x', activeTasks: {}, rounds: [] }));
    assert.deepEqual(loadState(p), emptyState());
  } finally { cleanup(d); }
});

test('ida y vuelta, descarta campos desconocidos', () => {
  const d = tmp();
  try {
    const p = path.join(d, 'sub', 's.json');
    const s = { budget: budget(), activeTasks: [{ id: 'a', repo: 'r', startedAt: 1, background: true }], rounds: { a: 2 } };
    saveState(p, { ...s, extra: 1 });
    assert.deepEqual(loadState(p), s);
  } finally { cleanup(d); }
});

test('loadState descarta solo las tareas y rondas corruptas', () => {
  const d = tmp();
  try {
    const p = path.join(d, 's.json');
    const task = { id: 'a', repo: 'r', startedAt: 1, background: true };
    const validBudget = budget();
    const raw = JSON.stringify({
      budget: validBudget, activeTasks: [null, task, { ...task, background: 1 }],
      rounds: { r: 2, bad: '3', overflow: 'overflow', ['__proto__']: 4 },
    }).replace('"overflow":"overflow"', '"overflow":1e999');
    fs.writeFileSync(p, raw);
    assert.deepEqual(loadState(p), {
      budget: validBudget, activeTasks: [task], rounds: { r: 2, ['__proto__']: 4 },
    });
  } finally { cleanup(d); }
});

test('loadState descarta un presupuesto corrupto y conserva las demás secciones válidas', () => {
  const d = tmp();
  try {
    const p = path.join(d, 's.json');
    const task = { id: 'a', repo: 'r', startedAt: 1, background: true };
    fs.writeFileSync(p, JSON.stringify({
      budget: budget({ expiresAt: '15400' }), activeTasks: [task], rounds: { r: 2 },
    }));
    assert.deepEqual(loadState(p), { budget: null, activeTasks: [task], rounds: { r: 2 } });
  } finally { cleanup(d); }
});

test('saveState rechaza estados inválidos sin tocar el archivo existente', () => {
  const d = tmp();
  try {
    const p = path.join(d, 's.json');
    const valid = { ...emptyState(), budget: budget(), rounds: { r: 2 } };
    saveState(p, valid);
    const original = fs.readFileSync(p);
    for (const invalid of [
      null, [],
      { ...valid, budget: budget({ codexPctLimit: Infinity }) },
      { ...valid, budget: budget({ startCodexUsedPct: '10' }) },
      { ...valid, budget: budget({ sessionId: 1 }) },
      { ...valid, activeTasks: {} },
      { ...valid, activeTasks: [null] },
      { ...valid, rounds: [] },
      { ...valid, rounds: { r: NaN } },
      { ...valid, rounds: { [Symbol('r')]: 2 } },
    ]) {
      assert.throws(() => saveState(p, invalid), { name: 'TypeError', message: /estado.*inválid/i });
      assert.deepEqual(fs.readFileSync(p), original);
      assert.deepEqual(fs.readdirSync(d), ['s.json']);
    }
  } finally { cleanup(d); }
});

test('saveState no deja temporales', () => {
  const d = tmp();
  try {
    const p = path.join(d, 's.json');
    saveState(p, emptyState());
    saveState(p, emptyState());
    assert.deepEqual(fs.readdirSync(d), ['s.json']);
  } finally { cleanup(d); }
});

test('saveState conserva un temporal preexistente y el destino ante una colisión', () => {
  const d = tmp();
  try {
    const moduleUrl = new URL('../lib/state.mjs', import.meta.url).href;
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', [
      'import assert from "node:assert/strict";',
      'import fs from "node:fs";',
      'import path from "node:path";',
      'import { emptyState, saveState } from ' + JSON.stringify(moduleUrl) + ';',
      'Date.now = () => 123;',
      'const dest = path.resolve("s.json");',
      'const temp = ".s.json." + process.pid + ".123.0.tmp";',
      'fs.writeFileSync(dest, "estado previo");',
      'fs.writeFileSync(temp, "temporal ajeno");',
      'assert.throws(() => saveState(dest, emptyState()), { code: "EEXIST" });',
      'assert.equal(fs.readFileSync(dest, "utf8"), "estado previo");',
      'assert.equal(fs.readFileSync(temp, "utf8"), "temporal ajeno");',
    ].join('\n')], { cwd: d, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
  } finally { cleanup(d); }
});

test('saveState limpia temporal si falla el renombrado', () => {
  const d = tmp();
  try {
    const p = path.join(d, 's.json');
    fs.mkdirSync(p); // renombrar archivo sobre directorio falla
    assert.throws(() => saveState(p, emptyState()));
    assert.deepEqual(fs.readdirSync(d), ['s.json']);
  } finally { cleanup(d); }
});

test('guardados casi simultáneos no corrompen el archivo', async () => {
  const d = tmp();
  try {
    const p = path.join(d, 's.json');
    await Promise.all(Array.from({ length: 20 }, (_, i) =>
      new Promise((res) => setImmediate(() => {
        saveState(p, { budget: null, activeTasks: [], rounds: { ['t' + i]: i } });
        res();
      }))));
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
    assert.equal(Object.keys(parsed.rounds).length, 1);
    assert.deepEqual(fs.readdirSync(d), ['s.json']);
  } finally { cleanup(d); }
});

test('presupuesto activo en su sesión y ventana', () => {
  const s = { ...emptyState(), budget: budget() };
  assert.equal(budgetActive(s, 's1', 1500), true);
});

test('presupuesto inactivo si nowSec no es un número finito', () => {
  const s = { ...emptyState(), budget: budget() };
  for (const nowSec of [NaN, Infinity, -Infinity, '1500', null, undefined]) {
    assert.equal(budgetActive(s, 's1', nowSec), false, String(nowSec));
  }
});

test('sin presupuesto no está activo', () => {
  assert.equal(budgetActive(emptyState(), 's1', 1500), false);
});

test('presupuesto de otra sesión no está activo', () => {
  const s = { ...emptyState(), budget: budget() };
  assert.equal(budgetActive(s, 's2', 1500), false);
});

test('presupuesto expirado no está activo', () => {
  const s = { ...emptyState(), budget: budget({ expiresAt: 2000 }) };
  assert.equal(budgetActive(s, 's1', 1999), true);
  assert.equal(budgetActive(s, 's1', 2000), false);
});

test('presupuesto con más de 4 h no está activo aunque expiresAt diga otra cosa (CA-13)', () => {
  const s = { ...emptyState(), budget: budget({ expiresAt: 1000 + 99999 }) };
  assert.equal(budgetActive(s, 's1', 1000 + 14400), true);
  assert.equal(budgetActive(s, 's1', 1000 + 14401), false);
});
