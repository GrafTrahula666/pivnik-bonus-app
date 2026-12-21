import test from 'node:test';
import assert from 'node:assert/strict';
import { createFight, step, bossTarget } from '../minigames/pivnik-winter/fight.mjs';
import { RULES as R, ground, shotOrigin } from '../minigames/pivnik-winter/rules.mjs';

test('hardcore remains manual through holds, adjacent releases, cancel and retry', () => {
  const s = createFight('hardcore', 17);
  for (let t = 0; t < 300; t++) step(s);
  assert.equal(s.stats.shots, 0);
  assert.equal(s.stats.autoQueries, 0);
  const fire = { x: 22, y: 90, hold: 300 };
  step(s, { fire });
  assert.equal(s.stats.shots, 1);
  const q = s.shots.find((q) => q.active);
  assert(q.vx < 0 && q.vy < 0);
  assert.equal(q.power, 2.7);
  const m = shotOrigin(s.player, q.angle);
  assert(Math.abs(Math.atan2(fire.y - m.y, fire.x - m.x) - q.angle) < 0.00001);
  step(s, { fire: { x: 930, y: 10 }, extraFire: [{ x: 930, y: 525 }] });
  assert.equal(s.stats.shots, 3);
  for (let i = 0; i < 60; i++) step(s);
  assert.equal(s.stats.shots, 3);
  assert.equal(s.stats.autoQueries, 0);
  assert.equal(createFight('hardcore', 17).stats.shots, 0);
});
test('a manual super can miss all six projectiles, and never invokes target selection', () => {
  const s = createFight('hardcore', 3);
  s.player.energy = 100;
  const launched = new Set();
  for (let i = 0; i < 52; i++) {
    step(s, i ? {} : { super: { angle: -Math.PI * 0.73 } });
    for (const q of s.shots)
      if (q.active && q.orb) {
        launched.add(q.id);
        assert(q.vx < 0 && q.vy < 0);
      }
  }
  assert.equal(launched.size, 6);
  assert.equal(s.stats.hits, 0);
  assert.equal(s.stats.autoQueries, 0);
  assert.equal(s.player.energy, 0);
  assert.equal(s.stats.supers, 1);
});
test('normal waits for a vulnerable target and preserves a projectile’s launch vector', () => {
  const s = createFight('normal', 7);
  while (s.tick < 145) step(s);
  assert.equal(bossTarget(s), null);
  assert.equal(s.stats.shots, 0);
  while (!s.shots.some((q) => q.active) && s.tick < 400) step(s);
  const q = s.shots.find((q) => q.active),
    v = [q.vx, q.vy];
  step(s, { jump: true, move: -1 });
  assert.deepEqual([q.vx, q.vy], v);
});
test('dash, jump buffer and immunity recover on simulation ticks', () => {
  const s = createFight('hardcore', 29);
  step(s, { dash: -1 });
  assert.equal(s.stats.dashes, 1);
  assert.equal(s.player.dashCd, R.hero.dashCooldown);
  assert.equal(s.player.inv, R.hero.dashShield);
  const x = s.player.x;
  step(s, { dash: -1 });
  assert(s.player.x < x);
  assert.equal(s.stats.dashes, 1);
  s.player.grounded = false;
  s.player.coyote = 0;
  s.player.y = ground - 1;
  s.player.vy = 2;
  step(s, { jump: true });
  step(s);
  assert(s.player.y < ground && s.player.vy < 0);
  assert.equal(s.stats.jumps, 1);
});
test('every third hit can cross one mob, ordinary projectiles cannot hit it twice', () => {
  const s = createFight('hardcore', 7);
  s.intro = 0;
  s.phase = 1;
  s.stats.hits = 2;
  Object.assign(s.mobs[0], {
    id: 44,
    active: true,
    kind: 'cookie',
    age: 20,
    x: 223,
    y: ground - 25,
    hp: 3,
    r: 20,
    dir: -1,
    vx: 0,
    vy: 0,
    hit: 0,
    dying: 0,
  });
  step(s, { fire: { x: s.mobs[0].x, y: s.mobs[0].y } });
  for (let i = 0; i < 6; i++) step(s);
  assert.equal(s.mobs[0].hp, 2);
  assert.equal(s.stats.hits, 3);
  const q = s.shots.find((o) => o.skip === 44);
  assert(q?.pierced);
});
