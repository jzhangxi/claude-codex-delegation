// Hook PreToolUse de freno de delegación. Nunca concede permisos: solo ask, deny o silencio.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate, protectsState } from '../lib/guard-rules.mjs';
import { parseCodexCommand, isRestricted, readCodexDefaults } from '../lib/command-parse.mjs';
import { loadState, saveState } from '../lib/state.mjs';
import { readCodexQuota } from '../lib/quota-codex.mjs';

const EMPTY = { stdout: '' };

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

export function findRepoKey(cwd) {
  if (typeof cwd !== 'string' || !cwd) return 'desconocido';
  let dir = cwd;
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return cwd;
    dir = up;
  }
}

export function handle(inputJson, deps = {}) {
  let parsed = null;
  let defaults = null;
  try {
    let input;
    try { input = JSON.parse(inputJson); } catch { return EMPTY; }
    if (!input || typeof input !== 'object') return EMPTY;

    const homeDir = deps.homeDir ?? process.env.CCD_HOME ?? os.homedir();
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
    const statePath = path.join(homeDir, '.claude', 'delegation-state.json');
    const repoKey = findRepoKey(input.cwd);
    defaults = defaultsFn({ homeDir });
    const codexQuota = quotaFn({ homeDir, nowSec });
    const state = loadState(statePath);
    const res = evaluate({
      parsed, codexQuota, state, sessionId: input.session_id, repoKey,
      toolUseId: input.tool_use_id, nowSec, defaults,
    });

    if (res.decision !== 'deny' && JSON.stringify(res.nextState) !== JSON.stringify(state)) {
      saveState(statePath, res.nextState);
    }
    if (res.decision === 'deny' || res.decision === 'ask') {
      return decisionOut(res.decision, res.reason);
    }
    if (res.warnings && res.warnings.length) return contextOut(res.warnings.join(' '));
    return EMPTY;
  } catch {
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

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  let out = EMPTY;
  try { out = handle(readStdin()); } catch { /* nunca fallar */ }
  if (out.stdout) process.stdout.write(out.stdout);
  process.exit(0);
}
