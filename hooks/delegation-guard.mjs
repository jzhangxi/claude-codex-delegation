// Hook PreToolUse de freno de delegación. Nunca concede permisos: solo ask, deny o silencio.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, protectsState } from '../lib/guard-rules.mjs';
import { parseAllCodexCommands, isRestricted, readCodexDefaults } from '../lib/command-parse.mjs';
import { budgetActive, emptyState, loadState, saveState } from '../lib/state.mjs';
import { canonicalHome, inspectHomeFile, pathIdentity } from '../lib/home-path.mjs';
import { readCodexQuota } from '../lib/quota-codex.mjs';

const EMPTY = { stdout: '' };
const SEVERITY = { allow: 0, ask: 1, deny: 2 };
const installDir = path.resolve(import.meta.dirname, '..');
const claudeDir = path.dirname(installDir);
const installedHome = pathIdentity(path.basename(installDir)) === 'claude-codex-delegation'
  && pathIdentity(path.basename(claudeDir)) === '.claude' ? path.dirname(claudeDir) : null;

const decisionOut = (decision, reason, additionalContext) => ({
  stdout: JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason,
      additionalContext,
    },
  }),
});

const contextOut = (text) => ({
  stdout: JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: text },
  }),
});

// Normaliza la ruta para que grafías distintas del mismo directorio den la misma clave.
export function normalizeRepoPath(p, cwd = process.cwd()) {
  let x = String(p);
  const m = /^[/]([a-zA-Z])([/].*)?$/.exec(x.split(String.fromCharCode(92)).join('/'));
  if (process.platform === 'win32' && m) x = `${m[1]}:${m[2] ?? '/'}`;
  x = path.resolve(cwd, x).split(path.sep).join('/');
  if (process.platform === 'win32') x = x.toLowerCase();
  return x;
}

export function findRepoKey(cwd) {
  if (typeof cwd !== 'string' || !cwd) return 'desconocido';
  let dir = normalizeRepoPath(cwd);
  const fallback = dir;
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return fallback;
    dir = normalizeRepoPath(up);
  }
}

function effectiveRepoKey(cwd, parsed) {
  let directory = typeof cwd === 'string' && cwd ? normalizeRepoPath(cwd) : undefined;
  if (parsed.leadingCwd) directory = normalizeRepoPath(parsed.leadingCwd, directory);
  if (parsed.tool === 'companion' && parsed.cwd) directory = normalizeRepoPath(parsed.cwd, directory);
  return findRepoKey(directory);
}

export function handle(inputJson, deps = {}) {
  let commands = [];
  let defaults = null;
  let decision = 'allow';
  const reasons = new Set();
  const warnings = new Set();
  try {
    let input;
    try { input = JSON.parse(inputJson); } catch { return EMPTY; }
    if (!input || typeof input !== 'object') return EMPTY;

    const homeDir = deps.homeDir ?? process.env.CCD_HOME ?? installedHome ?? os.homedir();
    const nowSec = deps.nowSec ?? Math.floor(Date.now() / 1000);
    const toolName = input.tool_name;
    const ti = input.tool_input ?? {};
    const command = typeof ti.command === 'string' ? ti.command : undefined;

    if (protectsState(command, toolName, ti.file_path)) {
      decision = 'ask';
      reasons.add('Claude intenta tocar el presupuesto o el estado de delegación '
        + '(delegation-state.json). Solo la persona usuaria puede conceder o cambiar el presupuesto; '
        + 'confirma solo si lo has pedido tú.');
    }
    if (toolName === 'Bash') commands = parseAllCodexCommands(command);
    if (!commands.length) {
      return decision === 'allow' ? EMPTY : decisionOut(decision, [...reasons].join(' '));
    }

    const quotaFn = deps.readCodexQuota ?? readCodexQuota;
    const defaultsFn = deps.readCodexDefaults ?? readCodexDefaults;
    defaults = defaultsFn({ homeDir });
    let codexQuota = null;
    try { codexQuota = quotaFn({ homeDir, nowSec }); } catch { codexQuota = null; }
    let statePath;
    let state = emptyState();
    try {
      const home = canonicalHome(homeDir);
      const target = path.join(home, '.claude', 'delegation-state.json');
      inspectHomeFile(home, target);
      statePath = { home, target };
      state = loadState(target);
    } catch { /* tratar el estado inaccesible como ausente */ }
    const sessionId = input.session_id;
    const runInBackground = ti.run_in_background === true;
    let nextState = state;
    for (const parsed of commands) {
      const result = evaluate({
        parsed, codexQuota, state: nextState, sessionId, repoKey: effectiveRepoKey(input.cwd, parsed),
        toolUseId: input.tool_use_id, nowSec, defaults, runInBackground,
      });
      nextState = result.nextState;
      if (SEVERITY[result.decision] > SEVERITY[decision]) decision = result.decision;
      if (result.reason) reasons.add(result.reason);
      for (const warning of result.warnings) warnings.add(warning);
    }

    // Nota: dos hooks simultáneos pueden pisarse los contadores (lectura-modificación-escritura
    // sin bloqueo). Riesgo aceptado y documentado; no se añade bloqueo.
    let saveFailed = false;
    if (decision !== 'deny' && JSON.stringify(nextState) !== JSON.stringify(state)) {
      if (!statePath) saveFailed = true;
      else {
        try {
          inspectHomeFile(statePath.home, statePath.target);
          saveState(statePath.target, nextState);
        } catch { saveFailed = true; }
      }
    }
    if (saveFailed) {
      const note = 'No se pudo guardar el estado de delegación; los contadores no se actualizaron.';
      if (budgetActive(state, sessionId, nowSec) && commands.some((parsed) => parsed.long)) {
        decision = 'ask';
        reasons.add('No se pudo guardar el consumo del presupuesto. Pide confirmación a la persona usuaria.');
      } else if (decision === 'ask') {
        reasons.add(note);
      } else {
        warnings.add(note);
      }
    }
    const additionalContext = [...warnings].join(' ');
    if (decision !== 'allow') return decisionOut(decision, [...reasons].join(' '), additionalContext || undefined);
    if (additionalContext) return contextOut(additionalContext);
    return EMPTY;
  } catch {
    // Si ya hay un ask/deny calculado, se conserva.
    if (decision !== 'allow') {
      return decisionOut(decision, [...reasons].join(' '), [...warnings].join(' ') || undefined);
    }
    // Regla 8: fallo del hook.
    try {
      if (commands.some((parsed) => isRestricted(parsed.model, parsed.effort, defaults))) {
        return decisionOut('ask', 'El freno de delegación falló y la configuración de Codex es restringida: '
          + 'se pide confirmación por precaución.');
      }
    } catch { /* ignorar */ }
    return contextOut('El freno de delegación falló al evaluar esta llamada; se permite sin control. '
      + 'Revisa la instalación.');
  }
}

function readStdin() {
  try { return fs.readFileSync(0, 'utf8'); } catch { return ''; }
}

if (process.argv[1] && pathIdentity(fileURLToPath(import.meta.url)) === pathIdentity(path.resolve(process.argv[1]))) {
  let out = EMPTY;
  try { out = handle(readStdin()); } catch { /* nunca fallar */ }
  if (out.stdout) process.stdout.write(out.stdout);
  process.exit(0);
}
