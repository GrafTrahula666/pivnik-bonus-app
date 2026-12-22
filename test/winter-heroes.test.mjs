import test from 'node:test';
import assert from 'node:assert/strict';
import { createFight, step } from '../minigames/pivnik-winter/fight.mjs';
import { heroFor, flightAngle } from '../minigames/pivnik-winter/heroes.mjs';
import { ground, locomotionFrame, manualRay } from '../minigames/pivnik-winter/rules.mjs';

function cookie(s, dx, slot = 0) {
  const m = s.mobs[slot];
  Object.assign(m, {
    active: true,
    id: 100 + slot,
    age: 14,
    hit: 0,
    dying: 0,
    dir: -1,
    x: s.player.x + dx,
    y: ground - 25,
    hp: 3,
    r: 22,
    kind: 'cookie',
  });
  return m;
}
function ticks(s, n) {
  for (let i = 0; i < n; i++) step(s);
}
for (let id = 1; id <= 9; id++) {
  test('manual fire and super never query AI, hero ' + id, () => {
    const s = createFight('hardcore', 145, 0, id);
    assert.equal(s.player.id, id);
    ticks(s, 300);
    assert.equal(s.stats.shots, 0);
    s.player.energy = 100;
    step(s, { fire: { x: 50, y: 68, hold: 90 }, super: { angle: -2.3 } });
    ticks(s, 80);
    assert.equal(s.stats.autoQueries, 0);
    assert.equal(s.stats.shots, 1);
    assert.equal(s.stats.supers, 1);
    assert.equal(s.player.energy, 0);
  });
  test('no target during intro, motion and aim stay independent, hero ' + id, () => {
    const s = createFight('normal', 42, 0, id);
    s.player.energy = 100;
    if (![3, 7].includes(id)) {
      step(s, { super: { angle: 0 } });
      assert.equal(s.player.energy, 100);
    }
    assert.equal(s.stats.shots, 0);
    s.player.energy = 0;
    const m = cookie(s, 160);
    s.player.fireCd = 0;
    step(s, { move: -1, jump: true });
    assert.equal(s.stats.shots, 1);
    assert(s.player.vx < 0 && s.player.vy < 0);
    assert(s.shots.some((q) => q.active && q.vx > 0));
    assert.equal(s.stats.melee, 0);
    ticks(s, 15);
    assert(m.hp < 3);
    assert(s.player.energy <= heroFor(id).energy);
  });
}
for (const id of [5, 7, 8]) {
  test('two switching distances, single volley, hero ' + id, () => {
    const s = createFight('normal', 12071, 0, id),
      def = heroFor(id),
      m = cookie(s, 60);
    step(s);
    assert.equal(s.stats.melee, 1);
    assert.equal(s.stats.shots, 1);
    assert(s.shots.filter((q) => q.active).every((q) => q.kind === 'strike'));
    ticks(s, 10);
    assert.equal(s.stats.hits, id === 7 ? 2 : 1);
    assert.equal(s.stats.shots, 1);
    assert.equal(s.player.energy, def.energy * 1.55);
    assert(s.player.hp === 5);
    for (const [delta, expected] of [
      [-8, true],
      [2, false],
      [-8, false],
      [-16, true],
    ]) {
      m.hp = 10;
      m.dying = 0;
      m.y = ground - 50;
      m.x = s.player.x + def.melee + delta;
      s.player.fireCd = 0;
      step(s);
      assert.equal(s.player.close, expected);
    }
  });
  test('gesture alone selects melee even in empty space, hero ' + id, () => {
    const s = createFight('hardcore', 65, 0, id);
    step(s, { fire: { x: 130, y: 380 } });
    assert.equal(s.stats.melee, 1);
    assert(s.shots.find((q) => q.active).angle > 1.57);
    const m = cookie(s, 46);
    step(s, { fire: { x: 540, y: 376 } });
    assert.equal(s.stats.melee, 1);
    assert.equal(s.stats.shots, 2);
    assert(m.active);
  });
}
test('monk and Kirill have identical vulnerable height and dash windows', () => {
  const a = createFight('hardcore'),
    b = createFight('hardcore', 12345, 0, 9),
    frames = new Set();
  for (let i = 0; i < 165; i++) {
    const input = { move: i < 70 ? 1 : -1, jump: i === 72, dash: i === 132 ? -1 : 0 };
    step(a, input);
    step(b, input);
    for (const k of ['x', 'y', 'vy', 'inv', 'dash', 'hp', 'grounded'])
      assert.equal(a.player[k], b.player[k]);
    frames.add(locomotionFrame(b.player));
  }
  assert(b.player.grounded);
  for (let i = 1; i <= 8; i++) assert(frames.has('B' + i));
});
test('foam low arc hits raised targets to the left and right', () => {
  for (const dx of [-580, -170, 255, 620]) {
    const h = heroFor(6),
      a = flightAngle(dx, -180, h.speed, h.gravity),
      time = dx / (h.speed * Math.cos(a));
    assert(time > 0);
    assert(Math.abs(Math.sin(a) * time * h.speed + h.gravity * time * time * 0.5 + 180) < 0.01);
  }
  const s = createFight('hardcore', 70, 0, 6),
    ray = manualRay(s.player, 520, 150);
  step(s, { fire: { x: 520, y: 150 } });
  const q = s.shots.find((q) => q.active);
  const initialVy = Math.sin(ray.angle) * heroFor(6).speed;
  assert.equal(q.angle, Math.atan2(initialVy + q.gravity, q.vx));
});
test('manual disc reflects off the wall without acquiring a target', () => {
  const s = createFight('hardcore', 11, 0, 5);
  s.player.energy = 100;
  step(s, { super: { angle: 0 } });
  ticks(s, 51);
  assert.equal(s.stats.ricochets, 1);
  assert(s.shots.find((q) => q.active).vx < 0);
  assert.equal(s.stats.autoQueries, 0);
});
test('two adjacent targets take one hit each from a single strike', () => {
  const s = createFight('hardcore', 11, 0, 8);
  cookie(s, 52);
  cookie(s, 67, 1);
  step(s, { fire: { x: 245, y: 370 } });
  ticks(s, 5);
  assert.equal(s.stats.hits, 2);
  assert.equal(s.player.energy, heroFor(8).energy * 1.55);
});
