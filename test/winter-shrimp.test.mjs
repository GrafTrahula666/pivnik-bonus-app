import test from 'node:test';
import assert from 'node:assert/strict';
import { shrimpHistory, scorchAlpha, blazeAlpha } from '../minigames/pivnik-winter/shrimp-pub.mjs';

test('Shrimp Pub stays burned for subsequent heroes, difficulties and reloads', () => {
  const values = new Map();
  let writes = 0;
  const storage = () => ({
    getItem: (key) => values.get(key),
    setItem(key, value) {
      values.set(key, value);
      writes++;
    },
  });
  const first = shrimpHistory(storage);
  const atStart = first.read();
  assert.equal(atStart, false);
  assert.equal(writes, 0);
  first.remember();
  assert.equal(blazeAlpha(atStart, 1), 1);
  assert.equal(first.read(), true);
  first.remember();
  const next = shrimpHistory(storage);
  assert.equal(next.read(), true);
  next.remember();
  assert.equal(writes, 1);
});

test('Blocked webview storage preserves the burned pub within the current session', () => {
  const pub = shrimpHistory(() => {
    throw new Error('Storage disabled');
  });
  assert.equal(pub.read(), false);
  pub.remember();
  assert.equal(pub.read(), true);
});

test('Only the first clearance ignites the sign. Ash survives after flames fade', () => {
  assert.equal(scorchAlpha(false, 0), 0);
  assert.equal(blazeAlpha(false, 0), 0);
  assert.equal(blazeAlpha(false, 1), 1);
  assert.equal(scorchAlpha(false, 14), 0);
  assert.equal(scorchAlpha(false, 41), 1);
  assert.equal(blazeAlpha(false, 62), 1);
  assert.equal(blazeAlpha(false, 78), 0.5);
  for (const tick of [94, 120, 600]) {
    assert.equal(blazeAlpha(false, tick), 0);
    assert.equal(scorchAlpha(false, tick), 1);
  }
  for (const tick of [0, 1, 14, 41, 62, 78, 94, 600]) {
    assert.equal(blazeAlpha(true, tick), 0);
    assert.equal(scorchAlpha(true, tick), 1);
  }
});
