import test from 'node:test';
import assert from 'node:assert/strict';
import { Controls, directionPoint } from '../minigames/pivnik-winter/input.mjs';
import { createFight } from '../minigames/pivnik-winter/fight.mjs';
import { manualRay, RULES } from '../minigames/pivnik-winter/rules.mjs';

function stick() {
  const pad = Object.assign(Object.create(Controls.prototype), {
    knob: { style: {} },
    keys: new Set(),
    edges: {},
  });
  const held = { radius: 56, zone: 0, vertical: 0, flick: 0, flickAt: 0 };
  return (x, y, time = 0) => {
    pad.updateStick(held, x, y, time);
    return pad.sample();
  };
}

test('stick allows diagonal running and a single tier change per vertical gesture', () => {
  const point = stick();
  assert.deepEqual(point(5, -5), { move: 0 });
  assert.deepEqual(point(42, -40), { move: 1, rise: true });
  assert.deepEqual(point(42, -32), { move: 1 });
  assert.deepEqual(point(42, -40), { move: 1 });
  assert.deepEqual(point(42, 0), { move: 1 });
  assert.deepEqual(point(42, -40), { move: 1, rise: true });
  assert.deepEqual(point(-42, 40), { move: -1, drop: true });
  assert.deepEqual(point(-42, 40), { move: -1 });
  assert.deepEqual(point(0, 0), { move: 0 });
  assert.deepEqual(point(6, -38), { move: 0, rise: true });
});

test('long sideways swipes ignore thumb drift and only a second flick can dash', () => {
  const point = stick();
  assert.deepEqual(point(150, 36, 0), { move: 1 });
  assert.deepEqual(point(140, -34, 40), { move: 1 });
  assert.deepEqual(point(0, 0, 100), { move: 0 });
  assert.deepEqual(point(40, 0, 180), { move: 1, dash: 1 });
  assert.deepEqual(point(40, 0, 190), { move: 1 });
  assert.deepEqual(point(0, 0, 200), { move: 0 });
  assert.deepEqual(point(-40, 0, 210), { move: -1 });
  assert.deepEqual(point(0, 0, 250), { move: 0 });
  assert.deepEqual(point(-40, 0, 600), { move: -1 });
});

test('fire pad preserves the chosen direction and replay bounds even at the walls', () => {
  for (let hero = 1; hero <= 9; hero++) {
    const p = createFight('hardcore', 17, 0, hero).player;
    for (p.x of [25, 75, 480, 905, 928]) {
      for (let i = 0; i < 16; i++) {
        const angle = (i * Math.PI) / 8;
        const { x, y } = directionPoint(p, angle);
        assert.ok(x >= 0 && x <= RULES.width && y >= 0 && y <= RULES.height);
        const ray = manualRay(p, x, y);
        assert.ok(
          Math.cos(ray.angle - angle) > 0.999,
          'aim changed for hero ' + hero + ' at ' + p.x + ' dir ' + i
        );
      }
    }
  }
});
