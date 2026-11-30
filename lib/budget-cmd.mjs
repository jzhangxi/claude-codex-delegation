import { BUDGET_TTL_SEC, loadState, saveState } from './state.mjs';

export function grantBudget({
  statePath, sessionId, codexPct, delegations, background = 1, nowSec, currentCodexUsedPct,
}) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) {
    throw new TypeError('sessionId debe ser una cadena no vacía');
  }
  if (!Number.isFinite(codexPct) || codexPct <= 0) {
    throw new RangeError('codexPct debe ser un número finito positivo');
  }
  if (!Number.isInteger(delegations) || delegations <= 0) {
    throw new RangeError('delegations debe ser un entero positivo');
  }
  if (!Number.isInteger(background) || background <= 0) {
    throw new RangeError('background debe ser un entero positivo');
  }
  if (!Number.isFinite(currentCodexUsedPct) || currentCodexUsedPct < 0 || currentCodexUsedPct > 100) {
    throw new RangeError('currentCodexUsedPct debe ser un número entre 0 y 100');
  }
  if (!Number.isFinite(nowSec)) {
    throw new TypeError('nowSec debe ser un número finito');
  }

  const state = loadState(statePath);
  const budget = {
    sessionId,
    grantedAt: nowSec,
    expiresAt: nowSec + BUDGET_TTL_SEC,
    codexPctLimit: codexPct,
    startCodexUsedPct: currentCodexUsedPct,
    delegationsLimit: delegations,
    delegationsUsed: 0,
    backgroundLimit: background,
  };
  state.budget = budget;
  saveState(statePath, state);
  return budget;
}
