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
  assert.ok(texto.includes('~/.claude/hooks/agent-quota.mjs --json'));
});

test('el 50 % no concede nada: la línea exige nunca y permiso o instrucción', () => {
  const lineas = texto.split(/\r?\n/).filter((l) => l.includes('50 %'));
  assert.ok(lineas.length > 0, 'falta línea con 50 %');
  for (const l of lineas) {
    assert.match(l, /nunca/i, `sin "nunca": ${l}`);
    assert.match(l, /permiso|instrucci|indicaci/i, `sin permiso/instrucción: ${l}`);
    assert.doesNotMatch(l, /solo es posible si/i, `puerta de cuota inventada: ${l}`);
  }
});

test('la línea de gpt-6.2-astra lista xhigh, max y ultra', () => {
  const lineas = texto.split(/\r?\n/).filter((l) => l.includes('gpt-6.2-astra'));
  assert.ok(lineas.length > 0);
  for (const l of lineas) {
    for (const v of ['xhigh', 'max', 'ultra']) assert.ok(l.includes(v), `falta ${v} en: ${l}`);
  }
});
