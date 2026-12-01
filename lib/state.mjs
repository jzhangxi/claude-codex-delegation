import fs from 'node:fs';
import path from 'node:path';

// TTL máximo del presupuesto: 4 h (segundos de época).
export const BUDGET_TTL_SEC = 14400;

export function emptyState() {
  return { budget: null, activeTasks: [], rounds: {} };
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v) => typeof v === 'string';
const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function cleanBudget(b) {
  if (!isRecord(b)) return undefined;
  if (!isStr(b.sessionId)) return undefined;
  const nums = ['grantedAt', 'expiresAt', 'codexPctLimit', 'startCodexUsedPct',
    'delegationsLimit', 'delegationsUsed', 'backgroundLimit'];
  if (!nums.every((k) => isNum(b[k]))) return undefined;
  const out = { sessionId: b.sessionId };
  for (const k of nums) out[k] = b[k];
  return out;
}

function cleanTask(t) {
  if (!isRecord(t)) return undefined;
  if (!isStr(t.id) || !isStr(t.repo) || !isNum(t.startedAt) || typeof t.background !== 'boolean') return undefined;
  return { id: t.id, repo: t.repo, startedAt: t.startedAt, background: t.background };
}

// Al cargar se descartan las partes inválidas. Al guardar se rechaza el estado.
function normalize(raw, strict) {
  if (!isRecord(raw)) return null;
  const budget = raw.budget == null ? null : cleanBudget(raw.budget);
  const tasks = Array.isArray(raw.activeTasks) ? raw.activeTasks : null;
  const roundCounts = isRecord(raw.rounds) ? raw.rounds : null;
  if (strict && (budget === undefined || !tasks || !roundCounts)) return null;

  const activeTasks = [];
  for (const task of tasks ?? []) {
    const clean = cleanTask(task);
    if (clean) activeTasks.push(clean);
    else if (strict) return null;
  }

  const rounds = [];
  for (const key of roundCounts ? Reflect.ownKeys(roundCounts) : []) {
    const count = roundCounts[key];
    if (isStr(key) && isNum(count)) rounds.push([key, count]);
    else if (strict) return null;
  }
  return { budget: budget ?? null, activeTasks, rounds: Object.fromEntries(rounds) };
}

export function loadState(p) {
  try {
    return normalize(JSON.parse(fs.readFileSync(p, 'utf8')), false) ?? emptyState();
  } catch {
    return emptyState();
  }
}

let seq = 0;

export function saveState(p, s) {
  const clean = normalize(s, true);
  if (!clean) throw new TypeError('Estado de delegación inválido.');
  const dir = path.dirname(p);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(p)}.${process.pid}.${Date.now()}.${seq++}.tmp`);
  const fd = fs.openSync(tmp, 'wx');
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(clean, null, 2));
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, p);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignorar */ }
    throw e;
  }
}

export function budgetActive(s, sessionId, nowSec) {
  if (!isNum(nowSec)) return false;
  const b = s?.budget;
  if (!b) return false;
  if (b.sessionId !== sessionId) return false;
  if (nowSec >= b.expiresAt) return false;
  if (nowSec - b.grantedAt > BUDGET_TTL_SEC) return false;
  return true;
}
