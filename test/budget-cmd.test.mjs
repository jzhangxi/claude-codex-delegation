import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { grantBudget } from '../lib/budget-cmd.mjs';
import { budgetActive, emptyState, loadState, saveState } from '../lib/state.mjs';

function options(t) {
  const parent = path.resolve(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(parent, 'budget-cmd-test-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(dir)), parent);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return {
    statePath: path.join(dir, 'state.json'),
    sessionId: 's1',
    codexPct: 10.5,
    delegations: 5,
    nowSec: 1000,
    currentCodexUsedPct: 23.5,
  };
}

test('concede un presupuesto de cuatro horas y lo guarda con segundo plano por defecto', (t) => {
  const opts = options(t);
  const budget = grantBudget(opts);
  assert.deepEqual(budget, {
    sessionId: 's1',
    grantedAt: 1000,
    expiresAt: opts.nowSec + 14400,
    codexPctLimit: 10.5,
    startCodexUsedPct: 23.5,
    delegationsLimit: 5,
    delegationsUsed: 0,
    backgroundLimit: 1,
  });
  const state = loadState(opts.statePath);
  assert.deepEqual(state, { ...emptyState(), budget });
  assert.equal(budgetActive(state, opts.sessionId, opts.nowSec), true);
  assert.equal(budgetActive(state, 's2', opts.nowSec), false);
  assert.equal(budgetActive(state, opts.sessionId, opts.nowSec + 14399), true);
  assert.equal(budgetActive(state, opts.sessionId, opts.nowSec + 14400), false);
  assert.equal(budgetActive(state, opts.sessionId, opts.nowSec + 14401), false);
});

test('reemplaza el presupuesto y conserva las tareas activas y las rondas', (t) => {
  const opts = options(t);
  const previous = grantBudget({ ...opts, sessionId: 'anterior', currentCodexUsedPct: 0 });
  assert.equal(previous.startCodexUsedPct, 0);
  const activeTasks = [{ id: 'a', repo: 'r', startedAt: 999, background: true }];
  const rounds = { a: 2 };
  saveState(opts.statePath, { budget: { ...previous, delegationsUsed: 3 }, activeTasks, rounds });

  const budget = grantBudget({ ...opts, background: 2, currentCodexUsedPct: 100 });
  assert.equal(budget.sessionId, 's1');
  assert.equal(budget.startCodexUsedPct, 100);
  assert.equal(budget.delegationsUsed, 0);
  assert.equal(budget.backgroundLimit, 2);
  assert.deepEqual(loadState(opts.statePath), { budget, activeTasks, rounds });
});

test('rechaza entradas no válidas sin crear ni reescribir el archivo de estado', (t) => {
  const opts = options(t);
  const invalidInputs = {
    codexPct: ['10', 0, -1, NaN, Infinity],
    delegations: ['5', 0, -1, 1.5, NaN, Infinity],
    background: ['1', null, 0, -1, 1.5, NaN, Infinity],
    currentCodexUsedPct: ['23', -1, 101, NaN, Infinity],
    sessionId: ['', 5, null],
  };
  const absentPath = path.join(path.dirname(opts.statePath), 'ausente.json');
  const original = JSON.stringify({ ...emptyState(), rounds: { a: 2 } }) + '\n';
  fs.writeFileSync(opts.statePath, original);
  for (const [field, values] of Object.entries(invalidInputs)) {
    for (const value of values) {
      const invalid = { ...opts, [field]: value };
      const error = (err) =>
        (err instanceof RangeError || err instanceof TypeError) && err.message.includes(field);
      assert.throws(() => grantBudget({ ...invalid, statePath: absentPath }), error);
      assert.equal(fs.existsSync(absentPath), false);
      assert.throws(() => grantBudget(invalid), error);
      assert.equal(fs.readFileSync(opts.statePath, 'utf8'), original);
    }
  }
});

for (const nowSec of [NaN, undefined, Infinity]) {
  test(`rechaza nowSec=${nowSec} sin modificar ni crear el estado`, (t) => {
    const opts = options(t);
    const absentPath = path.join(path.dirname(opts.statePath), 'ausente.json');
    const original = Buffer.from(JSON.stringify({
      ...emptyState(),
      activeTasks: [{ id: 'a', repo: 'r', startedAt: 999, background: true }],
      rounds: { a: 2 },
    }) + '\n');
    fs.writeFileSync(opts.statePath, original);

    const error = { name: 'TypeError', message: 'nowSec debe ser un número finito' };
    assert.throws(() => grantBudget({ ...opts, nowSec }), error);
    assert.deepEqual(fs.readFileSync(opts.statePath), original);
    assert.throws(() => grantBudget({ ...opts, statePath: absentPath, nowSec }), error);
    assert.equal(fs.existsSync(absentPath), false);
  });
}
