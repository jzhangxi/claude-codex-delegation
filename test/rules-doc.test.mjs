import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ruta = fileURLToPath(new URL('../CODEXDELEGATION.md', import.meta.url));
const texto = readFileSync(ruta, 'utf8');
const spec = readFileSync(new URL('../docs/SPEC-DELEG-001.md', import.meta.url), 'utf8');

const TITULOS = [
  'Cuándo delegar',
  'Antes de delegar',
  'Enrutamiento',
  'Configuraciones restringidas',
  'Revisión cruzada y rondas',
  'Plantilla de traspaso',
  'Cómo delegar (protocolo)',
  'Confirmaciones del hook',
  'Protocolo de traspaso por archivos',
];

test('M0 figura como completo y el statusline como descartado', () => {
  const m0 = readFileSync(new URL('../docs/m0-verification.md', import.meta.url), 'utf8');
  const status = m0.split(/\r?\n/)[2];
  assert.match(status, /Estado: \*\*completo\*\*/i);
  assert.match(status, /statusline descartado/i);
});

test('la sección 8.2 exige identificar el agente y justificar también las sugerencias', () => {
  const section = spec.split('### 8.2 ')[1].split('### 8.3 ')[0];
  assert.match(section, /permiso solicitado.*agente que la usa/i);
  assert.match(section, /sugerencia.*misma justificación/i);
});

test('RNF-03 y 9.3 incluyen Bash, Write y Edit', () => {
  const requirement = spec.split(/\r?\n/).find((line) => line.startsWith('| RNF-03 |'));
  const section = spec.split('### 9.3 ')[1].split('## 10. ')[0];
  for (const text of [requirement, section]) {
    for (const tool of ['Bash', 'Write', 'Edit']) assert.ok(text.includes(tool), `falta ${tool}`);
  }
});

test('el documento contiene cada sección obligatoria', () => {
  const lineas = texto.split(/\r?\n/);
  for (const t of TITULOS) {
    assert.ok(lineas.includes(`## ${t}`), `falta la sección "## ${t}"`);
  }
});

test('no supera 125 líneas', () => {
  const n = texto.replace(/\r?\n$/, '').split(/\r?\n/).length;
  assert.ok(n <= 125, `tiene ${n} líneas`);
});

test('contiene los valores restringidos exactos', () => {
  for (const v of ['gpt-6.2-astra', 'gpt-6.2-sol', 'xhigh', 'max', 'ultra']) {
    assert.ok(texto.includes(v), `falta ${v}`);
  }
});

test('contiene los umbrales de cuota', () => {
  for (const v of ['70 %', '80 %', '15 %', '50 %']) {
    assert.ok(texto.includes(v), `falta ${v}`);
  }
});

test('declara delegation-state.json fuera de alcance y la ruta del script de cuota', () => {
  assert.ok(texto.includes('delegation-state.json'));
  assert.match(texto, /nunca[^\n]*delegation-state\.json|delegation-state\.json[^\n]*nunca/i);
  assert.ok(texto.includes('node ~/.claude/claude-codex-delegation/agent-quota.mjs --json'));
  assert.ok(texto.includes('claude-codex-delegation/agent-quota.mjs'));
  assert.ok(!texto.includes('hooks/agent-quota.mjs'), 'ruta antigua');
});

test('el 50 % no concede nada: el uso exige instrucción o permiso concedido', () => {
  const lineas = texto.split(/\r?\n/).filter((l) => l.includes('50 %'));
  assert.ok(lineas.length > 0, 'falta línea con 50 %');
  for (const l of lineas) {
    assert.match(l, /no concede nada/i, `sin "no concede nada": ${l}`);
    assert.match(l, /instrucci|indicaci/i, `sin instrucción explícita: ${l}`);
    assert.match(l, /permiso/i, `sin permiso: ${l}`);
    assert.doesNotMatch(l, /solo es posible si/i, `puerta de cuota inventada: ${l}`);
  }
});

test('Claude puede sugerir restringidas con justificación escrita, nunca usarlas sin permiso', () => {
  assert.match(texto, /sugerir[^\n]*justific|justific[^\n]*sugerir/i);
  assert.match(texto, /nunca[^\n]*(usar|uses)[^\n]*(instrucci|permiso)/i);
  assert.doesNotMatch(texto, /nunca las propongas/i);
});

test('la cuota de Claude llega por get_usage y flags del script', () => {
  for (const v of ['get_usage', '--claude-5h', '--claude-7d', 'sin dato']) {
    assert.ok(texto.includes(v), `falta ${v}`);
  }
});

test('la línea de gpt-6.2-astra lista xhigh, max y ultra', () => {
  const lineas = texto.split(/\r?\n/).filter((l) => l.includes('gpt-6.2-astra'));
  assert.ok(lineas.length > 0);
  for (const l of lineas) {
    for (const v of ['xhigh', 'max', 'ultra']) assert.ok(l.includes(v), `falta ${v} en: ${l}`);
  }
});

test('política v3.2: delega sin presupuesto, guía una vez por sesión y revisión barata', () => {
  assert.doesNotMatch(texto, /budget|concede presupuesto|sin presupuesto, cada/i);
  assert.match(texto, /no hace falta pedir permiso para delegar/i);
  assert.match(texto, /una vez por sesión/i);
  assert.match(texto, /nota corta/i);
  assert.match(texto, /git diff --stat/);
  assert.match(texto, /10 líneas/);
  assert.match(texto, /tope 3/i);
  assert.match(texto, /70 % usado o más en 5 h.*80 % o más en la semana/i);
  assert.match(texto, /Codex con menos del 15 % restante.*No delegues/);
  for (const v of ['get_usage', 'agent-quota.mjs']) assert.ok(texto.includes(v), v);
});

test('el protocolo de delegación fija lanzamiento directo, vigilante, cancelación y cwd', () => {
  const sec = texto.split('## Cómo delegar (protocolo)')[1].split(/\n## /)[0];
  for (const v of ['--background --fresh', '--prompt-file', 'sin subagente', 'run_in_background', 'watch-job.mjs <job-id>',
    'result <job-id>', 'PowerShell', 'cancel <job-id>', 'index.lock', 'cwd', 'un solo escritor', '--effort xhigh|max|ultra',
    'STALLED', 'id completo', 'estado final', 'panel de tareas', '3-5 palabras', 'Secuencial por defecto', 'git worktree add',
    'isolation: worktree', '--cwd <ruta del worktree>', 'máximo 2', 'git worktree remove', '15 %']) {
    assert.ok(sec.includes(v), `falta ${v}`);
  }
});

test('la guía lista qué delegar y qué no delegar', () => {
  for (const v of ['Implementar con una especificación clara', 'pruebas', 'solo lectura de un diff', 'Investigación acotada', 'Auditorías',
    'necesita la conversación', 'decisiones de diseño', 'diminutas', '~/.claude']) {
    assert.ok(texto.toLowerCase().includes(v.toLowerCase()), v);
  }
});
