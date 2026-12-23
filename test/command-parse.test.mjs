import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as parser from '../lib/command-parse.mjs';

const { parseCodexCommand, isRestricted, readCodexDefaults } = parser;

const C = 'C:/Users/Usuario/.claude/plugins/cache/openai-codex/codex/1.0.6/scripts/codex-companion.mjs';
const W = 'C:\\Users\\Usuario\\.claude\\plugins\\codex-companion.mjs';

test('comando real de M0', () => {
  const r = parseCodexCommand(`node "${C}" task "READ-ONLY. Do not edit (run \\\`node --version\\\`)"`);
  assert.equal(r.tool, 'companion');
  assert.equal(r.subcommand, 'task');
  assert.equal(r.long, true);
  assert.equal(r.model, null);
  assert.equal(r.effort, null);
  assert.equal(r.background, false);
  assert.equal(r.resume, false);
  assert.equal(r.write, false);
});

test('--effort ultra, ruta Windows con barras invertidas', () => {
  assert.equal(parseCodexCommand(`node "${W}" task --effort ultra "x"`).effort, 'ultra');
});

test('--effort=xhigh y minúsculas', () => {
  assert.equal(parseCodexCommand(`node "${C}" task --effort=xhigh "x"`).effort, 'xhigh');
  assert.equal(parseCodexCommand(`node "${C}" task --effort HIGH "x"`).effort, 'high');
});

test('--model spark se normaliza; otro modelo se conserva', () => {
  assert.equal(parseCodexCommand(`node "${C}" task --model spark "x"`).model, 'gpt-5.3-codex-spark');
  assert.equal(parseCodexCommand(`node "${C}" task --model gpt-6.2-sol "x"`).model, 'gpt-6.2-sol');
});

test('comando no relacionado -> null', () => {
  assert.equal(parseCodexCommand('git status'), null);
  assert.equal(parseCodexCommand(''), null);
  assert.equal(parseCodexCommand(null), null);
  assert.equal(parseCodexCommand(42), null);
  assert.equal(parseCodexCommand('echo codex-companion.mjs'), null);
});

test('review no es largo; status/result/cancel/setup tampoco', () => {
  for (const s of ['review', 'adversarial-review', 'status', 'result', 'cancel', 'setup']) {
    const r = parseCodexCommand(`node "${C}" ${s}`);
    assert.equal(r.subcommand, s);
    assert.equal(r.long, false);
  }
});

test('--background, --resume y --write', () => {
  const r = parseCodexCommand(`node "${C}" task --background --resume --write "p"`);
  assert.equal(r.background, true);
  assert.equal(r.resume, true);
  assert.equal(r.write, true);
});

test('I1: --resume-last del companion marca la tarea como reanudación', () => {
  const parsed = parseCodexCommand(`node "${C}" task --resume-last "p"`);
  assert.equal(parsed.resume, true);
  assert.equal(parsed.long, true);
});

test('I1: codex exec resume se clasifica como reanudación larga', () => {
  const parsed = parseCodexCommand('codex exec --model gpt-6.2-sol resume --last');
  assert.equal(parsed.subcommand, 'resume');
  assert.equal(parsed.long, true);
});

test('codex exec trata el texto tras -- como prompt', () => {
  const parsed = parseCodexCommand('codex exec -- "resume"');
  assert.equal(parsed.subcommand, 'exec');
  assert.equal(parsed.resume, false);
  assert.equal(parsed.long, true);
  assert.equal(parseCodexCommand('codex exec -- "--resume-last"').resume, false);
  assert.equal(parseCodexCommand('codex exec -- --effort=ultra').effort, null);
});

test('I3: parseAllCodexCommands devuelve todos los comandos simples en orden', () => {
  const command = `node "${C}" status && node "${C}" result; codex exec "a && b" | node "${C}" review`;
  assert.equal(typeof parser.parseAllCodexCommands, 'function');
  const all = parser.parseAllCodexCommands(command);
  assert.deepEqual(all.map((p) => p.subcommand), ['status', 'result', 'exec', 'review']);
  assert.deepEqual(parseCodexCommand(command), all[0]);
  assert.deepEqual(parser.parseAllCodexCommands('git status'), []);
});

test('I3: valor pegado con comillas conserva el flag y el prompt entero sigue siendo texto', () => {
  assert.equal(parseCodexCommand(`node "${C}" task --effort="ultra" "p"`).effort, 'ultra');
  assert.equal(parseCodexCommand(`node "${C}" task --model='gpt-6.2-astra' "p"`).model, 'gpt-6.2-astra');
  assert.equal(parseCodexCommand('codex exec --config=model="gpt-6.2-astra" "p"').model, 'gpt-6.2-astra');
  assert.equal(parseCodexCommand(`node "${C}" task "--effort=ultra"`).effort, null);
});

test('GUARDA: texto del prompt nunca se lee como opción', () => {
  const r = parseCodexCommand(`node "${C}" task "please use --effort ultra and --model gpt-6.2-astra"`);
  assert.equal(r.effort, null);
  assert.equal(r.model, null);
  const r2 = parseCodexCommand(`node "${C}" task --effort low "text --effort ultra"`);
  assert.equal(r2.effort, 'low');
  const r3 = parseCodexCommand(`node "${C}" task unquoted --effort ultra`);
  assert.equal(r3.effort, 'ultra'); // sin comillas: se inspecciona (ruling de fix round 1)
  const r4 = parseCodexCommand(`node "${C}" task "--effort ultra"`);
  assert.equal(r4.effort, null);
});

test('ruta con espacios entre comillas', () => {
  const r = parseCodexCommand(`node "C:\\Program Files\\my tools\\codex-companion.mjs" task --effort high "x"`);
  assert.equal(r.tool, 'companion');
  assert.equal(r.effort, 'high');
});

test('ruta sin comillas y comillas simples', () => {
  assert.equal(parseCodexCommand(`node ${C} task --effort max 'p'`).effort, 'max');
  assert.equal(parseCodexCommand(`node '${C}' task 'p'`).tool, 'companion');
});

test('cadenas: cd && node ...', () => {
  const r = parseCodexCommand(`cd "x" && node "${C}" task --write "p"`);
  assert.equal(r.tool, 'companion');
  assert.equal(r.write, true);
  assert.equal(parseCodexCommand(`echo hi; node "${C}" task "p" | tee out.txt`).subcommand, 'task');
  assert.equal(parseCodexCommand('cd x && git status | cat'), null);
});

test('operadores dentro de comillas no dividen', () => {
  const r = parseCodexCommand(`node "${C}" task --effort low "a && b; c | d"`);
  assert.equal(r.effort, 'low');
});

test('codex cli directo', () => {
  const r = parseCodexCommand('codex exec --model gpt-6.2-astra "hola"');
  assert.equal(r.tool, 'codex-cli');
  assert.equal(r.subcommand, 'exec');
  assert.equal(r.long, true);
  assert.equal(r.model, 'gpt-6.2-astra');
  assert.equal(parseCodexCommand('codex.cmd resume --last').long, true);
  assert.equal(parseCodexCommand('"C:\\bin\\codex.exe" exec -c x').tool, 'codex-cli');
  assert.equal(parseCodexCommand('C:/bin/codex exec "p"').tool, 'codex-cli');
  assert.equal(parseCodexCommand('codex login'), null);
});

test('isRestricted', () => {
  const d = { model: 'gpt-6.2-sol', effort: 'medium' };
  assert.equal(isRestricted('gpt-6.2-astra', 'low', d), true);
  assert.equal(isRestricted('GPT-6.2-ASTRA', null, d), true);
  assert.equal(isRestricted('gpt-6.2-sol', 'high', d), false);
  assert.equal(isRestricted(null, null, d), false);
  assert.equal(isRestricted(null, null, { model: 'gpt-6.2-sol', effort: 'xhigh' }), true);
  assert.equal(isRestricted('gpt-6.2-sol', 'max', d), true);
  assert.equal(isRestricted('gpt-6.2-sol', 'ultra', d), true);
  assert.equal(isRestricted(null, null, { model: 'gpt-6.2-astra', effort: null }), true);
  assert.equal(isRestricted('gpt-6.2-sol', null, { model: null, effort: null }), false);
});

test('readCodexDefaults lee solo claves de nivel superior', () => {
  const home = mkdtempSync(join(tmpdir(), 'ccd-'));
  mkdirSync(join(home, '.codex'));
  writeFileSync(join(home, '.codex', 'config.toml'),
    '# c\nmodel = "gpt-6.2-sol"  # nota\n  model_reasoning_effort = \'high\'\n\n[profiles.x]\nmodel = "gpt-6.2-astra"\nmodel_reasoning_effort = "ultra"\n');
  assert.deepEqual(readCodexDefaults({ homeDir: home }), { model: 'gpt-6.2-sol', effort: 'high' });
});

test('readCodexDefaults sin archivo o sin claves -> nulls', () => {
  const home = mkdtempSync(join(tmpdir(), 'ccd-'));
  assert.deepEqual(readCodexDefaults({ homeDir: home }), { model: null, effort: null });
  mkdirSync(join(home, '.codex'));
  writeFileSync(join(home, '.codex', 'config.toml'), '[profiles.x]\nmodel = "m"\n');
  assert.deepEqual(readCodexDefaults({ homeDir: home }), { model: null, effort: null });
  assert.deepEqual(readCodexDefaults(), readCodexDefaults({}));
});

test('FIX1: flags sin comillas tras el prompt cuentan', () => {
  assert.equal(parseCodexCommand(`node "${C}" task "p" --effort ultra`).effort, 'ultra');
  assert.equal(parseCodexCommand(`node "${C}" task "p" --model gpt-6.2-astra`).model, 'gpt-6.2-astra');
  assert.equal(parseCodexCommand(`node "${C}" task fix bug --effort ultra`).effort, 'ultra');
  assert.equal(parseCodexCommand(`node "${C}" task "p" --write --background`).write, true);
  assert.equal(parseCodexCommand(`node "${C}" task --effort low "text --effort ultra"`).effort, 'low');
  assert.equal(parseCodexCommand(`node "${C}" task "--effort ultra"`).effort, null);
});

test('FIX2: opciones globales y -c/--config de codex-cli', () => {
  assert.equal(parseCodexCommand('codex -m gpt-6.2-astra exec "p"').model, 'gpt-6.2-astra');
  assert.equal(parseCodexCommand('codex exec -c model_reasoning_effort=ultra "p"').effort, 'ultra');
  assert.equal(parseCodexCommand('codex exec -c model="gpt-6.2-astra" "p"').model, 'gpt-6.2-astra');
  assert.equal(parseCodexCommand('codex exec --config model_reasoning_effort="xhigh" "p"').effort, 'xhigh');
  assert.equal(parseCodexCommand('codex exec -c sandbox=read-only "p"').effort, null);
  const r = parseCodexCommand('codex exec --profile x --effort max "p"');
  assert.equal(r.subcommand, 'exec');
  assert.equal(r.effort, 'max');
  const r2 = parseCodexCommand('codex --profile x exec "p"');
  assert.equal(r2.subcommand, 'exec');
  assert.equal(parseCodexCommand('codex --profile x login'), null);
});

test('FIX3: valores restringidos pegajosos con flags repetidos', () => {
  const p = (s) => parseCodexCommand(`node "${C}" task ${s}`);
  assert.equal(p('--effort ultra "p" --effort low').effort, 'ultra');
  assert.equal(p('"p" --effort ultra --effort low').effort, 'ultra');
  assert.equal(p('--effort ultra --effort').effort, 'ultra');
  assert.equal(p('"p" --effort').effort, null);
  assert.equal(p('--effort low "p" --effort xhigh').effort, 'xhigh');
  assert.equal(p('--effort=max --effort=HIGH "p"').effort, 'max');
  assert.equal(p('--model gpt-6.2-astra "p" -m gpt-6.2-sol').model, 'gpt-6.2-astra');
  assert.equal(p('--model GPT-6.2-ASTRA --model=foo "p"').model, 'GPT-6.2-ASTRA');
  assert.equal(p('--model gpt-6.2-astra --model').model, 'gpt-6.2-astra');
  assert.equal(p('--model gpt-6-sol --model gpt-6-luna "p"').model, 'gpt-6-luna');
  assert.equal(parseCodexCommand('codex exec -c model=gpt-6.2-astra --model gpt-6.2-sol "p"').model, 'gpt-6.2-astra');
  assert.equal(parseCodexCommand('codex exec --model gpt-6.2-sol -c model=gpt-6.2-astra "p"').model, 'gpt-6.2-astra');
  assert.equal(parseCodexCommand('codex exec -c model_reasoning_effort=ultra --effort low "p"').effort, 'ultra');
  assert.equal(parseCodexCommand('codex exec --effort ultra -c model_reasoning_effort=low "p"').effort, 'ultra');
});

test('modelo nuevo: solo las familias sol, terra, luna y spark pasan sin permiso', () => {
  const d = { model: 'gpt-6.2-sol', effort: 'medium' };
  for (const m of ['gpt-6.3-sol', 'gpt-7-terra', 'gpt-6-luna', 'gpt-5.3-codex-spark']) {
    assert.equal(isRestricted(m, null, d), false, m);
  }
  for (const m of ['gpt-6.3-astra', 'gpt-reserve', 'gpt-7', 'gpt-7-nova', 'gpt-7-sol-max']) {
    assert.equal(isRestricted(m, null, d), true, m);
  }
  assert.equal(isRestricted(null, null, { model: 'gpt-7-nova', effort: null }), true);
  assert.equal(isRestricted(null, null, { model: null, effort: null }), false);
});

test('un --model posterior no oculta un modelo restringido desconocido', () => {
  const r = parseCodexCommand(`node "${C}" task --model gpt-7-nova "p" -m gpt-6.2-sol`);
  assert.equal(r.model, 'gpt-7-nova');
});
