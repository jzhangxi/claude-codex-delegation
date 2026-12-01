import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseSettingsText, planClaudeMdChange, planSettingsChange, removeClaudeMdLine, removeInstalled,
} from '../lib/install-plan.mjs';

const files = { guard: 'C:/Mi home/.claude/claude-codex-delegation/hooks/delegation-guard.mjs' };
const rtk = { matcher: 'Bash', hooks: [{ type: 'command', command: 'rtk hook claude' }] };
const installed = {
  matcher: 'Bash|Write|Edit',
  hooks: [{ type: 'command', command: `node "${files.guard}"` }],
};

test('CA-17: añade un solo hook al final y conserva RTK y statusLine', () => {
  const statusLine = { type: 'command', command: 'status' };
  const settings = { hooks: { PreToolUse: [rtk] }, statusLine };
  const original = JSON.stringify(settings);
  const first = planSettingsChange(settings, files);
  assert.notStrictEqual(first.next, settings);
  assert.deepEqual(first.next.hooks.PreToolUse, [rtk, installed]);
  assert.equal(JSON.stringify(first.next.hooks.PreToolUse[0]), JSON.stringify(rtk));
  assert.strictEqual(first.next.statusLine, statusLine);
  assert.equal(JSON.stringify(settings), original);
  assert.ok(first.changes.length);
  const second = planSettingsChange(first.next, files);
  assert.notStrictEqual(second.next, first.next);
  assert.deepEqual(second, { next: first.next, changes: [] });
});

test('CA-18: conserva los contenedores existentes y retira los creados por el plan', () => {
  for (const settings of [
    { enabled: true },
    { hooks: {} },
    { hooks: { PreToolUse: [] } },
    { hooks: { PostToolUse: [] } },
    { hooks: { PreToolUse: [rtk], PostToolUse: [] } },
  ]) {
    const first = planSettingsChange(settings, files);
    const second = planSettingsChange(first.next, files);
    assert.deepEqual(removeInstalled(second.next, files), settings);
  }
  assert.deepEqual(removeInstalled({ hooks: { PreToolUse: [installed] } }, files),
    { hooks: { PreToolUse: [] } });
  const similar = { matcher: 'Bash', hooks: [{ type: 'command', command: `echo "${files.guard}"` }] };
  const foreign = { hooks: [{ type: 'command', command: installed.hooks[0].command.replace('Mi home', 'Otro home') }] };
  const grouped = { ...installed, hooks: [...rtk.hooks, ...installed.hooks] };
  assert.deepEqual(removeInstalled({ hooks: { PreToolUse: [similar, foreign, grouped] } }, files),
    { hooks: { PreToolUse: [similar, foreign, { ...grouped, hooks: rtk.hooks }] } });
});

test('Windows reutiliza la grafía registrada y da prioridad al comando exacto al retirar', { skip: process.platform !== 'win32' }, () => {
  const command = 'node "' + files.guard.replace('Mi home', 'MI HOME') + '"';
  const alias = { ...installed, hooks: [{ type: 'command', command }] };
  const settings = { hooks: { PreToolUse: [alias] } };
  assert.deepEqual(planSettingsChange(settings, files), { next: settings, changes: [] });
  assert.deepEqual(removeInstalled({ hooks: { PreToolUse: [alias, installed] } }, { ...files, command }),
    { hooks: { PreToolUse: [installed] } });
  assert.deepEqual(removeInstalled(settings, files), { hooks: { PreToolUse: [] } });
});

test('acepta texto de settings vacío o con BOM y rechaza JSON inválido', () => {
  assert.deepEqual(parseSettingsText(' \r\n\t'), {});
  assert.deepEqual(parseSettingsText('\uFEFF{ "setting": true }'), { setting: true });
  assert.throws(() => parseSettingsText('{'), /settings\.json.*inválido/i);
});

test('CA-20: añade la inclusión una vez y conserva CRLF', () => {
  assert.deepEqual(planClaudeMdChange(''), { next: '@CODEXDELEGATION.md\n', changed: true });
  const original = '# Reglas\r\nContenido\r\n';
  const first = planClaudeMdChange(original);
  assert.deepEqual(first, { next: `${original}\r\n\r\n@CODEXDELEGATION.md\r\n`, changed: true });
  assert.deepEqual(planClaudeMdChange(first.next), { next: first.next, changed: false });
  assert.equal(removeClaudeMdLine(first.next), original);
  for (const text of ['Sin salto final', 'Dos saltos\n\n', 'CRLF\r\nSin salto final']) {
    assert.equal(removeClaudeMdLine(planClaudeMdChange(text).next), text);
  }
  assert.equal(removeClaudeMdLine('@CODEXDELEGATION.md\n'), '');
  assert.equal(removeClaudeMdLine('antes\r\n@CODEXDELEGATION.md\r\ndespués\r\n'),
    'antes\r\ndespués\r\n');
});
