import test from 'node:test';
import assert from 'node:assert/strict';
import { Sound } from '../minigames/pivnik-winter/sound.mjs';
import { carX } from '../minigames/pivnik-winter/final-streets.mjs';
import { finalFinish } from '../minigames/pivnik-winter/finale.mjs';

const settle = () => new Promise((resolve) => setImmediate(resolve));
const run = (camera) => ({ chapter: 3, road: { camera }, status: 'fight' });
function audio(
  t,
  fetchClip = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) })
) {
  const sound = new Sound();
  const sources = [];
  const player = {
    pause() {
      this.paused = true;
    },
    play() {
      this.paused = false;
      return Promise.resolve();
    },
    removeAttribute() {},
    load() {},
  };
  class Node {
    connect() {}
    disconnect() {
      this.disconnected = true;
    }
    start(when, offset) {
      this.offset = offset;
    }
    stop() {
      this.stopped = true;
    }
  }
  const ctx = {
    currentTime: 0,
    createGain() {
      return Object.assign(new Node(), {
        gain: {
          value: 1,
          setTargetAtTime(v) {
            this.value = v;
          },
          setValueAtTime(v) {
            this.value = v;
          },
          cancelScheduledValues() {},
        },
      });
    },
    createBufferSource() {
      const n = new Node();
      sources.push(n);
      return n;
    },
    createMediaElementSource() {
      return new Node();
    },
    async decodeAudioData() {
      return { duration: 16.184 };
    },
    async suspend() {},
    async resume() {},
    async close() {},
  };
  const Audio = globalThis.Audio;
  globalThis.Audio = class {
    constructor() {
      return player;
    }
  };
  const fetch = t.mock.method(globalThis, 'fetch', fetchClip);
  t.after(() => {
    sound.destroy();
    if (Audio === undefined) delete globalThis.Audio;
    else globalThis.Audio = Audio;
  });
  sound.ctx = ctx;
  sound.unlock();
  sound.music('chase');
  return { sound, player, sources, ctx, fetch };
}

test('only the final route preloads and plays the clip exactly while the car is drawn', async (t) => {
  const { sound, player, sources, fetch } = audio(t);
  for (const chapter of [1, 2]) sound.updateCar({ ...run(14500), chapter });
  sound.updateCar(run(0));
  assert.equal(fetch.mock.callCount(), 0);
  sound.updateCar(run(12000));
  await settle();
  assert.equal(fetch.mock.calls[0].arguments[0], './audio/bmw.m4a');
  assert.equal(sources.length, 0);
  let visible = 0,
    fading = 0;
  for (let x = 12000; x <= finalFinish - 788; x += 5.2) {
    sound.updateCar(run(x));
    const active = carX(x) !== null;
    assert.equal(Boolean(sound.carSource), active);
    if (active) visible++;
    if (sound.carMix > 0 && sound.carMix < 1) fading++;
    assert.equal(sound.theme.gain.value, 1 - sound.carMix);
  }
  assert.ok(visible >= 955 && visible <= 965);
  assert.ok(fading >= 32 && fading <= 40);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].offset, 0);
  assert.ok(sources[0].stopped && sources[0].disconnected);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(player.src, './audio/chase.m4a');
  assert.equal(player.paused, false);
});

test('pause waits through the countdown, resume keeps the offset, a fresh run starts at zero', async (t) => {
  const { sound, ctx, player, sources } = audio(t);
  sound.updateCar(run(12000));
  await settle();
  sound.updateCar(run(13800));
  ctx.currentTime += 3.25;
  sound.pause();
  assert.ok(player.paused && sources[0].stopped);
  sound.unlock();
  ctx.currentTime += 1.3;
  assert.equal(sources.length, 1);
  sound.music('chase');
  assert.equal(sources[1].offset, 3.25);
  sound.updateCar({ ...run(13800), status: 'loss' });
  assert.ok(sources[1].stopped);
  sound.music('chase', true);
  sound.updateCar(run(13800));
  await settle();
  sound.updateCar(run(13800));
  assert.equal(sources[2].offset, 0);
  sound.resetCar();
  assert.ok(sources[2].stopped && !sound.carBuffer);
});

test('muting skips the request, and leaving during a preload cannot revive the cue', async (t) => {
  const { sound, sources, fetch } = audio(t);
  sound.enabled = false;
  sound.updateCar(run(13800));
  assert.equal(fetch.mock.callCount(), 0);
  sound.enabled = true;
  sound.updateCar(run(13800));
  sound.resetCar();
  await settle();
  assert.ok(fetch.mock.calls[0].arguments[1].signal.aborted);
  assert.equal(sound.carBuffer, null);
  assert.equal(sources.length, 0);
});

test('a failed download leaves the game music playing without per-frame retries', async (t) => {
  const { sound, player, sources, fetch } = audio(t, async () => ({ ok: false }));
  sound.updateCar(run(12000));
  await settle();
  for (let x = 13000; x < 17000; x += 5) sound.updateCar(run(x));
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(player.paused, false);
  assert.equal(sound.theme.gain.value, 1);
  assert.equal(sources.length, 0);
});

test('without Web Audio the theme stays audible until the HTML clip actually plays', (t) => {
  const Audio = globalThis.Audio;
  globalThis.Audio = class {
    paused = true;
    play() {
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
    removeAttribute() {}
    load() {}
  };
  const sound = new Sound();
  t.after(() => {
    sound.destroy();
    if (Audio === undefined) delete globalThis.Audio;
    else globalThis.Audio = Audio;
  });
  sound.active = true;
  sound.music('chase');
  sound.updateCar(run(13500));
  const clip = sound.carAudio;
  assert.equal(sound.player.volume, sound.level);
  clip.onplaying();
  assert.equal(sound.player.volume, 0);
  assert.equal(clip.volume, sound.level);
  sound.pause();
  assert.ok(clip.paused);
  sound.active = true;
  sound.music('chase');
  clip.onplaying();
  sound.updateCar(run(17470));
  assert.ok(clip.volume > 0 && clip.volume < sound.level);
  assert.equal(clip.volume + sound.player.volume, sound.level);
  sound.updateCar(run(17568));
  assert.ok(clip.paused && !sound.carAudio);
  assert.equal(sound.player.volume, sound.level);
});
