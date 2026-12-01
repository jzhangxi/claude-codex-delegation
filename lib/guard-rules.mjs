// Reglas puras del hook de freno (SPEC-DELEG-001 8.4, 8.5, 8.7). Sin E/S ni reloj.
import { isRestricted } from './command-parse.mjs';
import { budgetActive } from './state.mjs';

const MODEL_SUBS = new Set(['task', 'review', 'adversarial-review', 'exec', 'resume']);
const REVIEW_SUBS = new Set(['review', 'adversarial-review']);
const TASK_TTL_SEC = 7200;
const LOW_PCT = 15;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clone = (s) => JSON.parse(JSON.stringify(s));

function out(decision, reason, warnings, nextState) {
  return { decision, reason, warnings, nextState };
}

function restrictedReason(parsed, quota, defaults, roundCap) {
  const model = parsed.model ?? defaults?.model ?? 'por defecto';
  const effort = parsed.effort ?? defaults?.effort ?? 'por defecto';
  const eff = isNum(quota?.effectiveRemainingPct) ? `${quota.effectiveRemainingPct} %` : 'sin dato';
  return `Configuración restringida detectada (modelo ${model}, esfuerzo ${effort}). `
    + 'Antes de usarla, Claude debe pedir permiso a la persona usuaria y justificar: '
    + '1) la tarea; 2) por qué el nivel por defecto no basta; 3) la configuración propuesta; '
    + `4) la cuota efectiva de Codex (${eff}); `
    + `5) el máximo de rondas (tope actual ${roundCap}) y quién usa la configuración; `
    + '6) el coste esperado (coste no medido). El permiso vale solo para esta tarea.';
}

export function evaluate(input) {
  const { parsed, codexQuota, state, sessionId, repoKey, toolUseId, nowSec, defaults } = input;
  const roundCap = isNum(input.roundCap) ? input.roundCap : 3;
  const next = clone(state);
  next.activeTasks ??= [];
  next.rounds ??= {};
  if (!parsed) return out('allow', '', [], next);

  next.activeTasks = next.activeTasks.filter((t) => nowSec - t.startedAt < TASK_TTL_SEC);
  const sub = parsed.subcommand;
  if (parsed.tool === 'companion' && sub === 'setup' && parsed.enableReviewGate) {
    return out('ask', 'Activar la revisión automática lanzaría Codex automáticamente al final de cada turno. '
      + 'Pide confirmación a la persona usuaria.', [], next);
  }
  if (!MODEL_SUBS.has(sub)) {
    // result y cancel no confirman el fin de una tarea en PreToolUse. Solo caduca por TTL.
    return out('allow', '', [], next);
  }

  const warnings = [];
  const long = parsed.long === true;
  const background = parsed.background || input.runInBackground === true;
  const active = budgetActive(state, sessionId, nowSec);
  const budget = state.budget;
  const repoBg = next.activeTasks.filter((t) => t.repo === repoKey && t.background);
  const count = state.rounds?.[repoKey] ?? 0;
  const isRound = REVIEW_SUBS.has(sub)
    || ((sub === 'task' || sub === 'resume') && parsed.resume === true)
    || (parsed.tool === 'codex-cli' && sub === 'resume');
  const atRoundCap = isRound && count >= roundCap;

  // Avisos (regla 7 y medición del presupuesto).
  if (!codexQuota || codexQuota.available === false || codexQuota.stale === true) {
    warnings.push('Dato de cuota de Codex ausente o caducado: la decisión se toma sin cuota fiable.');
  }
  if (long && codexQuota && codexQuota.stale !== true && !isNum(codexQuota.effectiveRemainingPct)) {
    warnings.push('No se dispone de un porcentaje efectivo válido de cuota de Codex.');
  }
  if (long && active && !isNum(codexQuota?.sevenDay?.usedPct)) {
    warnings.push('No se puede medir la cuota semanal de Codex consumida desde la concesión del presupuesto.');
  }

  let decision = 'allow';
  let reason = '';
  const pick = (d, r) => { if (decision === 'allow' && !reason) { decision = d; reason = r; } };

  if (isRestricted(parsed.model, parsed.effort, defaults)) {
    const roundNote = atRoundCap ? ` Además, el tope de rondas está superado (${count} de ${roundCap}).` : '';
    pick('ask', restrictedReason(parsed, codexQuota, defaults, roundCap) + roundNote);
  }
  if (atRoundCap) {
    pick('deny', `Tope de rondas alcanzado en este repositorio (${count} de ${roundCap}). `
      + 'No se lanza otra ronda: la persona usuaria debe decidir cómo continuar.');
  }
  if (long && !active) {
    pick('ask', 'Delegación larga sin presupuesto vigente. Pide confirmación a la persona usuaria: '
      + 'solo ella puede conceder un presupuesto (comando budget del instalador); Claude no puede concederlo.');
  }
  if (long && active) {
    const invalid = !isNum(budget.startCodexUsedPct) || !isNum(budget.codexPctLimit);
    const used = budget.delegationsUsed >= budget.delegationsLimit;
    const weeklyUsed = codexQuota?.sevenDay?.usedPct;
    const weeklyDelta = !invalid && isNum(weeklyUsed) ? weeklyUsed - budget.startCodexUsedPct : null;
    const weekly = weeklyDelta !== null && weeklyDelta >= budget.codexPctLimit;
    const bg = background && repoBg.length >= budget.backgroundLimit;
    if (invalid) {
      pick('ask', 'Presupuesto de delegación agotado (presupuesto inválido). Pide confirmación a la persona usuaria.');
    } else if (used || weekly || bg) {
      const why = used ? `delegaciones usadas ${budget.delegationsUsed} de ${budget.delegationsLimit}`
        : weekly ? `cuota semanal de Codex consumida desde la concesión >= ${budget.codexPctLimit} puntos`
          : `tareas en segundo plano activas >= ${budget.backgroundLimit}`;
      pick('ask', `Presupuesto de delegación agotado (${why}). Pide confirmación a la persona usuaria.`);
    }
    if (weeklyDelta !== null && weeklyDelta < 0) {
      const reset = 'No se puede medir el consumo de cuota del presupuesto: la ventana semanal de Codex se ha reiniciado.';
      if (decision === 'ask') reason += ` ${reset}`;
      else pick('ask', `${reset} Pide confirmación a la persona usuaria.`);
    }
  }
  if (long && repoBg.length > 0) {
    pick('ask', 'Hay otra tarea de Codex en segundo plano activa en este repositorio. '
      + 'La persona usuaria decide si se paraleliza.');
  }
  if (long && isNum(codexQuota?.effectiveRemainingPct) && codexQuota.effectiveRemainingPct < LOW_PCT) {
    pick('ask', `Cuota efectiva de Codex baja (${codexQuota.effectiveRemainingPct} %, menos del ${LOW_PCT} %). `
      + 'Pide confirmación a la persona usuaria antes de delegar.');
  }

  if (decision === 'deny') return out(decision, reason, warnings, next);

  if (isRound) next.rounds[repoKey] = count + 1;
  else if (long) next.rounds[repoKey] = 0;
  if (long && active) next.budget.delegationsUsed += 1;
  if (background) {
    next.activeTasks.push({ id: toolUseId, repo: repoKey, startedAt: nowSec, background: true });
  }
  return out(decision, reason, warnings, next);
}

// Coincidencia de texto de mejor esfuerzo. Los comandos ofuscados pueden eludirla.
// Solo la persona usuaria puede conceder un presupuesto. El hook pide confirmación ante cualquier intento visible.
export function protectsState(command, toolName, filePath) {
  if (typeof toolName !== 'string') return false;
  if (['Write', 'Edit', 'NotebookEdit'].includes(toolName)) {
    if (typeof filePath !== 'string') return false;
    return filePath.replace(/\\/g, '/').toLowerCase().endsWith('delegation-state.json');
  }
  if (toolName === 'Bash' && typeof command === 'string') {
    const c = command.toLowerCase();
    if (c.includes('delegation-state.json')) return true;
    return (c.includes('install.mjs') || c.includes('claude-codex-delegation'))
      && /(^|[^a-z0-9_-])budget([^a-z0-9_-]|$)/.test(c);
  }
  return false;
}
