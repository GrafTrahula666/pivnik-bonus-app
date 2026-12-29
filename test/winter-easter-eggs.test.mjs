import test from 'node:test';
import assert from 'node:assert/strict';
import { createChapter } from '../minigames/pivnik-winter/rooftops.mjs';
import { finalFrames, finalPages } from '../minigames/pivnik-winter/final-scene.mjs';
import { streets, places, plateNumber } from '../minigames/pivnik-winter/final-streets.mjs';
import { finalSections } from '../minigames/pivnik-winter/finale.mjs';
import { span } from '../minigames/pivnik-winter/street.mjs';
import { heroes } from '../minigames/pivnik-winter/heroes.mjs';
function draw(camera, id = 1, mode = 'normal', simple = false, tick = 1931) {
  const shots = new Map();
  const scene = {
    sprite(key, frame, x, y, z, k, a, alpha, flip) {
      shots.set(key, { frame, x, y, z, flip });
    },
    shadow: { fillStyle() {}, fillEllipse() {}, lineBetween() {}, lineStyle() {}, fillRect() {} },
  };
  const s = createChapter(mode, 445566, -1, id, 3);
  s.road.camera = camera;
  s.road.zone = Math.floor((camera + 310) / span);
  s.tick = tick;
  streets(scene, s, simple);
  return shots;
}
test('Pivnik Fest leaves the selected performer off-stage for all heroes and both modes', () => {
  const cast = [4, 9, 2, 7];
  assert.deepEqual(
    cast.map((i) => heroes[i].name),
    ['Христина', 'Дима', 'Аня', 'Даша']
  );
  for (const id of heroes.keys()) {
    if (!id) continue;
    for (const mode of ['normal', 'hardcore']) {
      const shots = draw(12240, id, mode, mode === 'hardcore');
      assert.deepEqual(
        [...shots.keys()].filter((k) => k.startsWith('musician-')),
        cast.filter((i) => i !== id).map((i) => 'musician-' + i)
      );
      for (const [key, { frame, x, z }] of shots) {
        if (!key.startsWith('musician-')) continue;
        assert.ok(x > 64 && x < 896 && z < 0);
        assert.equal(finalFrames[frame].page, 'final-band');
      }
    }
  }
});
test('Route artwork and easter eggs are only loaded with the street, never from a fresh arena checkpoint', () => {
  assert.deepEqual(finalSections.slice(2, 6), [
    'Удельный парк',
    'LA Шаверма',
    'Парк Сосновка',
    'Пивник Фест',
  ]);
  for (const key of [...places, 'final-mityay', 'final-plaid', 'final-band', 'final-walkers']) {
    assert.ok(finalPages(true).includes(key));
    assert.ok(!finalPages(false).includes(key));
  }
  assert.ok(finalPages(false).includes('final-square'));
  assert.equal(new Set(places).size, 6);
  for (let i = 0; i < 6; i++) assert.equal(draw(i * span + 740).get('vista' + i).frame, places[i]);
  for (const [camera, key, frame] of [
    [3040, 'station-friend', 'final-mityay'],
    [7640, 'tobacco-friend', 'final-plaid'],
  ]) {
    const guest = draw(camera).get(key);
    assert.equal(guest.frame, frame);
    assert.ok(guest.y < 400 && guest.y - finalFrames[frame].size[1] > 244);
    assert.equal(draw(camera + 100).get(key).x - guest.x, -44);
  }
});
test('A moving guest looks around and the plate stays attached to the car as the camera scrolls', () => {
  const faces = new Set(),
    legs = new Set();
  for (let tick = 0; tick < 552; tick += 3) {
    const scene = draw(9940, 1, 'normal', false, tick);
    faces.add(scene.get('passer-head').frame);
    legs.add(scene.get('passer-coat').frame);
    assert.ok(scene.get('passer-bag').z < 0);
  }
  assert.equal(faces.size, 5);
  assert.ok(legs.size >= 12);
  assert.equal(plateNumber, 'В666ОР');
  for (const x of [14200, 14560, 14900]) {
    const shot = draw(x);
    const car = shot.get('car'),
      plate = shot.get('registration');
    assert.equal(plate.frame, 'plate47');
    assert.equal(plate.x - car.x, -100);
    assert.ok(plate.z > car.z);
  }
});
