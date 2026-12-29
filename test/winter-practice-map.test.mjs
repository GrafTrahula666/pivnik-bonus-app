import test from 'node:test';
import assert from 'node:assert/strict';
import { chapters, placeOnRoute } from '../minigames/pivnik-winter/practice-map.mjs';
import { span, scroll } from '../minigames/pivnik-winter/street.mjs';
import { createChapter } from '../minigames/pivnik-winter/rooftops.mjs';
import { wonBarDeposit } from '../minigames/pivnik-winter/finale.mjs';

test('practice starts on the first wave of each selected location in either difficulty', () => {
  assert.deepEqual(chapters.map(c => c.locations.length), [8, 8, 8]);
  for (const mode of ['normal', 'hardcore']) {
    for (const [i, part] of chapters.entries()) {
      for (const zone of part.locations.keys()) {
        const s = createChapter(mode, 123, -1, 1, i + 1);
        placeOnRoute(s, zone);
        scroll(s, i ? span * part.locations.length - 788 : undefined);
        assert.equal(s.road.zone, zone);
        assert.equal(s.road.camera, zone * span);
        assert.equal(s.road.dist, s.road.camera + s.player.x);
        assert.equal(part.waves[s.road.next].zone, zone);
        assert.notEqual(part.waves[s.road.next - 1]?.zone, zone);
        assert.equal(s.stats.roadTicks, 0);
        if (!i && zone === 7) {
          assert.equal(s.road.remaining[0], 0);
          assert.ok(s.road.remaining[1] > 0);
          assert.ok(s.road.fire >= 62);
          assert.equal(s.road.blast, 0);
        }
      }
    }
  }
  for (const zone of [-1, 8, 1.5])
    assert.throws(() => placeOnRoute(createChapter('normal', 123, -1, 1, 1), zone), RangeError);
});

test('practice has all eleven phases, full boss health and no deposit even after a complete final fight', () => {
  assert.deepEqual(chapters.map(c => c.phases.length), [3, 3, 5]);
  for (const [mode, hearts] of [['normal', 5], ['hardcore', 3]]) {
    for (const [phase, hp] of [[2, 1000], [3, 500], [4, 500]]) {
      const s = createChapter(mode, 123, phase, 1, 3);
      assert.equal(s.phase, phase);
      assert.equal(s.hp, hp);
      assert.equal(s.player.hp, hearts);
      assert.equal(s.coup, false);
    }
  }
  const done = createChapter('normal', 123, 4, 1, 3);
  done.stats.phases = [1, 2, 3, 4, 5];
  done.status = 'win';
  done.hp = 0;
  assert.equal(wonBarDeposit(done, true), false);
  assert.equal(wonBarDeposit(done, false), true);
});
