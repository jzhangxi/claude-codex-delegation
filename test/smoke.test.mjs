import { test } from 'node:test';
import assert from 'node:assert/strict';

test('node es 24 o superior', () => {
  assert.ok(Number(process.versions.node.split('.')[0]) >= 24);
});
