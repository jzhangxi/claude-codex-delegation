#!/usr/bin/env node
// CLI de cuota de agentes: solo lectura. Un dato es antiguo si el evento tiene más de 30 min o alguna
// ventana se reinició; una ventana reiniciada es "uso desconocido" y no aporta su porcentaje viejo. Claude pasa los valores de get_usage por opciones.
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { recommend } from './lib/quota-core.mjs';
import { readCodexQuota } from './lib/quota-codex.mjs';
import { claudeQuotaFromReport, describeIgnoredWindows } from './lib/quota-claude.mjs';

const HELP = `Uso: node agent-quota.mjs [opciones]

Muestra la cuota restante de Claude y Codex y la ruta recomendada. Solo lectura.

Opciones:
  --json                      Salida JSON (esquema de la sección 9.1 de la especificación).
  --claude-5h <pct>           Porcentaje usado (0-100) de la ventana de 5 h de Claude.
  --claude-5h-resets <seg>    Reinicio de esa ventana, en segundos Unix (epoch).
  --claude-7d <pct>           Porcentaje usado (0-100) de la ventana semanal de Claude.
  --claude-7d-resets <seg>    Reinicio de esa ventana, en segundos Unix (epoch).
  --home <dir>                Directorio personal donde buscar ~/.codex (por defecto, el real).
  --help                      Muestra esta ayuda.

Los valores de Claude no se pueden leer desde aquí: los obtiene Claude con la
herramienta de escritorio get_usage y los pasa en las opciones --claude-*
(convirtiendo la hora ISO de reinicio a segundos Unix). Sin ninguna opción
--claude-*, Claude aparece como "sin dato".
`;

const VALUE_OPTS = {
  '--claude-5h': 'fiveHourPct',
  '--claude-5h-resets': 'fiveHourResetsAt',
  '--claude-7d': 'sevenDayPct',
  '--claude-7d-resets': 'sevenDayResetsAt',
  '--home': 'home',
};

function parseArgs(argv) {
  const o = { json: false, help: false, report: {}, home: undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') { o.json = true; continue; }
    if (a === '--help' || a === '-h') { o.help = true; continue; }
    const key = VALUE_OPTS[a];
    if (!key) throw new Error(`Opción desconocida: ${a}. Usa --help.`);
    const v = argv[++i];
    if (v === undefined) throw new Error(`Falta el valor de ${a}.`);
    if (key === 'home') { o.home = v; continue; }
    const n = v.trim() === '' ? NaN : Number(v);
    if (!Number.isFinite(n)) throw new Error(`Valor no numérico para ${a}: "${v}".`);
    if (key.endsWith('Pct') && (n < 0 || n > 100)) throw new Error(`El valor de ${a} debe estar entre 0 y 100: "${v}".`);
    o.report[key] = n;
  }
  return o;
}

const round = (v, d = 1) => (typeof v === 'number' ? Math.round(v * 10 ** d) / 10 ** d : v);

function jsonWindow(w) {
  if (!w) return null;
  return {
    usedPct: round(w.usedPct), remainingPct: round(w.remainingPct), windowMin: w.windowMin,
    resetsAt: w.resetsAt, resetsInMin: round(w.resetsInMin), expired: w.expired,
    unknown: w.unknown === true, stale: w.stale, pace: round(w.pace),
  };
}

function jsonAgent(a) {
  if (!a || !a.available) return { available: false };
  return {
    available: true, source: a.source, ageSeconds: a.ageSeconds,
    fiveHour: jsonWindow(a.fiveHour), sevenDay: jsonWindow(a.sevenDay),
    effectiveRemainingPct: round(a.effectiveRemainingPct), stale: a.stale,
  };
}

function fmtAge(sec) {
  if (sec == null) return 'desconocida';
  if (sec < 90) return `${Math.round(sec)} s`;
  if (sec < 5400) return `${Math.round(sec / 60)} min`;
  return `${round(sec / 3600)} h`;
}

const SOURCES = { reported: 'informado por Claude (get_usage)', rollout: 'rollout de Codex' };
const ROUTES = {
  claude: 'Claude', codex: 'Codex', table: 'según la tabla de tareas (ambos disponibles)',
  none: 'ninguna (ambos sin cuota suficiente o sin datos)',
};
const RESTRICTED_NOTE = 'Esfuerzo restringido posible, pero solo con permiso: instrucción explícita del usuario o permiso concedido; el script no lo recomienda.';
const TIERS ={ default: 'normal', reduced: 'reducido' };

function windowLine(label, w) {
  if (!w) return `  ${label}: sin dato`;
  if (w.unknown) return `  ${label}: reiniciada: uso desconocido (el porcentaje anterior ya no vale)`;
  if (w.expired) return `  ${label}: ventana reiniciada (dato antiguo); uso 0 %, restante 100 %`;
  const pace = `${w.pace >= 0 ? '+' : ''}${round(w.pace)} pts`;
  return `  ${label}: usado ${round(w.usedPct)} %, restante ${round(w.remainingPct)} %, `
    + `reinicio en ${Math.round(w.resetsInMin)} min, ritmo ${pace}${w.stale ? ' (antiguo)' : ''}`;
}

function textAgent(name, a) {
  if (!a || !a.available) return [`${name}: sin dato`];
  const lines = [`${name} (${SOURCES[a.source] ?? a.source}, antigüedad ${fmtAge(a.ageSeconds)}${a.stale ? ', antiguo' : ''}):`];
  lines.push(windowLine('Ventana de 5 h', a.fiveHour));
  lines.push(windowLine('Ventana semanal', a.sevenDay));
  lines.push(a.effectiveRemainingPct == null ? '  Restante efectivo: sin dato válido'
    : `  Restante efectivo: ${round(a.effectiveRemainingPct)} %`);
  return lines;
}

export function run(argv, { nowSec = Math.floor(Date.now() / 1000), stdout = process.stdout, stderr = process.stderr } = {}) {
  let o;
  try { o = parseArgs(argv); } catch (e) {
    stderr.write(`Error: ${e.message}\n`);
    return 2;
  }
  if (o.help) { stdout.write(HELP); return 0; }

  const codex = readCodexQuota({ homeDir: o.home ?? homedir(), nowSec });
  const given = Object.keys(o.report).length > 0;
  const claude = given ? claudeQuotaFromReport(o.report, nowSec) : null;
  const rec = recommend({ claude, codex });
  const notes = [...rec.notes];
  if (given) notes.push(...describeIgnoredWindows(o.report));
  if (rec.restrictedPossible) notes.push(RESTRICTED_NOTE);

  if (o.json) {
    stdout.write(JSON.stringify({
      generatedAt: new Date(nowSec * 1000).toISOString(),
      agents: { claude: jsonAgent(claude), codex: jsonAgent(codex) },
      recommendation: { route: rec.route, modelTier: rec.modelTier, restrictedPossible: rec.restrictedPossible, notes },
    }, null, 2) + '\n');
    return 0;
  }

  const out = [
    ...textAgent('Claude', claude), '',
    ...textAgent('Codex', codex), '',
    `Recomendación: ${ROUTES[rec.route] ?? rec.route}`,
    `Nivel de modelo: ${TIERS[rec.modelTier] ?? rec.modelTier}`,
    `Esfuerzo restringido posible: ${rec.restrictedPossible ? 'sí (solo con permiso: instrucción explícita del usuario o permiso concedido; el script no lo recomienda)' : 'no'}`,
  ];
  if (notes.length) out.push('Notas:', ...notes.map((n) => `  - ${n}`));
  stdout.write(out.join('\n') + '\n');
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = run(process.argv.slice(2));
}
