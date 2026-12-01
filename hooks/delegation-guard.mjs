// Hook PreToolUse de freno de delegación. Nunca concede permisos: solo ask, deny o silencio.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, protectsState } from '../lib/guard-rules.mjs';
import { parseCodexCommand, isRestricted, readCodexDefaults } from '../lib/command-parse.mjs';
import { emptyState, loadState, saveState } from '../lib/state.mjs';
import { canonicalHome, inspectHomeFile, pathIdentity } from '../lib/home-path.mjs';
import { readCodexQuota } from '../lib/quota-codex.mjs';

const EMPTY = { stdout: '' };
const installDir = path.resolve(import.meta.dirname, '..');
const claudeDir = path.dirname(installDir);
const installedHome = pathIdentity(path.basename(installDir)) === 'claude-codex-delegation'
  && pathIdentity(path.basename(claudeDir)) === '.claude' ? path.dirname(claudeDir) : null;

const decisionOut = (decision, reason) => ({
  stdout: JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason,
    },
  }),
});

const contextOut = (text) => ({
  stdout: JSON.stringify({
    hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: text },
  }),
});

// Normaliza la ruta para que grafías distintas del mismo directorio den la misma clave.
export function normalizeRepoPath(p) {
  let x = String(p);
  const m = /^[/]([a-zA-Z])([/].*)?$/.exec(x.split(String.fromCharCode(92)).join('/'));
  if (process.platform === 'win32' && m) x = `${m[1]}:${m[2] ?? '/'}`;
  x = path.resolve(x).split(path.sep).join('/');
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

export function handle(inputJson, deps = {}) {
  let parsed = null;
  let defaults = null;
  let res = null;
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
      return decisionOut('ask', 'Claude intenta tocar el presupuesto o el estado de delegación '
        + '(delegation-state.json). Solo la persona usuaria puede conceder o cambiar el presupuesto; '
        + 'confirma solo si lo has pedido tú.');
    }
    if (toolName !== 'Bash') return EMPTY;

    parsed = parseCodexCommand(command);
    if (!parsed) return EMPTY;

    const quotaFn = deps.readCodexQuota ?? readCodexQuota;
    const defaultsFn = deps.readCodexDefaults ?? readCodexDefaults;
    const repoKey = findRepoKey(input.cwd);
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
    res = evaluate({
      parsed, codexQuota, state, sessionId: input.session_id, repoKey,
      toolUseId: input.tool_use_id, nowSec, defaults,
    });

    // Nota: dos hooks simultáneos pueden pisarse los contadores (lectura-modificación-escritura
    // sin bloqueo). Riesgo aceptado y documentado; no se añade bloqueo.
    let saveFailed = false;
    if (res.decision !== 'deny' && JSON.stringify(res.nextState) !== JSON.stringify(state)) {
      if (!statePath) saveFailed = true;
      else {
        try {
          inspectHomeFile(statePath.home, statePath.target);
          saveState(statePath.target, res.nextState);
        } catch { saveFailed = true; }
      }
    }
    const note = ' (No se pudo guardar el estado de delegación; los contadores no se actualizaron.)';
    if (res.decision === 'deny' || res.decision === 'ask') {
      return decisionOut(res.decision, saveFailed ? res.reason + note : res.reason);
    }
    const warnings = [...(res.warnings || [])];
    if (saveFailed) warnings.push(note.trim());
    if (warnings.length) return contextOut(warnings.join(' '));
    return EMPTY;
  } catch {
    // Si ya hay un ask/deny calculado, se conserva.
    if (res && (res.decision === 'ask' || res.decision === 'deny')) {
      return decisionOut(res.decision, res.reason);
    }
    // Regla 8: fallo del hook.
    try {
      if (parsed && isRestricted(parsed.model, parsed.effort, defaults ?? { model: null, effort: null })) {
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
