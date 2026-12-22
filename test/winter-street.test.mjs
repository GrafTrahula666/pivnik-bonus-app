import test from 'node:test';
import assert from 'node:assert/strict';
import { createFight, step, bossTarget } from '../minigames/pivnik-winter/fight.mjs';
import { ground } from '../minigames/pivnik-winter/rules.mjs';
import { balconyFrames, grannyPose, upperBalcony } from '../minigames/pivnik-winter/balcony.mjs';
import {
  startStreet,
  span,
  waves,
  upper,
  sections,
  balconyX,
  sill,
  floorAt,
  pan,
  finishX,
} from '../minigames/pivnik-winter/street.mjs';
function play(s, n, input = {}) {
  for (let i = 0; i < n; i++) step(s, input);
}
function atBalcony(mode = 'hardcore') {
  const s = startStreet(createFight(mode));
  Object.assign(s.road, {
    camera: 7 * span + 1120,
    next: waves.length,
    fire: 70,
    remaining: [0, 1],
  });
  return s;
}
test('Both lanes span every district, and movement permits dropping and jumping in place', () => {
  assert.equal(sections.length, 8);
  assert.equal(new Set(waves.map((m) => m.kind)).size, 8);
  for (let zone = 0; zone < sections.length; zone++) {
    const s = startStreet(createFight('hardcore'));
    s.road.camera = zone * span;
    s.road.next = waves.length;
    if (zone === 7) s.road.fire = 70;
    assert.equal(floorAt(s, upper), ground);
    assert.equal(bossTarget(s), null);
    step(s, { rise: true });
    play(s, 55);
    assert.equal(s.player.y, upper);
    assert(s.player.grounded);
    step(s, { jump: true });
    play(s, 40);
    assert.equal(s.player.y, upper);
    step(s, { drop: true });
    play(s, 35);
    assert.equal(s.player.y, ground);
    step(s, { jump: true });
    play(s, 48);
    assert.equal(s.player.y, ground);
  }
  for (let x = 0; x < finishX - 788; x++) assert(pan(x + 1) >= pan(x) && pan(x + 1) - pan(x) < 1);
});
test('A missed enemy returns and cannot unlock Shrimp Pub by going offscreen', () => {
  const s = startStreet(createFight('hardcore'));
  Object.assign(s.road, { camera: span * 6 + 1080, next: waves.findIndex((w) => w.zone === 6) });
  step(s, { move: 1 });
  s.mobs[0].x = -100;
  step(s, { move: 1 });
  assert(s.mobs[0].active && s.mobs[0].x > 900);
  assert.equal(s.road.remaining[0], 7);
  assert.equal(s.road.fire, 0);
  assert.equal(s.road.camera, span * 6 + 1080);
});
test('The egg warns first, damages a stationary player on either lane and can be dodged', () => {
  for (const y of [ground, upper]) {
    const s = atBalcony();
    s.player.y = y;
    s.player.upper = y === upper;
    step(s);
    assert(s.events.includes('shout'));
    play(s, 31);
    assert(!s.hazards.some((h) => h.active));
    step(s);
    assert(s.hazards.some((h) => h.active && h.kind === 'egg'));
    const dodge = structuredClone(s);
    play(s, 55);
    assert.equal(s.stats.damage, 1);
    assert.equal(s.lastHit, 'Яйцо с балкона');
    play(dodge, 55, { move: 1 });
    assert.equal(dodge.stats.damage, 0);
  }
});
test('Granny sits at the top railing in the original street panorama on tall and wide screens', () => {
  const s = atBalcony();
  const railingCenter = 8200 + (984 * 1642) / 1536 - pan(s.road.camera);
  assert.ok(Math.abs(railingCenter - balconyX(s.road)) < 1);
  for (const [width, height] of [[960, 540], [956, 440], [844, 390], [960, 360]]) {
    const { top, panelHeight, rail, size, center } = upperBalcony(width, height);
    assert.ok(rail - size >= 270 - (480 * height) / width - 0.001);
    assert.ok(Math.abs((rail - top) / panelHeight - 63 / 512) < 1e-6);
    const shot = atBalcony();
    shot.road.remaining[1] = 0;
    step(shot);
    step(shot, { fire: { x: balconyX(shot.road), y: center } });
    play(shot, 65);
    assert.ok(shot.road.blast > 0);
  }
});

test('Granny releases the egg on the throwing pose', () => {
  const s = atBalcony();
  play(s, 32);
  assert.equal(grannyPose(s.road.grannyAge, false), 6);
  assert.ok(!s.hazards.some((h) => h.active && h.kind === 'egg'));
  step(s);
  assert.equal(grannyPose(s.road.grannyAge, false), 7);
  assert.ok(s.hazards.some((h) => h.active && h.kind === 'egg'));
  assert.equal(grannyPose(s.road.grannyAge, true), 8);
  for (let age = 0; age < 93; age++)
    assert.ok(balconyFrames['shout' + grannyPose(age, false)]);
});
test('The balcony requires the final kill, then a fresh aimed manual hit in hardcore', () => {
  const s = atBalcony(),
    fire = { x: balconyX(s.road), y: sill - 29 };
  step(s, { fire });
  play(s, 45);
  assert.equal(s.road.blast, 0);
  s.road.remaining[1] = 0;
  play(s, 35);
  assert(s.road.ready);
  assert.equal(s.road.blast, 0);
  step(s, { fire: { x: 10, y: 180 } });
  play(s, 40);
  assert.equal(s.road.blast, 0);
  step(s, { fire });
  play(s, 53);
  assert(s.road.blast > 0);
  assert(!s.road.ready);
  assert.equal(s.stats.autoQueries, 0);
});
test('One normal route clears both pubs, shows the fall and reaches the Snowman with fresh health', () => {
  const s = startStreet(createFight('normal', 12071));
  const seen = new Set();
  let pub = 0,
    flat = 0;
  for (let t = 0; t < 4500 && s.road; t++) {
    const r = s.road;
    seen.add(r.zone);
    // Isolate progression from damage and challenge tuning.
    s.player.inv = 2;
    step(s, { move: 1, rise: t === 50, drop: t === 800 });
    if (r.fire === 1) {
      assert.equal(r.remaining[0], 0);
      pub++;
    }
    if (r.blast === 1) {
      assert.equal(r.remaining[1], 0);
      flat++;
    }
    if (!s.road) assert(r.blast > 113);
  }
  assert.equal(seen.size, 8);
  assert.equal(pub, 1);
  assert.equal(flat, 1);
  assert(!s.road && s.intro > 0);
  assert(s.stats.roadTicks > 0);
  assert.equal(s.player.hp, 5);
  assert.equal(s.player.y, ground);
  assert(!s.player.upper);
  for (const pool of [s.hazards, s.shots, s.mobs]) assert(pool.every((x) => !x.active));
});
