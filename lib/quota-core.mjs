// Núcleo puro de cuota: normalización de ventanas y recomendación de ruta.
// Sin E/S. Umbrales: 30 % y 15 % (ruta), 50 % (esfuerzo restringido posible).

const STALE_FRACTION = 0.1;
const LOW = 30;
const EXCLUDE = 15;
const RESTRICTED = 50;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function normalizeWindow(raw, nowSec, ageSeconds = 0) {
  const windowSec = raw.windowMin * 60;
  const expired = raw.resetsAt <= nowSec;
  const ageStale = ageSeconds > windowSec * STALE_FRACTION;
  if (expired) {
    return {
      usedPct: 0, remainingPct: 100, windowMin: raw.windowMin, resetsAt: raw.resetsAt,
      resetsInMin: 0, expired: true, stale: true, pace: 0,
    };
  }
  const leftSec = raw.resetsAt - nowSec;
  const elapsedPct = clamp(((windowSec - leftSec) / windowSec) * 100, 0, 100);
  return {
    usedPct: raw.usedPct,
    remainingPct: 100 - raw.usedPct,
    windowMin: raw.windowMin,
    resetsAt: raw.resetsAt,
    resetsInMin: leftSec / 60,
    expired: false,
    stale: ageStale,
    pace: raw.usedPct - elapsedPct,
  };
}

export function buildAgentQuota(input, nowSec) {
  const ageSeconds = typeof input.eventEpochSec === 'number'
    ? Math.max(0, nowSec - input.eventEpochSec) : null;
  const age = ageSeconds ?? 0;
  const fiveHour = input.fiveHour ? normalizeWindow(input.fiveHour, nowSec, age) : null;
  const sevenDay = input.sevenDay ? normalizeWindow(input.sevenDay, nowSec, age) : null;
  const windows = [fiveHour, sevenDay].filter(Boolean);
  return {
    available: windows.length > 0,
    source: input.source,
    ageSeconds,
    fiveHour,
    sevenDay,
    effectiveRemainingPct: windows.length ? Math.min(...windows.map((w) => w.remainingPct)) : null,
    stale: windows.some((w) => w.stale),
  };
}

const NAMES = { claude: 'Claude', codex: 'Codex' };

export function recommend({ claude, codex }) {
  const notes = [];
  const agents = { claude, codex };
  const eff = {};
  for (const [name, a] of Object.entries(agents)) {
    if (!a || !a.available || a.effectiveRemainingPct == null) {
      eff[name] = null;
      notes.push(`Sin datos de cuota de ${NAMES[name]}: no se puede evaluar.`);
      continue;
    }
    eff[name] = a.effectiveRemainingPct;
    if (a.stale) notes.push(`Los datos de cuota de ${NAMES[name]} están caducados: la cifra puede ser inexacta.`);
    if (eff[name] < EXCLUDE) notes.push(`${NAMES[name]} por debajo del ${EXCLUDE} %: excluido de tareas largas nuevas.`);
  }

  const eligible = Object.keys(eff).filter((n) => eff[n] !== null && eff[n] >= EXCLUDE);
  let route;
  if (eligible.length === 0) route = 'none';
  else if (eligible.length === 1) route = eligible[0];
  else if (eff.claude > LOW && eff.codex > LOW) route = 'table';
  else if (eff.claude > LOW) route = 'claude';
  else if (eff.codex > LOW) route = 'codex';
  else route = eff.claude >= eff.codex ? 'claude' : 'codex'; // ambos en 15-30: el de más cuota

  let modelTier;
  if (route === 'none') modelTier = 'reduced';
  else if (route === 'table') modelTier = 'default';
  else modelTier = eff[route] <= LOW ? 'reduced' : 'default';

  const restrictedPossible = eff.codex !== null && eff.codex > RESTRICTED;
  return { route, modelTier, restrictedPossible, notes };
}
