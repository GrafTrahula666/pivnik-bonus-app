import test from 'node:test';
import assert from 'node:assert/strict';
import { finalKinds } from '../minigames/pivnik-winter/final-minions.mjs';
import { createChapter, step, roofKinds } from '../minigames/pivnik-winter/rooftops.mjs';
import {
  finalBoss,
  bladeAt,
  stops,
  finalWaves,
  finalIce,
  finalFinish,
  finalHealth,
  wonBarDeposit,
  coupTicks,
  impactTick,
  revealed,
  finalStory,
  safePoint,
  inDanger,
} from '../minigames/pivnik-winter/finale.mjs';
import { finalFrames, finalPages } from '../minigames/pivnik-winter/final-scene.mjs';
import { guestIds, streets, places } from '../minigames/pivnik-winter/final-streets.mjs';
import { finalBookmarks } from '../minigames/pivnik-winter/final-save.mjs';
import { bossTarget, finishTreeStrike } from '../minigames/pivnik-winter/fight.mjs';
import { ground as G, RULES } from '../minigames/pivnik-winter/rules.mjs';
import { upper, span, streetKinds } from '../minigames/pivnik-winter/street.mjs';
const make = (phase = 0, mode = 'normal', seed = 367, id = 1) =>
  createChapter(mode, seed, phase, id, 3);

test('the 8 individual Udelnaya stops feed the arena once, with a clear finish and two tiers', () => {
  assert.equal(stops.length, 8);
  assert.equal(stops[4][0], 'Парк Сосновка');
  assert.equal(stops[4][1], 'sosnovka');
  assert.ok(finalPages(true).includes('final-sosnovka'));
  assert.ok(!finalPages(false).includes('final-sosnovka'));
  assert.equal(new Set(stops.map((z) => z[1])).size, 8);
  assert.equal(finalFinish, span * 8);
  assert.deepEqual(new Set(finalWaves.map((w) => w.kind)), new Set(Object.keys(finalKinds)));
  assert.equal(Object.keys(finalKinds).length, 8);
  assert.equal(Object.keys({ ...streetKinds, ...roofKinds, ...finalKinds }).length, 24);
  for (const zone of stops.keys()) {
    assert.ok(finalFrames[places[zone] ?? 'final-engels']);
    assert.deepEqual(
      new Set(finalWaves.filter((w) => w.zone === zone).map((w) => w.lane)),
      new Set([G, upper])
    );
  }
  assert.ok(finalIce.every(([x]) => x < finalFinish - 600));
  assert.ok(finalWaves.every((w, i) => !i || w.x > finalWaves[i - 1].x));
  const s = make(-1);
  s.road.camera = finalFinish - 788;
  s.player.x = 787;
  s.player.hp = 1;
  step(s, { move: 1 });
  assert.equal(s.road, null);
  assert.equal(s.stats.roadTicks, 1);
  assert.equal(s.player.hp, RULES.hero.normal);
  assert.equal(s.phase, 0);
  assert.equal(s.intro, RULES.intro);
  for (const group of [s.hazards, s.mobs, s.shots]) assert.ok(group.every((v) => !v.active));
});

test('all eight final enemies warn before their signature moves and use the same bounded pool', () => {
  for (const kind of Object.keys(finalKinds)) {
    const s = make(-1, 'hardcore');
    s.road.next = finalWaves.findIndex((w) => w.kind === kind);
    s.road.camera = finalWaves[s.road.next].x - 830;
    if (s.road.camera < 0) s.road.camera = 0;
    step(s, {});
    const mob = s.mobs.find((m) => m.active);
    assert.equal(mob.kind, kind);
    // Inspect just one encounter, without projectiles from the test player.
    s.road.next = finalWaves.length;
    const projectiles = new Map(),
      helpers = new Set(),
      poses = new Set();
    let warned = 0,
      act = 0,
      deepest = 0,
      braked = false,
      fast = false;
    for (let i = 0; i < 800 && mob.active && s.status === 'fight'; i++) {
      step(s, {});
      if (!mob.active) break;
      if (mob.armed && !act) warned++;
      if (mob.pose === 6 && !act) act = mob.age;
      if (mob.vx < -7) fast = true;
      if (fast && mob.x < 100 && Math.abs(mob.vx) < 4) braked = true;
      if (!mob.armed) poses.add(mob.pose);
      deepest = Math.max(deepest, mob.y - mob.baseY);
      for (const h of s.hazards) if (h.active) projectiles.set(h.id, h.kind);
      for (const m of s.mobs) if (m.active && m !== mob) helpers.add(m.id);
    }
    assert.ok(warned >= 24 && act > 0, kind);
    if (kind === 'mandarin') assert.ok(fast && braked);
    if (kind === 'wreath') assert.ok(fast);
    if (kind === 'fawn') assert.ok(deepest > 50);
    if (kind === 'mug') assert.ok(poses.has(5) && poses.has(6));
    if (kind === 'sack') assert.equal(helpers.size, 1);
    else assert.equal(helpers.size, 0);
    if (kind === 'cracker' || kind === 'candle') {
      assert.ok(projectiles.size >= 1);
      assert.deepEqual(
        new Set(projectiles.values()),
        new Set([kind === 'cracker' ? 'mint' : 'ember'])
      );
    } else assert.equal(projectiles.size, 0);
  }
});

test('each final foe has four movement, two attack and two reaction frames on the optional route sheet', async () => {
  const { readFile } = await import('node:fs/promises');
  const files = JSON.parse(
    await readFile(new URL('../minigames/pivnik-winter/art/final-foes.json', import.meta.url))
  );
  assert.equal(Object.keys(files).length, 64);
  const rects = new Set();
  for (const name of Object.keys(finalKinds)) {
    for (let i = 1; i <= 8; i++) {
      const frame = files[name + i];
      assert.equal(frame.page, 'final-foes');
      assert.ok(frame.size.every((n) => n > 0 && n < 110));
      rects.add(frame.rect.join(','));
    }
  }
  assert.equal(rects.size, 64);
});

test('the selected credits and the separate car belong to the route alone', () => {
  assert.deepEqual(guestIds, [4, 7, 8, 13, 14, 15, 17, 19, 20, 22, 23, 24, 25, 26, 28, 33, 36]);
  assert.ok(guestIds.every((n) => finalFrames['print' + n].page === 'final-album'));
  for (const key of ['final-car', 'final-arch', 'final-album', 'final-foes', 'final-engels']) {
    assert.ok(finalPages(true).includes(key));
    assert.ok(!finalPages(false).includes(key));
  }
  assert.equal(finalFrames['car-party'].page, 'final-car');
});

test('the pub, its drive-through and the guests stay on one facade across both route markers', () => {
  const calls = new Map();
  const scene = {
    sprite(key, id, x, y, depth) {
      calls.set(key, { id, x, y, depth });
    },
    shadow: { lineStyle() {}, lineBetween() {}, fillStyle() {}, fillRect() {}, fillEllipse() {} },
  };
  function sample(camera) {
    calls.clear();
    streets(scene, { road: { camera, zone: Math.floor((camera + 310) / span) } }, true);
    const facade = calls.get('frontage');
    assert.equal(facade.id, 'final-engels');
    for (const { id } of calls.values()) assert.ok(!['site-arch', 'site-pub'].includes(id));
    return facade;
  }
  const carView = sample(14540);
  assert.equal(calls.get('car').x - carView.x, 170);
  assert.ok(!calls.has('guests'));
  assert.ok(sample(7 * span - 310 - 1).x - sample(7 * span - 310 + 1).x < 1);
  for (const cam of [16360, 16960, finalFinish - 788]) {
    const wall = sample(cam),
      group = calls.get('guests');
    assert.equal(group.x - wall.x, 1045);
    assert.ok(group.y - finalFrames.spectators.size[1] > upper);
    assert.ok(group.depth > wall.depth);
  }
  const x = calls.get('frontage').x;
  // House number 55 and both pairs of columns fit in the viewport at the end.
  assert.ok(x + 344 >= 0 && x + 1284 <= 960);
  assert.ok(!calls.has('car'));
  assert.ok(![...calls.keys()].some((key) => key.startsWith('mem')));
});

test('the bookmark is local, independent by difficulty, durable and granted at the tree, not at launch', () => {
  const values = new Map();
  const storage = () => ({ getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v) });
  const save = finalBookmarks(storage);
  assert.equal(save.read('normal'), -1);
  assert.equal(save.record(make(-1)), false);
  assert.equal(save.record(make(4)), false);
  const s = make(0);
  s.stats.roadTicks = 3754;
  assert.equal(save.record(s), true);
  assert.equal(finalBookmarks(storage).read('normal'), 0);
  assert.equal(finalBookmarks(storage).read('hardcore'), -1);
  assert.equal(finalBookmarks(storage).record(make(4)), true);
  s.phase = 1;
  save.record(s);
  assert.equal(finalBookmarks(storage).read('normal'), 4);
  assert.deepEqual([...values.values()], ['4']);
  const offline = finalBookmarks(() => {
    throw Error('Storage unavailable');
  });
  assert.equal(offline.record(s), false);
  assert.equal(offline.read('normal'), 1);
  assert.equal(finalBookmarks(() => ({ getItem: () => '-20' })).read('normal'), -1);
});

test('film and skip put a jumping or distant hero on the same mark as the full intro', () => {
  for (const [mode, x, y] of [['normal', 415, upper], ['hardcore', 903, 146]]) {
    const s = make(2, mode);
    s.coup = true;
    s.intro = coupTicks;
    Object.assign(s.player, {
      x, y, upper: true, grounded: false, vy: -4, facing: -1,
      hp: 2, energy: 83, inv: 58, dashCd: 40, fireCd: 34,
    });
    const slow = structuredClone(s);
    finishTreeStrike(s);
    assert.equal(s.intro, 32);
    assert.equal(s.tick, slow.tick);
    for (const run of [s, slow]) while (run.intro) step(run, {});
    for (const key of ['x', 'y', 'vx', 'vy', 'facing', 'grounded', 'upper', 'inv', 'dashCd', 'fireCd', 'energy', 'hp'])
      assert.equal(s.player[key], slow.player[key], key);
    assert.equal(s.hp, finalHealth[2]);
    assert.equal(s.phaseTick, 0);
  }
});

test('the third tree form is interrupted exactly once without a free hit, win or early reveal', () => {
  const s = make(1);
  s.hp = 0.05;
  for (let i = 0; i < 500 && s.phase === 1; i++) step(s, {});
  assert.equal(s.phase, 2);
  assert.equal(s.status, 'fight');
  assert.equal(s.coup, true);
  assert.equal(s.intro, coupTicks);
  const hp = s.player.hp;
  const lines = new Set();
  s.player.x = 903;
  s.player.energy = 100;
  for (let i = 1; i <= coupTicks; i++) {
    step(s, { jump: true, move: 1, super: { angle: 0 }, dash: 1 });
    if (i <= impactTick) assert.equal(finalStory(s), '');
    assert.ok(!s.events.includes('throw') && !s.events.includes('hit'));
    if (finalStory(s)) lines.add(finalStory(s));
    assert.equal(s.player.energy, 100);
    assert.equal(
      s.shots.some((q) => q.active),
      false
    );
    assert.equal(!!revealed(s), i >= impactTick);
    assert.equal(s.events.includes('blast'), i === impactTick);
    assert.equal(bossTarget(s), null);
    assert.equal(s.player.hp, hp);
  }
  assert.deepEqual([...lines], ['А вам что, тоже надо?']);
  assert.ok(s.player.x < 260 && s.player.grounded && s.player.y === G);
  for (const phase of [2, 3, 4]) {
    assert.equal(s.phase, phase);
    s.hp = 0.05;
    s.player.inv = 500;
    s.player.x = 475;
    for (let i = 0; i < 500 && s.phase === phase && s.status === 'fight'; i++) step(s, {});
    assert.equal(s.status, phase === 4 ? 'win' : 'fight');
  }
  assert.equal(s.stats.phases.at(-1), 5);
});

test('the in-person deposit notice requires a full final victory at the advertised health', () => {
  const s = make(0);
  for (let phase = 0; phase <= 4; phase++) {
    assert.equal(s.phase, phase);
    assert.equal(s.hp, finalHealth[phase]);
    assert.equal(wonBarDeposit(s, false), false);
    // Accelerate the simulation while keeping the real last hit and phase transitions.
    s.hp = 0.05;
    s.player.inv = 900;
    for (let i = 0; i < 900 && s.phase === phase && s.status === 'fight'; i++) step(s, {});
  }
  assert.equal(s.status, 'win');
  assert.equal(wonBarDeposit(s, false), true);
  assert.equal(wonBarDeposit(s, true), false);
  assert.equal(wonBarDeposit({ ...s, chapter: 2 }, false), false);
  assert.equal(wonBarDeposit({ ...s, status: 'loss' }, false), false);
  assert.equal(wonBarDeposit({ ...s, phaseHealth: [32, 32, 14, 24, 34] }, false), false);
  assert.equal(wonBarDeposit({ ...s, stats: { phases: [3, 4, 5] } }, false), false);
});

test('waiting with auto fire always loses, including each individual boss practice', () => {
  for (const seed of [1, 37, 9876543])
    for (let phase = 0; phase < 5; phase++) {
      const s = make(phase, 'normal', seed);
      for (let n = 0; n < 5500 && s.status === 'fight'; n++) step(s, {});
      assert.equal(s.status, 'loss', 'phase ' + phase + ' seed ' + seed);
    }
});

test('both chain blades extend across the arena and hit only on the indicated lane in each direction', () => {
  const s = make(2, 'hardcore');
  s.intro = 0;
  s.player.x = 473;
  s.pattern = 0; // Second attack, the original outbound sweep and return.
  step(s, {});
  assert.equal(s.move, 'chains');
  for (let i = 0; i < 2; i++) {
    const t = s.tell + i * s.between;
    const launch = bladeAt(s, i, t),
      far = bladeAt(s, i, t + s.flight);
    assert.ok(launch.x - far.x > 620);
    assert.equal(launch.y, G - 42);
    assert.equal(far.y, G - 42);
    assert.equal(bladeAt(s, i, s.tell + s.chainTurn).active, false);
    const back = bladeAt(s, i, t + s.chainReturn);
    assert.equal(back.y, upper - 42);
    assert.equal(back.back, true);
    assert.equal(bladeAt(s, i, t + s.chainReturn + s.flight).x, launch.x);
    assert.equal(bladeAt(s, i, t + s.chainReturn + s.flight + 1), null);
  }
  const contacts = new Set();
  for (const tier of [upper, G]) {
    const trial = structuredClone(s);
    trial.player.y = tier;
    while (trial.clock < trial.rest) finalBoss(trial, null, (_s, cause) => contacts.add(cause));
  }
  assert.deepEqual(contacts, new Set(['Летящий клинок', 'Возврат клинка']));
});

test('every combo remains reachable on foot from either edge as the forms accelerate', () => {
  const durations = [];
  for (const phase of [2, 3, 4]) {
    const s = make(phase, 'hardcore');
    s.intro = 0;
    let flight;
    for (let n = 0; n < 12; n++) {
      s.player.x = n % 2 ? 25 : 928;
      s.player.y = n % 3 ? G : upper;
      if (n === 6 && phase === 4) s.hp = finalHealth[4] / 2;
      finalBoss(s, null, () => assert.fail('hit during warning'));
      assert.ok(s.tell >= 36);
      assert.ok(Math.abs(s.marks[0] - s.player.x) < s.tell * RULES.hero.speed);
      if (n === 0) flight = s.flight;
      if (s.move === 'double') {
        const a = safePoint(s);
        assert.equal(inDanger(s, a.x, a.lane), false);
        s.clock = s.tell + 12;
        const b = safePoint(s);
        assert.notEqual(a.lane, b.lane);
        assert.equal(inDanger(s, b.x, b.lane), false);
        assert.ok(Math.abs(a.x - b.x) < (s.echo - s.clock) * RULES.hero.speed);
      }
      s.clock = s.end;
    }
    durations.push(flight);
    if (phase === 4) durations.push(s.flight);
  }
  assert.deepEqual(durations, [36, 34, 28, 23]);
});

test('Vitalik attacks at 1.10x without shortening recovery or speeding up later forms', () => {
  assert.deepEqual(finalHealth, [32, 32, 1000, 500, 500]);
  for (const mode of ['normal', 'hardcore']) {
    const s = make(2, mode);
    s.intro = 0;
    for (const [move, ticks] of [['crossfire', 188], ['chains', 213], ['rush', 75], ['uppercut', 75]]) {
      finalBoss(s, null, () => assert.fail('hit during warning'));
      assert.equal(s.move, move);
      assert.equal(s.tell - 1, Math.round(60 / 1.1));
      assert.ok(Math.abs(s.rest - 1 - ticks / 1.1) <= 1, move);
      assert.equal(s.end - s.rest, 65);
      while (s.clock < s.rest - 1) finalBoss(s, null, () => {});
      assert.equal(s.bodyX, s.toX);
      assert.equal(s.weak, false);
      finalBoss(s, null, () => {});
      assert.equal(s.weak, true);
      s.clock = s.end;
    }
    for (const [phase, hp, expected] of [
      [3, 500, [51, 34, 9, 43, 50]],
      [4, 500, [47, 28, 8, 41, 41]],
      [4, 250, [45, 23, 7, 39, 35]],
    ]) {
      const next = make(phase, mode);
      next.intro = 0;
      next.hp = hp;
      finalBoss(next, null, () => assert.fail('hit during warning'));
      const follow = next.crossfire[1];
      assert.deepEqual(
        [next.tell, next.flight, next.between, follow.launch - follow.start, next.end - next.rest],
        expected
      );
    }
  }
});

test('practice of Stas and Boris never changes the three health bars of previous chapters', () => {
  for (let chapter = 1; chapter <= 3; chapter++) {
    const s = createChapter('normal', 37, 4, 8, chapter);
    assert.equal(s.phase, chapter === 3 ? 4 : 2);
    assert.equal((s.phaseHealth || RULES.phaseHealth).length, chapter === 3 ? 5 : 3);
  }
});
