import test from 'node:test';
import assert from 'node:assert/strict';
import { createChapter, step } from '../minigames/pivnik-winter/rooftops.mjs';
import { ground as G } from '../minigames/pivnik-winter/rules.mjs';
import { upper } from '../minigames/pivnik-winter/street.mjs';
import {
  crossBladeAt,
  crossfireAt,
  finalHealth,
  inDanger,
  safePoint,
} from '../minigames/pivnik-winter/finale.mjs';

function opening(phase, rage = false, mode = 'normal', x = 480, lane = G, pattern = 0) {
  const s = createChapter(mode, 367, phase, 1, 3);
  s.intro = 0;
  s.pattern = pattern - 1;
  if (rage) s.hp = finalHealth[4] / 2;
  Object.assign(s.player, { x, y: lane, upper: lane === upper });
  step(s, {});
  assert.equal(s.move, 'crossfire');
  return s;
}

test('Vitalik opens with two opposite paths, then two vertical paths at the old position', () => {
  const s = opening(2);
  const [a, b] = s.crossfire;
  assert.equal(a.kind, 'pinch');
  assert.equal(b.kind, 'vertical');
  assert.equal(a.end, b.start);
  assert.equal(b.end, s.rest);
  assert.equal(a.rays.length, 2);
  assert.equal(b.rays.length, 2);
  for (const beat of [a, b]) {
    const [left, right] = beat.rays;
    assert.deepEqual(
      [left.x0, left.y0, left.x1, left.y1],
      [right.x1, right.y1, right.x0, right.y0]
    );
    assert.equal(crossfireAt(s, beat.start), beat);
    assert.equal(crossfireAt(s, beat.end - 1), beat);
    assert.equal(crossBladeAt(beat, 0, beat.launch - 1), null);
    assert.equal(crossBladeAt(beat, 1, beat.end), null);
    for (const [i, ray] of beat.rays.entries()) {
      const start = crossBladeAt(beat, i, beat.launch);
      const end = crossBladeAt(beat, i, beat.end - 1);
      assert.deepEqual([start.x, start.y, end.x, end.y], [ray.x0, ray.y0, ray.x1, ray.y1]);
      assert.equal(start.angle, Math.atan2(end.y - start.y, end.x - start.x));
    }
  }
  assert.equal(a.rays[0].y0, G - 42);
  assert.equal(b.rays[0].x0, s.player.x);
  assert.equal(crossfireAt(s, s.rest), null);
  assert.equal(crossBladeAt(null, 0, s.rest), null);
  while (s.clock < s.rest && s.status === 'fight') {
    step(s, {});
    if (s.clock < a.launch) assert.equal(s.stats.damage, 0);
    if (s.clock === b.start) assert.ok(s.events.includes('wind'));
    if (s.clock === a.launch || s.clock === b.launch) assert.ok(s.events.includes('throw'));
  }
  assert.equal(s.stats.damage, 2);
  assert.equal(s.weak, true);
});

test('four blades share their visible paths and leave the entire marked gap clear', () => {
  for (const [phase, rage] of [
    [3, false],
    [4, false],
    [4, true],
  ]) {
    const s = opening(phase, rage);
    const beat = crossfireAt(s);
    assert.equal(beat.kind, 'cross');
    assert.equal(beat.rays.length, 4);
    const contacts = new Set();
    for (s.clock = 1; s.clock < beat.end; s.clock++) {
      const { x, lane } = beat.goal;
      for (const offset of [-s.gap, 0, s.gap]) assert.equal(inDanger(s, x + offset, lane), false);
      if (s.clock < beat.launch) {
        assert.equal(inDanger(s, s.player.x, G), false);
        assert.equal(inDanger(s, s.player.x, upper), false);
        continue;
      }
      for (let i = 0; i < 4; i++) {
        const blade = crossBladeAt(beat, i, s.clock);
        assert.ok(inDanger(s, blade.x, blade.y + 42));
      }
      for (const y of [G, upper]) if (inDanger(s, s.player.x, y)) contacts.add(y);
    }
    assert.deepEqual(contacts, new Set([G, upper]));
  }
});

test('every volley is escapable on both tiers and difficulties after a reaction delay', () => {
  for (const [phase, rage, pattern] of [
    [2, false, 0],
    [3, false, 0],
    [3, false, 4],
    [4, false, 0],
    [4, false, 6],
    [4, true, 0],
    [4, true, 5],
  ]) {
    for (const mode of ['normal', 'hardcore']) {
      for (const x of [25, 480, 928]) {
        for (const lane of [G, upper]) {
          const s = opening(phase, rage, mode, x, lane, pattern);
          const plan = structuredClone(s.crossfire);
          while (s.clock < s.rest && s.status === 'fight') {
            const beat = crossfireAt(s);
            assert.ok(beat.launch - beat.start >= 39);
            const p = s.player;
            const goal = safePoint(s);
            const input = {};
            if (s.clock >= beat.start + 12) {
              if (Math.abs(goal.x - p.x) > 3) input.move = Math.sign(goal.x - p.x);
              if (p.grounded && p.upper !== (goal.lane === upper))
                input[p.upper ? 'drop' : 'rise'] = true;
            }
            step(s, input);
          }
          assert.equal(s.stats.damage, 0, [mode, phase, rage, pattern, x, lane].join('/'));
          assert.equal(s.stats.dashes, 0);
          assert.deepEqual(s.crossfire, plan);
        }
      }
    }
  }
});
