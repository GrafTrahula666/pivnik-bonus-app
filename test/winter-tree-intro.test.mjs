import test from 'node:test';
import assert from 'node:assert/strict';
import { createChapter, step } from '../minigames/pivnik-winter/rooftops.mjs';
import { upper } from '../minigames/pivnik-winter/street.mjs';
import { finalFinish, coupTicks, impactTick } from '../minigames/pivnik-winter/finale.mjs';
import { ground as G, RULES } from '../minigames/pivnik-winter/rules.mjs';
import {
  drawFinal,
  drawSquareFirPreview,
  finalFrames,
  finalPages,
} from '../minigames/pivnik-winter/final-scene.mjs';

function render(s, simple = false, calm = false) {
  const sprites = new Map(),
    lights = [];
  const g = {
    lineStyle() {},
    lineBetween() {},
    strokeCircle() {},
    fillRect() {},
    fillTriangle() {},
    fillEllipse() {},
    fillStyle(color, alpha) {
      assert.ok(alpha >= 0 && alpha <= 1);
    },
    fillCircle(x, y, radius) {
      lights.push([x, y, radius]);
    },
  };
  const scene = {
    front: g,
    marks: g,
    shadow: g,
    chains: g,
    snow: g,
    sprite(key, id, x, y, z, size = 1, angle = 0, alpha = 1) {
      const item = { id, x, y, z, size, angle, alpha };
      sprites.set(key, item);
      if (key !== 'transformed' && key !== 'treeBoss') return;
      return {
        setCrop(...crop) {
          item.crop = crop;
        },
      };
    },
  };
  drawFinal(scene, s, s.tick, simple, calm, 0);
  return { sprites, lights };
}

function arrive() {
  const s = createChapter('normal', 123, -1, 1, 3);
  s.road.camera = finalFinish - 788;
  s.player.x = 787;
  step(s, { move: 1 });
  assert.equal(s.road, null);
  return s;
}

test('the decorated tree wakes inside the existing arena intro, before the first attack', () => {
  const s = arrive(),
    before = structuredClone(s);
  const first = render(s);
  assert.deepEqual(s, before);
  assert.equal(first.sprites.get('festiveFir').y, G);
  assert.ok(!first.sprites.has('treeBoss'));
  assert.ok(first.lights.length > render(s, true).lights.length);
  const quiet = render(s, false, true);
  for (let i = 1; i <= RULES.intro; i++) {
    step(s, {});
    assert.equal(s.intro, RULES.intro - i);
    const frame = render(s);
    if (i === 20) {
      assert.notDeepEqual(frame.lights, first.lights);
      assert.deepEqual(render(s, false, true).lights, quiet.lights);
    }
    if (i === 67) {
      for (const calm of [false, true]) {
        const reduced = render(s, true, calm);
        assert.ok(reduced.sprites.get('treeBoss').alpha > 0);
        assert.ok(reduced.sprites.get('festiveFir').alpha < 1);
      }
    }
    const tree = frame.sprites.get('festiveFir');
    const boss = frame.sprites.get('treeBoss');
    assert.ok((tree?.alpha || 0) + (boss?.alpha || 0) >= 0.99);
    if (boss) assert.equal(boss.x, s.bodyX);
    if (i === RULES.intro) {
      assert.equal(tree, undefined);
      assert.equal(boss.id, 'fir0');
      assert.equal(boss.y, G);
    }
  }
  step(s, {});
  assert.equal(s.move, 'baubles');
  assert.equal(s.clock, 1);
});

test('checkpoints and the later interruption never need the dormant portrait', () => {
  assert.ok(finalPages(true).includes('final-fir'));
  assert.ok(!finalPages(false).includes('final-fir'));
  for (const route of [true, false]) assert.ok(finalPages(route).includes('final-square'));
  const saved = createChapter('normal', 123, 0, 1, 3);
  const { sprites } = render(saved);
  assert.ok(!sprites.has('festiveFir'));
  assert.equal(sprites.get('treeBoss').id, 'fir0');
  const s = arrive();
  Object.assign(s, { phase: 2, coup: true, intro: coupTicks });
  const interruption = render(s);
  assert.equal(interruption.sprites.get('transformed').id, 'fir2');
  assert.ok(!interruption.sprites.has('festiveFir'));
});

test('location 09 shows the same single tree, rooted at the arena floor and clear of phone crops', () => {
  const image = {},
    draws = [];
  drawSquareFirPreview(
    {
      save() {},
      restore() {},
      beginPath() {},
      ellipse() {},
      moveTo() {},
      lineTo() {},
      fill() {},
      drawImage(...args) {
        draws.push(args);
      },
    },
    image
  );
  const [w, h] = finalFrames.festiveFir.size;
  const tree = render(arrive()).sprites.get('festiveFir');
  assert.deepEqual(draws, [[image, tree.x - w / 2, tree.y - h, w, h]]);
  assert.ok(tree.y - h >= (RULES.height - 360) / 2);
  assert.ok(tree.x + w / 2 < RULES.width);
});

test('the living crown rocks independently, while the low-motion pose and roots stay still', () => {
  for (const phase of [0, 1]) {
    const s = createChapter('normal', 123, phase, 1, 3);
    Object.assign(s, { intro: 0, tick: 8, clock: 0 });
    const still = render(s, false, true);
    const first = render(s);
    assert.ok(first.lights.length > render(s, true).lights.length);
    assert.ok(!still.sprites.has('firStar'));
    assert.equal(still.sprites.get('treeBoss').crop, undefined);
    const tilt = ({ sprites }) => sprites.get('firStar').angle - sprites.get('treeBoss').angle;
    const body = first.sprites.get('treeBoss');
    const [, , w, h] = finalFrames[body.id].rect;
    assert.equal(body.x, s.bodyX);
    assert.equal(body.y, G);
    assert.equal(body.crop[2], w);
    assert.equal(body.crop[1] + body.crop[3], h);
    s.tick = 28;
    const next = render(s);
    assert.notEqual(tilt(first), tilt(next));
    assert.notDeepEqual(first.lights, next.lights);
    assert.deepEqual(still, render(s, false, true));
  }
});

test('one strike splits fir2 into precisely its two adjacent atlas regions', () => {
  const s = createChapter('normal', 123, 2, 1, 3);
  const at = (t) => {
    Object.assign(s, { phase: 2, coup: true, intro: coupTicks - t, tick: t });
    return render(s).sprites;
  };
  const walk = at(75);
  assert.ok(walk.has('march0'));
  assert.ok(!walk.has('passer'));
  assert.ok(!finalPages(false).includes('actor8'));
  const brace = at(impactTick - 14);
  const last = at(impactTick - 1);
  assert.equal(last.get('transformed').id, 'fir2');
  assert.ok(brace.has('firStar') && last.has('firStar'));
  assert.ok(brace.get('transformed').angle > 0.02);
  assert.ok(Math.abs(last.get('transformed').angle) < 0.002);
  const struck = at(impactTick);
  assert.ok(!struck.has('transformed'));
  assert.ok(!struck.has('firStar') && !struck.has('firSpark'));
  assert.equal(struck.get('entrance').id, 'giant3');
  const left = struck.get('fallenFir0'),
    right = struck.get('fallenFir1');
  assert.equal(left.x, right.x);
  assert.equal(left.y, right.y);
  const a = finalFrames[left.id],
    b = finalFrames[right.id],
    whole = finalFrames.fir2;
  for (const f of [a, b]) {
    assert.equal(f.page, whole.page);
    assert.equal(f.rect[1], whole.rect[1]);
    assert.equal(f.rect[3], whole.rect[3]);
  }
  assert.equal(a.rect[0], whole.rect[0]);
  assert.equal(a.rect[0] + a.rect[2], b.rect[0]);
  assert.equal(a.rect[2] + b.rect[2], whole.rect[2]);
  const fall = at(impactTick + 36);
  assert.ok(fall.get('fallenFir0').angle < 0);
  assert.ok(fall.get('fallenFir1').angle > 0);
});

test('both broken halves stay behind the fighters and clear of the upper tier through victory', () => {
  const keys = ['fallenFir0', 'fallenFir1'];
  const halves = (s, simple = false, calm = false) => {
    const { sprites } = render(s, simple, calm);
    assert.ok(!sprites.has('transformed'));
    return keys.map((k) => sprites.get(k));
  };
  const s = createChapter('normal', 123, 2, 1, 3);
  Object.assign(s, { coup: true, intro: 1 });
  const fallen = halves(s);
  for (const part of fallen) {
    assert.ok(part.z < 0 && part.alpha > 0.5);
    assert.ok(part.y > upper && part.y < G);
    assert.ok(Math.abs(part.angle) > 1.4);
  }
  for (const phase of [2, 3, 4]) {
    const practice = createChapter('hardcore', 123, phase, 1, 3);
    assert.deepEqual(halves(practice, true, true), fallen);
    practice.intro = 0;
    step(practice, {});
    assert.deepEqual(halves(practice), fallen);
    if (phase === 4) {
      practice.status = 'win';
      assert.deepEqual(halves(practice), fallen);
    }
  }
});
