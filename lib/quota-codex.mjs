// Lector de cuota de Codex: último evento token_count de los rollouts de ~/.codex/sessions.
// Solo lectura; lee la cola (512 KB) de cada archivo, del más reciente al más antiguo.
import { readdirSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { buildAgentQuota } from './quota-core.mjs';

const TAIL_BYTES = 512 * 1024;
// Un evento de más de 30 min es dato antiguo; una ventana reiniciada es uso desconocido.
const STALE_AFTER_SEC = 1800;

function listRollouts(dir, out) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = join(dir, e.name);
    try {
      if (e.isDirectory()) listRollouts(p, out);
      else if (e.name.endsWith('.jsonl')) out.push({ p, m: statSync(p).mtimeMs });
    } catch { /* archivo desaparecido: ignorar */ }
  }
}

function readTail(p) {
  const fd = openSync(p, 'r');
  try {
    const size = statSync(p).size;
    const len = Math.min(size, TAIL_BYTES);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    return buf.toString('utf8');
  } finally { closeSync(fd); }
}

const toWindow = (w) => ({ usedPct: w.used_percent, windowMin: w.window_minutes, resetsAt: w.resets_at });
const validWindow = (w) => w && typeof w.used_percent === 'number'
  && typeof w.window_minutes === 'number' && typeof w.resets_at === 'number';

function findLastEvent(file) {
  let text;
  try { text = readTail(file); } catch { return null; }
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"rate_limits"')) continue;
    let o;
    try { o = JSON.parse(lines[i]); } catch { continue; }
    const rl = o && o.payload && o.payload.rate_limits;
    if (rl && validWindow(rl.primary) && validWindow(rl.secondary)) {
      const ms = Date.parse(o.timestamp);
      return {
        eventEpochSec: Number.isNaN(ms) ? null : Math.floor(ms / 1000),
        primary: rl.primary, secondary: rl.secondary,
      };
    }
  }
  return null;
}

export function readCodexQuota({ homeDir = homedir(), nowSec = Date.now() / 1000 } = {}) {
  const files = [];
  listRollouts(join(homeDir, '.codex', 'sessions'), files);
  files.sort((a, b) => b.m - a.m);
  for (const f of files) {
    const ev = findLastEvent(f.p);
    if (!ev) continue;
    return buildAgentQuota({
      source: 'rollout',
      eventEpochSec: ev.eventEpochSec,
      fiveHour: toWindow(ev.primary),
      sevenDay: toWindow(ev.secondary),
      resetUnknown: true,
      staleAfterSec: STALE_AFTER_SEC,
    }, nowSec);
  }
  return buildAgentQuota({ source: 'rollout', eventEpochSec: null, fiveHour: null, sevenDay: null }, nowSec);
}
