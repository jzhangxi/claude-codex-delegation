#!/usr/bin/env node
// Vigilante de un job de Codex en segundo plano. El companion no comprueba si su worker sigue
// vivo: un job huérfano queda en "running" para siempre.
// Salida: 0 estado final, 1 job no encontrado, 2 proceso muerto, 3 log parado.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const POLL_MS = 10_000;
const IDLE_MS = 5 * 60_000;
const ACTIVE = new Set(['queued', 'running']);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findJobFile(id) {
  const data = process.env.CLAUDE_PLUGIN_DATA;
  const roots = [
    data && join(data, 'state'),
    join(homedir(), '.claude', 'plugins', 'data', 'codex-openai-codex', 'state'),
    join(tmpdir(), 'codex-companion'),
  ].filter(Boolean);
  for (const root of roots) {
    let repos = [];
    try { repos = readdirSync(root); } catch { continue; }
    for (const repo of repos) {
      const file = join(root, repo, 'jobs', `${id}.json`);
      try { statSync(file); return file; } catch { /* seguir */ }
    }
  }
  return null;
}

// Devuelve null si el archivo se está escribiendo en este momento.
function readJob(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

function lastLine(logFile) {
  try {
    return { text: readFileSync(logFile, 'utf8').trimEnd().split('\n').at(-1), mtime: statSync(logFile).mtimeMs };
  } catch { return null; }
}

async function watch(id) {
  const file = /^[\w-]+$/.test(id ?? '') ? findJobFile(id) : null;
  if (!file) {
    console.log(`No se encuentra el job: ${id ?? '(falta el id)'}`);
    return 1;
  }
  const startedAt = Date.now();
  let shown = '';
  for (;;) {
    let job = readJob(file);
    if (!job) { await sleep(500); job = readJob(file); }
    if (!job) { console.log('No se puede leer el estado del job.'); return 1; }
    const log = lastLine(job.logFile);
    if (log && log.text !== shown) { shown = log.text; console.log(shown); }
    if (!ACTIVE.has(job.status)) { console.log(`estado final: ${job.status}`); return 0; }
    if (Number.isInteger(job.pid) && !alive(job.pid)) {
      await sleep(1000); // pudo terminar entre la lectura y la comprobación
      if (ACTIVE.has(readJob(file)?.status ?? job.status)) {
        console.log(`STALLED: el proceso ${job.pid} ya no existe y el job sigue en ${job.status}.`);
        return 2;
      }
      continue;
    }
    if (Date.now() - (log?.mtime ?? startedAt) > IDLE_MS) {
      console.log(`STALLED: sin actividad en el log durante más de 5 min (proceso ${job.pid ?? 'desconocido'}).`);
      return 3;
    }
    await sleep(POLL_MS);
  }
}

process.exitCode = await watch(process.argv[2]);
