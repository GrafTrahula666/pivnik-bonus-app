import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFight,
  bossTarget,
  canChain,
  step as tick,
} from '../minigames/pivnik-winter/fight.mjs';
import {
  createChapter,
  step,
  roofKinds,
  roofWaves,
  roofFinish,
  roofSections,
  frostHealth,
  storyLine,
} from '../minigames/pivnik-winter/rooftops.mjs';
import { upper, span } from '../minigames/pivnik-winter/street.mjs';
import { ground, RULES } from '../minigames/pivnik-winter/rules.mjs';
import { recordTick } from '../minigames/pivnik-winter/reward.mjs';
import { drawRoofs, registerFloors } from '../minigames/pivnik-winter/roof-scene.mjs';
import { Motion, tickMs } from '../minigames/pivnik-winter/motion.mjs';

const cast = { super: { angle: -Math.PI / 2 } };
const run = (s, n, input = {}) => {
  for (let i = 0; i < n; i++) step(s, input);
};
const begin = (phase = 0, mode = 'normal', hero = 1) => createChapter(mode, 226, phase, hero, 2);

test('one tap casts the usual super, second release within 20 ticks adds just one polar wave', () => {
  for (const chapter of [1, 2])
    for (let hero = 1; hero <= 9; hero++) {
      const s = createChapter('hardcore', 17, 0, hero, chapter);
      s.player.energy = 100;
      step(s, cast);
      assert.equal(s.stats.supers, 1);
      assert.equal(s.stats.rifts, 0);
      run(s, 19);
      assert.equal(canChain(s), true);
      step(s, cast);
      assert.equal(s.stats.rifts, 1);
      assert.equal(s.orbit.age, 21);
      assert.equal(s.player.energy, 0);
      assert.equal(canChain(s), false);
      step(s, cast);
      assert.equal(s.stats.rifts, 1);
      assert.equal(s.stats.autoQueries, 0);
      assert.equal(s.shots.filter((q) => q.active && q.art === 'rift').length, 1);
    }
});

test('no free wave with empty energy, a late tap or a legacy replay', () => {
  for (const version of [3, 4]) {
    const s = createFight('hardcore');
    s.version = version;
    tick(s, cast);
    assert.equal(s.orbit, null);
    s.player.energy = 100;
    tick(s, cast);
    run(s, version === 3 ? 5 : 20);
    tick(s, cast);
    assert.equal(s.stats.rifts, 0);
  }
  const proof = { last: 0, ticks: 0, controls: [] };
  for (const a of [cast, {}, cast]) recordTick(proof, { ...a, move: 0 });
  assert.deepEqual(
    proof.controls.map((row) => [row[0], row[2]]),
    [
      [0, 8],
      [2, 8],
    ]
  );
});

test('wave intercepts moving shots locally without destroying ground hazards or charging itself', () => {
  const s = createFight('hardcore');
  s.player.energy = 100;
  tick(s, cast);
  for (const [i, kind] of ['snow', 'spike', 'wave'].entries())
    Object.assign(s.hazards[i], {
      kind,
      active: true,
      age: 0,
      x: i === 2 ? 858 : 290,
      y: 378,
      r: 9,
      vx: -1,
      vy: 0,
      life: 100,
    });
  tick(s, cast);
  run(s, 5);
  assert.equal(s.hazards[0].active, false);
  assert.equal(s.hazards[1].active, true);
  assert.equal(s.hazards[2].active, true);
  assert.equal(s.player.energy, 0);
});

test('roof waves introduce eight original enemies and one elite at a time', () => {
  assert.equal(roofSections.length * span, roofFinish);
  assert.equal(Object.keys(roofKinds).length, 8);
  assert.deepEqual(new Set(roofWaves.map((w) => w.kind)), new Set(Object.keys(roofKinds)));
  const seen = new Set(),
    areas = new Set();
  const s = begin(-1);
  for (let i = 0; s.road && i < 4000; i++) {
    s.player.inv = 2;
    step(s, { move: 1 });
    if (!s.road) break;
    areas.add(s.road.zone);
    const live = s.mobs.filter((m) => m.active);
    for (const m of live) seen.add(m.kind);
    if (live.some((m) => ['stag', 'golem'].includes(m.kind))) assert.equal(live.length, 1);
  }
  assert.equal(areas.size, roofSections.length);
  assert.equal(seen.size, 8);
  assert.equal(s.road, null);
  assert.equal(s.player.hp, RULES.hero.normal);
  assert.equal(s.hp, frostHealth[0]);
  assert.equal(s.phase, 0);
});

test('both floors are reachable during the run, all boss phases and practice', () => {
  for (const phase of [-1, 0, 1, 2]) {
    const s = begin(phase, 'hardcore');
    step(s, { rise: true });
    run(s, 51);
    assert.equal(s.player.y, upper);
    assert.ok(s.player.grounded);
    step(s, { drop: true });
    run(s, 34);
    assert.equal(s.player.y, ground);
    assert.equal(s.stats.autoQueries, 0);
  }
});

test('sleigh is the only airborne boss target and aim leads it while retreating', () => {
  const s = begin();
  assert.equal(bossTarget(s), null);
  run(s, RULES.intro + 102);
  assert.ok(bossTarget(s)?.air);
  s.player.x = 465;
  s.player.fireCd = 0;
  step(s, { move: -1 });
  assert.equal(s.player.facing, -1);
  assert.ok(s.player.angle < 0 && Math.cos(s.player.angle) > 0);
  assert.equal(s.aimLock, -1);
  const manual = begin(0, 'hardcore');
  run(manual, RULES.intro + 145);
  const target = bossTarget(manual);
  manual.player.x = target.x + 30;
  step(manual, { fire: { x: target.x - 55, y: target.y, hold: 0 } });
  run(manual, 19);
  assert.equal(manual.stats.autoQueries, 0);
  assert.ok(manual.stats.airHits > 0);
});

test('presents have a visible fuse before dealing damage on their telegraphed lane', () => {
  const s = begin(0, 'hardcore');
  run(s, RULES.intro + 77);
  const parcel = s.hazards.find((h) => h.active && h.kind === 'parcel');
  assert.ok(parcel);
  run(s, 79);
  assert.equal(parcel.age, 80);
  assert.equal(parcel.x, parcel.mark);
  assert.equal(s.stats.damage, 0);
  step(s);
  assert.equal(s.lastHit, 'Взрыв подарка');
  assert.equal(s.stats.damage, 1);
});

test('cannon alternates direct and lobbed attacks, exposing the boss while reloading', () => {
  const s = begin(1, 'hardcore');
  run(s, RULES.intro + 61);
  assert.equal(bossTarget(s), null);
  assert.ok(s.hazards.some((h) => h.active && h.kind === 'mint' && h.vy === 0));
  run(s, 34);
  assert.ok(s.weak && bossTarget(s));
  run(s, 162);
  assert.equal(s.move, 'lob');
  assert.equal(s.hazards.filter((h) => h.active && h.gravity > 0).length, 2);
});

test('a player following the marked storm corridor takes no blizzard hit on either tier', () => {
  for (const up of [false, true]) {
    const s = begin(2, 'hardcore');
    s.intro = 0;
    s.pattern = 0;
    s.clock = s.end;
    if (up) step(s, { rise: true });
    else step(s);
    assert.equal(s.move, 'blizzard');
    assert.match(storyLine(s), /руну/);
    const exposed = structuredClone(s);
    run(exposed, 93);
    assert.equal(exposed.stats.damage, 1);
    for (let i = 0; i < 122; i++)
      step(s, {
        move: Math.abs(s.player.x - s.marks[0]) > 4 ? Math.sign(s.marks[0] - s.player.x) : 0,
      });
    assert.equal(s.stats.damage, 0);
    assert.equal(s.player.y, up ? upper : ground);
  }
});

test('sampling at 30 or 60 fps leaves the fixed-step encounters identical', () => {
  const a = begin(-1),
    b = begin(-1);
  const ma = new Motion(a),
    mb = new Motion(b);
  for (let t = 0; t < 520; t++) {
    const input = { move: 1, rise: t === 75, drop: t === 203 };
    ma.capture();
    mb.capture();
    step(a, input);
    step(b, input);
    ma.sample(tickMs * 0.77);
    if (t % 2) mb.sample(tickMs * 0.25);
  }
  assert.deepEqual(a, b);
});

function sceneryAt(distance, tick = 2016) {
  const calls = new Map();
  const scene = {
    shadow: {
      fillStyle() {},
      fillRoundedRect() {},
      lineStyle() {},
      strokeRoundedRect() {},
      fillEllipse() {},
    },
    sprite(name, frame, x, y, depth) {
      const item = {
        frame: frame === 'roof-yard2' ? { width: 1260, height: 514 } : frame,
        depth,
        x,
        y,
        setDisplaySize(w, h) {
          this.w = w;
          this.h = h;
          return this;
        },
        setCrop(x, y, width, height) {
          this.crop = { x, y, width, height };
          return this;
        },
        setY(val) {
          this.y = val;
          return this;
        },
      };
      calls.set(name, item);
      return item;
    },
  };
  drawRoofs(
    scene,
    { road: { camera: distance - 310, zone: Math.floor(distance / span) } },
    tick,
    true
  );
  return calls;
}

test('chapter two keeps the DJ, rider and wedding banner clear of the upper platform', () => {
  for (const [zone, bottom] of [[1, 0.63], [2, 0.60], [3, 0.58]]) {
    const calls = sceneryAt(zone * span + 1000);
    const bg = calls.get('roof-bg' + zone);
    assert.ok(bg.y + bg.h * bottom < upper - 2);
    if (zone === 1) assert.equal(bg.frame, 'roof-clinic');
    if (zone === 2) {
      assert.ok(bg.y + bg.h * 0.85 < calls.get('roof-floor2').y);
      assert.ok(bg.x + bg.w * 0.35 > 350);
    }
  }
});

test('the chimney pair is in frame throughout the rooftop line', () => {
  const s = begin(-1);
  s.road.zone = 6;
  for (let x = 0; x < span; x += 10) {
    s.road.dist = 6 * span + x;
    if (x <= 1040 || x >= 1910) {
      assert.equal(storyLine(s), '');
      continue;
    }
    assert.match(storyLine(s), /Кирилл и Виталик.*сидим, курим/);
    const roof = sceneryAt(s.road.dist).get('roof-bg6');
    assert.ok(roof.x + 0.846 * roof.w > 640 && roof.x + 0.955 * roof.w < 960);
  }
});

test('the floor extends behind the lower lane and the bar counter carries the upper lane', () => {
  for (let zone = 1; zone <= 4; zone++) {
    const calls = sceneryAt(zone * span + 1100);
    const floor = calls.get('roof-floor' + zone);
    assert.ok(floor.y < ground - 40 && floor.y + floor.h >= 540);
    assert.ok(floor.x <= 0 && floor.x + floor.w >= 960);
    if (zone === 4) {
      const counter = calls.get('counter');
      assert.ok(counter.y <= upper && counter.y + counter.h > upper);
      assert.equal(calls.get('trio').y, counter.y);
      assert.equal(calls.get('trio').frame, 'cameo7');
      assert.equal(calls.get('guest').frame.startsWith('kara'), true);
      assert.ok(calls.has('runners') && !calls.has('sip'));
      assert.ok(![...calls.keys()].some((k) => k.startsWith('bridge') && calls.get(k).x < 960));
    }
  }
  for (const [w, h] of [
    [1000, 563],
    [1280, 720],
  ]) {
    const frames = { 'roof-pivnik': { rect: [0, 0, w, h] } };
    registerFloors('roof-pivnik', frames);
    for (const {
      rect: [x, y, width, height],
    } of Object.values(frames)) {
      assert.ok(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= w && y + height <= h);
    }
    assert.equal(frames.counter.rect[1], Math.round(0.535 * h));
  }
});

test('both paths stay supported across doorways', () => {
  for (const boundary of [4, 5]) {
    for (let d = span * boundary - 480; d < span * boundary + 480; d += 11) {
      const calls = sceneryAt(d);
      const surfaces = [...calls.entries()]
        .filter(([name]) => name.startsWith('bridge') || name === 'counter')
        .map(([name, item]) => {
          const left = name === 'counter' ? item.x : item.x - item.w / 2;
          return [left, left + item.w];
        })
        .sort(([x], [y]) => x - y);
      let end = 0;
      for (const [l, r] of surfaces) {
        if (l >= 960) continue;
        assert.ok(l <= end + 1, 'gap at ' + d);
        end = Math.max(end, r);
      }
      assert.ok(end >= 960);
    }
  }
});

test('the courtyard rail passes behind the seated couple on the right', () => {
  for (const d of [310, 1200, span - 480, span + 80]) {
    const calls = sceneryAt(d);
    const yard = calls.get('roof-bg0');
    const rail = [...calls.entries()].find(([name]) => name.startsWith('bridge'))[1];
    assert.equal(rail.frame, 'iron');
    assert.equal(rail.y, upper - 2);
    assert.ok(yard.depth < rail.depth);
    assert.ok(yard.x + (yard.w * 1385) / 1964 > 640);
    const item = calls.get('bench');
    assert.equal(item.x, yard.x);
    assert.equal(item.w, yard.w);
    assert.ok(item.depth > rail.depth);
    const { x, y, width, height } = item.crop;
    const centre = (1445 * item.frame.width) / 1964;
    assert.ok(x < centre && x + width > centre);
    assert.ok((y * yard.h) / item.frame.height < rail.y);
    assert.ok(((y + height) * yard.h) / item.frame.height > rail.y + rail.h);
    const next = calls.get('roof-bg1');
    if (next) assert.ok(item.depth < next.depth);
  }
  assert.equal(sceneryAt(span + 480).has('bench'), false);
});
