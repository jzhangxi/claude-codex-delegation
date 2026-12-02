import fs from 'node:fs';
import path from 'node:path';

export function emptyState() {
  return { activeTasks: [], rounds: {} };
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v) => typeof v === 'string';
const isRecord = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function cleanTask(t) {
  if (!isRecord(t)) return undefined;
  if (!isStr(t.id) || !isStr(t.repo) || !isNum(t.startedAt) || typeof t.background !== 'boolean') return undefined;
  return { id: t.id, repo: t.repo, startedAt: t.startedAt, background: t.background };
}

// Al cargar se descartan las partes inválidas. Al guardar se rechaza el estado.
// El campo legacy `budget` (política anterior) se acepta pero se ignora y no se vuelve a escribir.
function normalize(raw, strict) {
  if (!isRecord(raw)) return null;
  const tasks = Array.isArray(raw.activeTasks) ? raw.activeTasks : null;
  const roundCounts = isRecord(raw.rounds) ? raw.rounds : null;
  if (strict && (!tasks || !roundCounts)) return null;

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
  return { activeTasks, rounds: Object.fromEntries(rounds) };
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
