import fs from 'node:fs';
import path from 'node:path';

// TTL máximo del presupuesto: 4 h (segundos de época).
export const BUDGET_TTL_SEC = 14400;

export function emptyState() {
  return { budget: null, activeTasks: [], rounds: {} };
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v) => typeof v === 'string';

function cleanBudget(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return undefined;
  if (!isStr(b.sessionId)) return undefined;
  const nums = ['grantedAt', 'expiresAt', 'codexPctLimit', 'startCodexUsedPct',
    'delegationsLimit', 'delegationsUsed', 'backgroundLimit'];
  if (!nums.every((k) => isNum(b[k]))) return undefined;
  const out = { sessionId: b.sessionId };
  for (const k of nums) out[k] = b[k];
  return out;
}

function cleanTask(t) {
  if (!t || typeof t !== 'object') return undefined;
  if (!isStr(t.id) || !isStr(t.repo) || !isNum(t.startedAt) || typeof t.background !== 'boolean') return undefined;
  return { id: t.id, repo: t.repo, startedAt: t.startedAt, background: t.background };
}

// Devuelve estado limpio o null si la forma es incorrecta.
function normalize(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  let budget = null;
  if (raw.budget !== null && raw.budget !== undefined) {
    budget = cleanBudget(raw.budget);
    if (!budget) return null;
  }
  if (!Array.isArray(raw.activeTasks)) return null;
  const activeTasks = [];
  for (const t of raw.activeTasks) {
    const c = cleanTask(t);
    if (!c) return null;
    activeTasks.push(c);
  }
  const r = raw.rounds;
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  const rounds = {};
  for (const [k, v] of Object.entries(r)) {
    if (!isNum(v)) return null;
    rounds[k] = v;
  }
  return { budget, activeTasks, rounds };
}

export function loadState(p) {
  try {
    return normalize(JSON.parse(fs.readFileSync(p, 'utf8'))) ?? emptyState();
  } catch {
    return emptyState();
  }
}

let seq = 0;

export function saveState(p, s) {
  const clean = normalize(s) ?? emptyState();
  const dir = path.dirname(p);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(p)}.${process.pid}.${Date.now()}.${seq++}.tmp`);
  try {
    fs.writeFileSync(tmp, JSON.stringify(clean, null, 2));
    fs.renameSync(tmp, p);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignorar */ }
    throw e;
  }
}

export function budgetActive(s, sessionId, nowSec) {
  const b = s?.budget;
  if (!b) return false;
  if (b.sessionId !== sessionId) return false;
  if (nowSec >= b.expiresAt) return false;
  if (nowSec - b.grantedAt > BUDGET_TTL_SEC) return false;
  return true;
}
