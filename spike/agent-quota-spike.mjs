// SPIKE DESECHABLE: comprueba si se puede leer la cuota de Codex rápido y con fiabilidad.
// No es el código final de agent-quota.mjs.
import { readdirSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const t0 = process.hrtime.bigint();
const root = join(homedir(), '.codex', 'sessions');

function walk(dir, out) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.jsonl')) out.push({ p, m: statSync(p).mtimeMs });
  }
}

function tail(p, bytes) {
  const size = statSync(p).size;
  const len = Math.min(size, bytes);
  const buf = Buffer.alloc(len);
  const fd = openSync(p, 'r');
  readSync(fd, buf, 0, len, size - len);
  closeSync(fd);
  return buf.toString('utf8');
}

const files = [];
walk(root, files);
files.sort((a, b) => b.m - a.m);

let found = null;
let filesTried = 0;
for (const f of files) {
  filesTried++;
  const lines = tail(f.p, 512 * 1024).split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!l.includes('"rate_limits"')) continue;
    let o;
    try { o = JSON.parse(l); } catch { continue; }
    const rl = o.payload && o.payload.rate_limits;
    if (rl && rl.primary && rl.secondary) { found = { file: f.p, ts: o.timestamp, rl }; break; }
  }
  if (found) break;
}

const ms = Number(process.hrtime.bigint() - t0) / 1e6;
if (!found) { console.log(JSON.stringify({ ok: false, files: files.length, filesTried, ms })); process.exit(1); }

const now = Date.now() / 1000;
const win = (w) => {
  const expired = w.resets_at <= now;
  return {
    usedPct: expired ? 0 : w.used_percent,
    windowMin: w.window_minutes,
    resetsAt: w.resets_at,
    resetsInMin: Math.round((w.resets_at - now) / 60),
    expired,
  };
};
console.log(JSON.stringify({
  ok: true, files: files.length, filesTried, ms: Math.round(ms),
  eventTs: found.ts,
  ageMin: found.ts ? Math.round((Date.now() - Date.parse(found.ts)) / 60000) : null,
  plan: found.rl.plan_type,
  fiveHour: win(found.rl.primary),
  sevenDay: win(found.rl.secondary),
}, null, 2));
