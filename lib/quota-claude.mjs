// Cuota de Claude aportada por el agente: Claude llama a get_usage y pasa los valores.
// Sin E/S. resetsAt en segundos Unix.
import { buildAgentQuota } from './quota-core.mjs';

const WINDOWS = {
  fiveHour: { label: 'de 5 h', windowMin: 300 },
  sevenDay: { label: 'semanal', windowMin: 10080 },
};

const validPct = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
const validReset = (v) => typeof v === 'number' && Number.isFinite(v);

function toWindow(r, pctKey, resetKey, windowMin) {
  if (!r || !validPct(r[pctKey]) || !validReset(r[resetKey])) return null;
  return { usedPct: r[pctKey], windowMin, resetsAt: r[resetKey] };
}

export function claudeQuotaFromReport(r, nowSec) {
  return buildAgentQuota({
    source: 'reported',
    eventEpochSec: nowSec,
    fiveHour: toWindow(r, 'fiveHourPct', 'fiveHourResetsAt', WINDOWS.fiveHour.windowMin),
    sevenDay: toWindow(r, 'sevenDayPct', 'sevenDayResetsAt', WINDOWS.sevenDay.windowMin),
  }, nowSec);
}

export function describeIgnoredWindows(r) {
  const notes = [];
  if (!toWindow(r, 'fiveHourPct', 'fiveHourResetsAt', WINDOWS.fiveHour.windowMin)) {
    notes.push(`Ventana ${WINDOWS.fiveHour.label} de Claude ignorada: falta el porcentaje (0-100) o la hora de reinicio.`);
  }
  if (!toWindow(r, 'sevenDayPct', 'sevenDayResetsAt', WINDOWS.sevenDay.windowMin)) {
    notes.push(`Ventana ${WINDOWS.sevenDay.label} de Claude ignorada: falta el porcentaje (0-100) o la hora de reinicio.`);
  }
  return notes;
}
