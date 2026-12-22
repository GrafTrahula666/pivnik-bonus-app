import test from 'node:test';
import assert from 'node:assert/strict';
import { FramePacer, Motion, tickMs } from '../minigames/pivnik-winter/motion.mjs';
import { createFight, step } from '../minigames/pivnik-winter/fight.mjs';
import { ground } from '../minigames/pivnik-winter/rules.mjs';
import { spikes, startStreet, waves } from '../minigames/pivnik-winter/street.mjs';

test('early refreshes do not drop frames, and manual caps carry elapsed time', () => {
  for (const hz of [60, 90, 120]) {
    for (const rate of [0, 60, 30]) {
      const pacer = new FramePacer();
      let elapsed = 0, frames = 0, last = 0;
      for (let i = 0; i <= hz; i++) {
        const time = i * 1000 / hz + (i % 2 ? 0.8 : 0);
        const dt = pacer.advance(time, time - last, rate);
        last = time;
        if (dt === null) continue;
        frames++;
        elapsed += dt;
      }
      assert.equal(frames, (rate || hz) + 1);
      assert.ok(Math.abs(elapsed - 1000) < 1e-6);
    }
  }
});

test('street scroll is smooth between ticks without changing live positions', () => {
  const s = startStreet(createFight('hardcore'));
  s.player.x = 310;
  s.road.next = waves.length;
  const motion = new Motion(s);
  let remainder = 0, x = 0;
  for (let i = 0; i < 120; i++) {
    remainder += tickMs / 2;
    if (remainder >= tickMs) {
      motion.capture();
      step(s, { move: 1 });
      remainder -= tickMs;
    }
    const before = s.road.camera;
    const frame = motion.sample(remainder);
    if (i > 1) assert.ok(Math.abs(frame.road.camera - x - 2.6) < 1e-6);
    x = frame.road.camera;
    assert.equal(s.road.camera, before);
  }
  assert.equal(s.tick, 60);
  assert.equal(motion.sample(tickMs).road.camera, s.road.camera);
});

test('a recycled projectile and the arena transition snap to the new position', () => {
  const s = startStreet(createFight());
  const motion = new Motion(s);
  Object.assign(s.shots[0], { active: true, x: 10, y: 30, id: 1 });
  motion.capture();
  s.shots[0].x = 30;
  assert.equal(motion.sample(tickMs / 2).shots[0].x, 20);
  s.shots[0].id = 2;
  assert.equal(motion.sample(0).shots[0].x, 30);
  s.road = null;
  assert.equal(motion.sample(0), s);
  motion.capture();
  assert.equal(motion.sample(0).road, null);
});

test('ordinary street jump clears ice at full and half speed, walking still hurts', () => {
  for (const [move, distance, jump] of [[1, 55, true], [1, 195, true], [0.5, 65, true], [1, 95, false]]) {
    const s = startStreet(createFight('hardcore'));
    s.player.x = 310;
    s.road.next = waves.length;
    s.road.camera = spikes[0] - distance - s.player.x;
    let height = 0;
    for (let i = 0; i < 60; i++) {
      step(s, { move, jump: jump && !i });
      height = Math.max(height, ground - s.player.y);
    }
    assert.ok(s.road.dist > spikes[0] + 43);
    assert.equal(s.stats.damage, jump ? 0 : 1);
    assert.ok(s.player.grounded && !s.player.upper);
    if (jump) assert.ok(height > 98 && height < 99);
  }
});
