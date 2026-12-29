import test from 'node:test';
import assert from 'node:assert/strict';
import { TreeMovies } from '../minigames/pivnik-winter/tree-movies.mjs';

function player(t) {
  const layer = { prepend() {}, classList: { add() {}, remove() {} } };
  const make = () => Object.assign(new EventTarget(), {
    currentTime: 0,
    canPlayType: () => 'probably',
    setAttribute() {},
    removeAttribute(key) { delete this[key]; },
    pause() { this.paused = true; },
    play() { this.paused = false; return Promise.resolve(); },
    load() {},
    remove() { this.removed = true; },
  });
  const doc = globalThis.document;
  globalThis.document = { createElement: make };
  t.after(() => {
    if (doc === undefined) delete globalThis.document;
    else globalThis.document = doc;
  });
  const movies = new TreeMovies(layer);
  t.after(() => movies.clear());
  return movies;
}

test('failed preload keeps the original 2D introduction and frees the decoder', t => {
  const movies = player(t);
  movies.prepare(0);
  const clip = movies.video;
  clip.error = { code: 4 };
  assert.equal(movies.begin(0, () => assert.fail()), false);
  assert.ok(clip.removed && clip.paused && !clip.src);
});

test('blocked audio retries muted and a decode error completes only once', async t => {
  const movies = player(t);
  const results = [];
  movies.begin(1, shown => results.push(shown));
  const clip = movies.video, attempts = [];
  clip.play = async () => {
    attempts.push(clip.muted);
    if (!clip.muted) throw new Error('Autoplay blocked');
  };
  movies.play(true, () => assert.fail());
  await Promise.resolve();
  assert.deepEqual(attempts, [false, true]);
  clip.dispatchEvent(new Event('playing'));
  clip.dispatchEvent(new Event('error'));
  clip.dispatchEvent(new Event('ended'));
  assert.deepEqual(results, [false]);
  assert.ok(clip.removed);
});

test('late rejection after skipping cannot interrupt the next stage', async t => {
  const movies = player(t), results = [];
  movies.begin(0, shown => results.push(shown));
  const first = movies.video;
  let reject;
  first.play = () => new Promise((_, no) => { reject = no; });
  movies.play(true, () => {});
  movies.end(true);
  movies.begin(1, shown => results.push(shown));
  const next = movies.video;
  movies.play(false, () => {});
  reject(new Error('Interrupted'));
  first.dispatchEvent(new Event('ended'));
  await Promise.resolve();
  assert.equal(movies.video, next);
  assert.equal(next.muted, true);
  next.dispatchEvent(new Event('ended'));
  assert.deepEqual(results, [true, true]);
});

test('stalled media resumes combat but the watchdog is off while paused', t => {
  const movies = player(t), results = [];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  movies.begin(0, shown => results.push(shown));
  movies.play(true, () => {});
  t.mock.timers.tick(1500);
  movies.pause();
  t.mock.timers.tick(6000);
  assert.deepEqual(results, []);
  movies.play(true, () => {});
  movies.video.currentTime = 3;
  movies.video.dispatchEvent(new Event('timeupdate'));
  t.mock.timers.tick(2100);
  assert.deepEqual(results, [true]);
  assert.equal(movies.video, null);
});

test('only a natural storm ending starts the strike, a single skip bypasses both', t => {
  const movies = player(t), results = [];
  const begin = () => {
    movies.begin(2, (shown, ended) => {
      if (!ended) return results.push(shown);
      movies.begin(3, completed => results.push(completed));
      movies.play(false, () => {});
    });
    movies.play(false, () => {});
  };
  begin();
  movies.end(true);
  assert.equal(movies.video, null);
  begin();
  movies.video.currentTime = 3.8;
  movies.video.dispatchEvent(new Event('error'));
  begin();
  movies.video.dispatchEvent(new Event('ended'));
  assert.equal(movies.video.src, './video/tree-strike.mp4');
  movies.video.currentTime = 2.8;
  movies.video.dispatchEvent(new Event('error'));
  begin();
  movies.video.dispatchEvent(new Event('ended'));
  movies.video.currentTime = 4;
  movies.video.dispatchEvent(new Event('error'));
  assert.deepEqual(results, [true, false, false, true]);
});
