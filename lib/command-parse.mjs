// Parser de comandos de Codex (sin dependencias, sin regex costosas).
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const VALUE_FLAGS = new Set(['--model', '--effort', '--cwd', '-m', '-c', '--config', '-p', '--profile']);
const MODEL_ALIASES = { spark: 'gpt-5.3-codex-spark' };
// Orden ascendente; valores desconocidos puntuan -1 (por debajo de low).
const EFFORT_RANK = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const RESTRICTED_EFFORTS = new Set(['xhigh', 'max', 'ultra']);
// Solo `task` se observó en M0; el resto (review, adversarial-review, status,
// result, cancel, setup) proviene de la documentación del plugin: es una suposición.
const LONG_COMPANION = new Set(['task']);
const LONG_CLI = new Set(['exec', 'resume']);

// Divide en comandos simples (por && || ; | y saltos de línea) y tokens.
// Cada token guarda el texto y la posición de su primera comilla, si la hay.
// Las barras invertidas son
// literales (rutas de Windows); solo `\"` dentro de comillas dobles escapa.
function tokenize(s) {
  const cmds = [];
  let cur = [];
  let buf = '';
  let has = false;
  let quoteAt = null;
  const endTok = () => {
    if (has) cur.push({ t: buf, quoteAt });
    buf = ''; has = false; quoteAt = null;
  };
  const endCmd = (separator) => {
    endTok();
    if (cur.length) cmds.push({ tokens: cur, separator });
    cur = [];
  };
  let i = 0;
  const n = s.length;
  while (i < n) {
    const c = s[i];
    if (c === '"' || c === "'") {
      has = true;
      quoteAt ??= buf.length;
      i++;
      while (i < n && s[i] !== c) {
        if (c === '"' && s[i] === '\\' &&s[i + 1] === '"') { buf += '"'; i += 2; continue; }
        buf += s[i++];
      }
      i++;
    } else if (c === ' ' || c === '\t' || c === '\r') {
      endTok(); i++;
    } else if (c === '&' || c === '|' || c === ';' || c === '\n') {
      const separator = (c === '&' || c === '|') && s[i + 1] === c ? c + c : c;
      endCmd(separator);
      i += separator.length;
    } else {
      buf += c; has = true; i++;
    }
  }
  endCmd();
  return cmds;
}

function base(p) {
  const s = p.replace(/\\/g, '/');
  return s.slice(s.lastIndexOf('/') + 1).toLowerCase();
}

// Recorre los tokens tras el ejecutable, también después del prompt.
// Las comillas solo se admiten en un flag tras el '=' de su valor.
// Devuelve las opciones y los posicionales anteriores a -- (sin los valores de opciones).
function scan(tokens, start) {
  const o = { model: null, effort: null, background: false, resume: false, write: false };
  const pos = [];
  // Valores restringidos pegajosos: un flag repetido posterior no puede ocultarlos.
  const setModel = (v) => {
    const m = v ? v.trim() : '';
    if (!m) return;
    const n = MODEL_ALIASES[m.toLowerCase()] ?? m;
    if (o.model && !isFreeModel(o.model)) return;
    o.model = n;
  };
  const setEffort = (v) => {
    const e = v ? v.trim().toLowerCase() : '';
    if (!e) return;
    if (o.effort && EFFORT_RANK.indexOf(e) < EFFORT_RANK.indexOf(o.effort)) return;
    o.effort = e;
  };
  const setConfig = (kv) => {
    if (kv == null) return;
    const eq = kv.indexOf('=');
    if (eq < 0) return;
    const key = kv.slice(0, eq).trim();
    const v = kv.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (key === 'model') setModel(v);
    else if (key === 'model_reasoning_effort') setEffort(v);
  };
  for (let i = start; i < tokens.length; i++) {
    const { t, quoteAt } = tokens[i];
    if (t === '--' && quoteAt === null) break;
    const eq = t.indexOf('=');
    if (t[0] !== '-' || t === '-' || (quoteAt !== null && (eq < 0 || quoteAt <= eq))) {
      pos.push(t);
      continue;
    }
    const name = eq > 0 ? t.slice(0, eq) : t;
    let val = null;
    if (VALUE_FLAGS.has(name)) {
      if (eq > 0) val = t.slice(eq + 1);
      else if (i + 1 < tokens.length) { val = tokens[i + 1].t; i++; }
    }
    if (name === '--model' || name === '-m') setModel(val);
    else if (name === '--effort') setEffort(val);
    else if (name === '-c' || name === '--config') setConfig(val);
    else if (name === '--background') o.background = true;
    else if (name === '--resume' || name === '--resume-last') o.resume = true;
    else if (name === '--write') o.write = true;
    else if (name === '--cwd' && val) o.cwd = val;
    else if (name === '--enable-review-gate') o.enableReviewGate = true;
  }
  return { o, pos };
}

function parseSimple(tokens) {
  for (let i = 1; i < tokens.length; i++) {
    if (base(tokens[i].t).endsWith('codex-companion.mjs')) {
      const prev = base(tokens[i - 1].t);
      if (prev !== 'node' && prev !== 'node.exe') continue;
      const { o, pos } = scan(tokens, i + 1);
      if (!pos.length) return null;
      return { tool: 'companion', subcommand: pos[0], ...o, long: LONG_COMPANION.has(pos[0]) };
    }
  }
  const first = base(tokens[0].t).replace(/\.(cmd|exe|bat)$/, '');
  if (first === 'codex') {
    const { o, pos } = scan(tokens, 1);
    if (pos.length && LONG_CLI.has(pos[0])) {
      const subcommand = pos[0] === 'exec' && pos[1] === 'resume' ? 'resume' : pos[0];
      return { tool: 'codex-cli', subcommand, ...o, long: true };
    }
  }
  return null;
}

export function parseAllCodexCommands(command) {
  if (typeof command !== 'string' || !command.trim()) return [];
  const commands = tokenize(command);
  const first = commands[0];
  const leadingCwd = first?.separator === '&&' && first.tokens.length === 2
    && first.tokens[0].t === 'cd' ? first.tokens[1].t : null;
  const parsed = [];
  for (const { tokens } of commands) {
    const r = parseSimple(tokens);
    if (!r) continue;
    if (leadingCwd) r.leadingCwd = leadingCwd;
    parsed.push(r);
  }
  return parsed;
}

export function parseCodexCommand(command) {
  return parseAllCodexCommands(command)[0] ?? null;
}

// Lista de permitidos por familia: una versión nueva de sol/terra/luna no requiere cambios, y un
// modelo de familia desconocida pide permiso.
function isFreeModel(model) {
  return /(^|-)(sol|terra|luna|spark)$/i.test(model);
}

export function isRestricted(model, effort, defaults) {
  const d = defaults || {};
  const m = model ?? d.model ?? null;
  const e = effort ?? d.effort ?? null;
  if (typeof m === 'string' && !isFreeModel(m)) return true;
  return typeof e === 'string' && RESTRICTED_EFFORTS.has(e.toLowerCase());
}

function tomlString(v) {
  v = v.trim();
  const q = v[0];
  if (q === '"' || q === "'") {
    const end = v.indexOf(q, 1);
    return end > 0 ? v.slice(1, end) : null;
  }
  return null;
}

export function readCodexDefaults(opts) {
  const out = { model: null, effort: null };
  try {
    const home = (opts && opts.homeDir) || homedir();
    const text = readFileSync(join(home, '.codex', 'config.toml'), 'utf8');
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      if (!line || line[0] === '#') continue;
      if (line[0] === '[') break; // primera tabla: fin de claves de nivel superior
      const eq = line.indexOf('=');
      if (eq < 0) continue;
      const key = line.slice(0, eq).trim();
      if (key === 'model') out.model = tomlString(line.slice(eq + 1));
      else if (key === 'model_reasoning_effort') out.effort = tomlString(line.slice(eq + 1));
    }
  } catch { /* archivo ausente o ilegible */ }
  return out;
}
