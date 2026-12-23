import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../watch-job.mjs', import.meta.url));
const deadPid = spawnSync(process.execPath, ['-e', '']).pid;

function run(job, { idleSec = 0, id = 'task-abc' } = {}) {
  const data = mkdtempSync(join(tmpdir(), 'watch-'));
  try {
    const jobs = join(data, 'state', 'repo-123', 'jobs');
    mkdirSync(jobs, { recursive: true });
    const log = join(jobs, 'task-abc.log');
    writeFileSync(log, 'uno\n[t] Running command: ng test\n');
    const when = Date.now() / 1000 - idleSec;
    utimesSync(log, when, when);
    if (job) writeFileSync(join(jobs, 'task-abc.json'), JSON.stringify({ ...job, logFile: log }));
    return spawnSync(process.execPath, [script, id], {
      encoding: 'utf8', timeout: 20000, env: { ...process.env, CLAUDE_PLUGIN_DATA: data },
    });
  } finally { rmSync(data, { recursive: true, force: true }); }
}

test('job terminado: imprime el estado final y sale 0', () => {
  const r = run({ status: 'completed', pid: null });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /estado final: completed/);
});

test('running con el proceso muerto: STALLED y sale 2', () => {
  const r = run({ status: 'running', pid: deadPid });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stdout, /ng test/);
  assert.match(r.stdout, /STALLED: el proceso \d+ ya no existe/);
});

test('proceso vivo pero log parado más de 5 min: STALLED y sale 3', () => {
  const r = run({ status: 'running', pid: process.pid }, { idleSec: 301 });
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stdout, /STALLED: sin actividad/);
});

test('job inexistente o id con rutas: sale 1', () => {
  assert.equal(run(null).status, 1);
  assert.equal(run({ status: 'completed' }, { id: '../x' }).status, 1);
});
