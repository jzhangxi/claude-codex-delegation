import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ruta = fileURLToPath(new URL('../CODEXDELEGATION.md', import.meta.url));
const texto = readFileSync(ruta, 'utf8');

const TITULOS = [
  'Cuándo delegar',
  'Antes de delegar',
  'Enrutamiento',
  'Configuraciones restringidas',
  'Revisión cruzada y rondas',
  'Plantilla de traspaso',
  'Presupuesto y confirmaciones',
  'Protocolo de traspaso por archivos',
];

test('el documento contiene cada sección obligatoria', () => {
  const lineas = texto.split(/\r?\n/);
  for (const t of TITULOS) {
    assert.ok(lineas.includes(`## ${t}`), `falta la sección "## ${t}"`);
  }
});

test('no supera 200 líneas', () => {
  const n = texto.replace(/\r?\n$/, '').split(/\r?\n/).length;
  assert.ok(n <= 200, `tiene ${n} líneas`);
});

test('contiene los valores restringidos exactos', () => {
  for (const v of ['gpt-6.2-astra', 'gpt-6.2-sol', 'xhigh', 'max', 'ultra']) {
    assert.ok(texto.includes(v), `falta ${v}`);
  }
});

test('contiene los umbrales de cuota', () => {
  for (const v of ['30 %', '15 %', '50 %']) {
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
