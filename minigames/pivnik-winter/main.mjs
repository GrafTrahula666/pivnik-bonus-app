import { FramePacer, Motion, tickMs } from './motion.mjs';
import { winterReward } from './reward.mjs';
import { startStreet, sections, finishX } from './street.mjs';
import { createFight, step } from './fight.mjs';
import { RULES as R } from './rules.mjs';
import { Controls } from './input.mjs';
import { Sound } from './sound.mjs';
import { makeScene } from './scene.mjs';
import { heroes, heroFor } from './heroes.mjs';
import { mountStandings } from '/assets/pivnik-winter/standings.js?v=1';

const $ = (s) => document.querySelector(s),
  life = new AbortController(),
  listen = (el, type, fn) => el.addEventListener(type, fn, { signal: life.signal });
const settings = {
  fps: 'auto',
  lefty: false,
  swipes: true,
  music: true,
  calm: matchMedia('(prefers-reduced-motion: reduce)').matches,
  lift: '0',
};
try {
  const saved = JSON.parse(localStorage.getItem('winter-courtyard-settings-v1') || '{}');
  for (const k of Object.keys(settings))
    if (typeof saved[k] === typeof settings[k]) settings[k] = saved[k];
} catch {}
const embedded = parent !== window && new URLSearchParams(location.search).get('lab') === '1',
  channel = 'pivnik-winter',
  v = 1;
function tell(type, fields = {}) {
  if (parent !== window) parent.postMessage({ channel, v, type, ...fields }, location.origin);
}
const winners = $('#boss-winners');
const refreshWinners = mountStandings(winners, {
  countLabel: 'Победителей',
  empty: 'Пока нет подтверждённых побед.',
  fetchPage(offset) {
    const { port1, port2 } = new MessageChannel();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        port1.close();
        reject(new Error('Winners request timed out'));
      }, 7000);
      port1.onmessage = ({ data }) => {
        clearTimeout(timer);
        port1.close();
        resolve(data);
      };
      parent.postMessage({ channel, v, type: 'winners', offset }, location.origin, [port2]);
    });
  }
});
const sound = new Sound();
const reward = winterReward(tell);
let selectedHero = 1;
try {
  const savedHero = Number(localStorage.getItem('winter-hero-v1'));
  if (heroes[savedHero]) selectedHero = savedHero;
} catch {}
function selectHero(id) {
  selectedHero = id;
  const h = heroFor(id);
  for (const button of document.querySelectorAll('[data-hero]')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.hero) === id));
  }
  const actor = $('#performer');
  actor.dataset.heroId = String(id);
  actor.parentElement.classList.toggle('has-scythe', id === 1);
  actor.style.backgroundImage = 'url("./art/cast' + id + '.webp")';
  $('#hero-index').textContent = 'Герой 0' + id + ' / 09';
  if (!settings.calm && actor.parentElement.animate)
    actor.parentElement.animate(
      [
        { opacity: 0, translate: '-12% 0' },
        { opacity: 1, translate: '0 0' },
      ],
      { duration: 245, easing: 'ease-out' }
    );
  $('#actor-name').textContent = h.name;
  $('#weapon').textContent = h.action;
  $('#special').textContent = '✦ ' + h.special;
  try {
    localStorage.setItem('winter-hero-v1', String(id));
  } catch {}
}
for (let id = 1; id < heroes.length; id++) {
  const button = document.createElement('button');
  button.dataset.hero = String(id);
  button.type = 'button';
  const image = new Image();
  image.src = './art/face' + id + '.webp';
  image.alt = heroes[id].name;
  button.title = heroes[id].name;
  button.append(image);
  $('#roster').append(button);
  listen(button, 'click', () => selectHero(id));
}
selectHero(selectedHero);
const app = {
  settings,
  fight: createFight(),
  mode: 'normal',
  view: 'gate',
  scene: null,
  game: null,
  error: false,
  controls: null,
  remaining: 0,
  acc: 0,
  endTime: 0,
  seen: [0, 0],
  simple: false,
  slow: 0,
  ready,
  failed,
  advance,
};
let gateTimer = 0,
  loaded = false,
  disposed = false,
  hudKey = '',
  rotate = false,
  pendingPhase = null,
  selectedPhase = 0,
  checkpoint = null;
function screen(view) {
  app.view = view;
  $('#rotate').hidden = !rotate || view === 'poster' || view === 'gate';
  for (const id of ['poster', 'intermission', 'result', 'gate']) $('#' + id).hidden = id !== view;
  $('#field').hidden = !['fight', 'countdown', 'ending'].includes(view);
  if (!['countdown', 'fight'].includes(view)) $('#cancel').hidden = true;
}
function failed(reason) {
  app.error = true;
  clearTimeout(gateTimer);
  app.controls?.reset();
  screen('gate');
  sound.pause();
  tell('swipes', { active: false });
  $('#gate-title').textContent = 'Занавес заело';
  $('#gate-info').textContent = reason;
  $('#reload').hidden = false;
}
function ready(scene) {
  clearTimeout(gateTimer);
  app.scene = scene;
  screen('poster');
  const canvas = scene.game.canvas;
  app.controls = new Controls(
    $('#field'),
    () => canvas,
    () => app.view === 'fight' && !rotate,
    () => app.fight,
    life.signal,
    () => pause()
  );
  listen(canvas, 'webglcontextlost', (e) => {
    e.preventDefault();
    pause();
  });
  listen(canvas, 'webglcontextrestored', () => {
    pause();
  });
  orient();
}
function pickRenderer() {
  const canvas = document.createElement('canvas');
  let context;
  try {
    context = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: true,
      stencil: true,
      failIfMajorPerformanceCaveat: true,
      powerPreference: 'low-power',
    });
  } catch {
    return { type: Phaser.CANVAS };
  }
  if (!context) return { type: Phaser.CANVAS };
  const info = context.getExtension('WEBGL_debug_renderer_info');
  const software =
    info &&
    /swiftshader|llvmpipe|softpipe|software rasterizer|basic render driver/i.test(
      context.getParameter(info.UNMASKED_RENDERER_WEBGL)
    );
  if (software || context.getParameter(context.MAX_TEXTURE_SIZE) < 2048) {
    context.getExtension('WEBGL_lose_context')?.loseContext();
    return { type: Phaser.CANVAS };
  }
  return { type: Phaser.WEBGL, canvas, context };
}
function boot() {
  if (loaded || disposed) return;
  loaded = true;
  clearTimeout(gateTimer);
  gateTimer = setTimeout(() => failed('Двор не успел загрузиться.'), 30000);
  const vendor = document.createElement('script');
  vendor.src = './vendor/phaser-3.90.0.min.js';
  vendor.onerror = () => failed('Движок не загрузился. Повторите вход.');
  vendor.onload = () => {
    if (disposed) return;
    const pacer = new FramePacer();
    class WinterGame extends Phaser.Game {
      step(time, dt) {
        const rate = settings.fps === 'auto' ? 0 : Number(settings.fps);
        const elapsed = pacer.advance(time, dt, app.view === 'fight' ? rate : 30);
        if (elapsed !== null || this.pendingDestroy) super.step(time, elapsed ?? dt);
      }
    }
    app.game = new WinterGame({
      ...pickRenderer(),
      parent: 'picture',
      width: 960,
      height: 540,
      backgroundColor: '#19212a',
      banner: false,
      audio: { noAudio: true },
      input: { keyboard: false, mouse: false, touch: false, gamepad: false },
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      render: { antialias: true, roundPixels: false, powerPreference: 'low-power' },
      fps: { target: 60, smoothStep: false },
      scene: [makeScene(app)],
    });
  };
  document.head.append(vendor);
}
listen(window, 'message', (e) => {
  const m = e.data;
  if (
    e.source !== parent ||
    e.origin !== location.origin ||
    !embedded ||
    !m ||
    m.channel !== channel ||
    m.v !== v ||
    typeof m.type !== 'string'
  )
    return;
  if (m.type === 'viewport' && Array.isArray(m.insets)) {
    const root = document.documentElement;
    root.classList.toggle('tg-fullscreen', m.fullscreen === true);
    for (const [i, side] of ['top', 'right', 'bottom', 'left'].entries()) {
      const px = Number(m.insets[i]);
      if (Number.isFinite(px)) root.style.setProperty('--host-' + side, Math.min(120, Math.max(0, px)) + 'px');
    }
    return;
  }
  reward.message(m);
  if (m.type === 'init') {
    winners.hidden = m.winners !== true;
    if (!winners.hidden) void refreshWinners();
    boot();
  }
  if (m.type === 'claim-reply' && !m.error && !winners.hidden) void refreshWinners();
});
function apply() {
  const l = ['0', '12', '24'].includes(settings.lift) ? settings.lift : '0';
  document.documentElement.style.setProperty('--lift', l + 'px');
  document.body.classList.toggle('lefty', settings.lefty);
  sound.enabled = settings.music;
  $('#poster').classList.toggle('still', settings.calm);
  for (const k of Object.keys(settings)) {
    const el = $('#' + k);
    if (el.type === 'checkbox') el.checked = settings[k];
    else el.value = settings[k];
  }
  tell('swipes', {
    active: settings.swipes && ['fight', 'countdown'].includes(app.view) && !rotate,
  });
  if (settings.fps !== 'auto') app.simple = false;
}
async function start(phase = -1, retry = false) {
  if (!app.scene || $('#start').disabled) return;
  if (rotate) {
    pendingPhase = phase;
    $('#rotate').hidden = false;
    $('#back-poster').hidden = false;
    sound.unlock();
    return;
  }
  if (!retry || phase !== 0) checkpoint = null;
  selectedPhase = phase;
  app.controls.reset();
  sound.unlock();
  // Start playback on the actual gesture while the selected artwork loads.
  sound.music(phase === -1 ? 'street' : phase === 2 ? 'flying-hat' : 'courtyard', true);
  if (phase === -1) {
    $('#start').disabled = true;
    screen('gate');
    $('#gate-info').textContent = 'Готовим забег…';
    const ok = await reward.prepare();
    $('#start').disabled = false;
    if (disposed || app.error) return;
    if (!ok) {
      sound.pause();
      screen('poster');
      $('#mode-help').textContent = 'Нет связи · Нажмите «В путь» ещё раз';
      return;
    }
  }
  if (!app.scene.hasActor(selectedHero) || (phase === -1 && !app.scene.hasRoute())) {
    screen('gate');
    $('#gate-info').textContent = 'На арену выходит ' + heroFor(selectedHero).name;
    await app.scene.loadActor(selectedHero, phase === -1);
    if (disposed || app.error) return;
    if (rotate || document.hidden) {
      screen('poster');
      sound.pause();
      return;
    }
  }
  app.slow = 0;
  app.simple = false;
  const seed = reward.start(phase, !!checkpoint, selectedHero, app.mode);
  app.fight = createFight(app.mode, seed ?? Math.floor(Math.random() * 4294967295), phase, selectedHero);
  if (phase === -1) startStreet(app.fight);
  app.motion = new Motion(app.fight);
  $('.vital span').textContent = heroFor(selectedHero).name;
  app.acc = 0;
  app.endTime = 0;
  screen('fight');
  hudKey = '';
  apply();
  hud();
}
function pause() {
  if (!['fight', 'countdown', 'ending'].includes(app.view)) return;
  app.controls?.reset();
  app.acc = 0;
  sound.pause();
  if (app.view === 'ending') {
    finish();
    return;
  }
  screen('intermission');
  apply();
}
function resume() {
  if (rotate || app.view !== 'intermission') return;
  app.controls.reset();
  app.motion.capture();
  app.remaining = 1300;
  app.acc = 0;
  screen('countdown');
  sound.unlock();
  apply();
  hud();
}
function finish() {
  const s = app.fight,
    win = s.status === 'win';
  screen('result');
  app.controls.reset();
  apply();
  $('#result .eyebrow').textContent =
    heroFor(s.player.id).name + ' · ' + (s.mode === 'normal' ? 'Обычный' : 'Хардкор');
  $('#sequel').hidden = !win;
  $('#outcome').textContent = win
    ? checkpoint
      ? 'Глава I пройдена!'
      : 'Снеговик повержен!'
    : 'Поражение';
  $('#retry').textContent = win && checkpoint ? 'Пройти заново →' : 'Ещё раз →';
  $('#result-text').textContent =
    (win ? 'Двор снова ваш. ' : 'Последний удар — ' + s.lastHit + '. ') +
    (s.road
      ? sections[s.road.zone] + ' · ' + s.stats.kills + ' KO · '
      : 'Фаза ' + (s.phase + 1) + ' из 3 · ') +
    Math.floor(s.tick / 3600) +
    ':' +
    String(Math.floor(s.tick / 60) % 60).padStart(2, '0') +
    '.';
  if (win && checkpoint) {
    reward.win();
    const total = s.tick + (s.stats.roadTicks ? 0 : checkpoint.ticks);
    $('#result-text').textContent =
      'Снеговик повержен · ' +
      checkpoint.kills +
      ' KO · ' +
      Math.floor(total / 3600) +
      ':' +
      String(Math.floor(total / 60) % 60).padStart(2, '0');
  }
  const seen = app.seen[app.mode === 'hardcore' ? 1 : 0];
  $('#training').hidden = !seen;
  const phases = $('#training-phase');
  phases.replaceChildren();
  for (let i = 0; i <= seen; i++)
    phases.add(new Option('Фаза ' + (i + 1) + ' · ' + R.phases[i].name, String(i)));
  phases.value = String(seen);
  if (win && sound.active) sound.music('curtain-call');
}
function hud() {
  const s = app.fight,
    p = s.player;
  let hint = '';
  if (app.view === 'countdown') hint = String(Math.max(1, Math.ceil(app.remaining / 440)));
  else if (s.road) {
    if (s.road.ready && s.mode === 'hardcore') hint = 'Выстрели в верхний балкон!';
    else if (s.tick < 145) hint = 'Стик ↑ на ярус · ↓ вниз';
    else if (s.tick < 245 && s.mode === 'hardcore') hint = 'Тап по цели · выстрел';
    else if (s.road.chain >= 3 && s.road.chainTicks > 70) hint = 'Серия ×' + s.road.chain;
  } else if (s.intro)
    hint =
      s.phase === 0
        ? s.tick < 60
          ? 'Безумный снеговик'
          : s.mode === 'hardcore'
            ? 'Коснитесь поля и отпустите для выстрела'
            : 'Стик — движение · ↑ — прыжок'
        : 'Фаза ' + (s.phase + 1) + ' · ' + R.phases[s.phase].name;
  const cancel = app.controls?.preview?.role === 'aim',
    charge = Math.floor(p.energy);
  const progress = s.road ? Math.floor((100 * s.road.dist) / finishX) : null;
  const key = [
    p.hp,
    progress,
    s.road?.zone,
    Math.ceil(s.hp),
    s.phase,
    charge,
    hint,
    cancel,
    !!p.dashCd,
  ].join('|');
  if (hudKey === key) return;
  hudKey = key;
  $('#field').classList.toggle('at-balcony', s.road?.zone === sections.length - 1);
  $('#health').textContent =
    '♥'.repeat(Math.max(0, p.hp)) +
    '♡'.repeat(Math.max(0, (s.mode === 'hardcore' ? 3 : 5) - p.hp));
  $('#place').textContent = s.road ? sections[s.road.zone] : 'Безумный снеговик';
  $('#roman').textContent = s.road
    ? s.road.zone + 1 + '/' + sections.length
    : ['I', 'II', 'III'][s.phase];
  $('#boss-hp').style.transform =
    'scaleX(' + (s.road ? progress / 100 : Math.max(0, s.hp / R.phaseHealth[s.phase])) + ')';
  $('#super').style.setProperty('--charge', charge + '%');
  $('#super').classList.toggle('ready', charge >= 100);
  $('#super').setAttribute('aria-label', heroFor(p.id).special + ' · ' + charge + '%');
  $('#callout').classList.toggle('combo', hint.startsWith('Серия'));
  $('#callout').hidden = !hint;
  $('#callout').textContent = hint;
  $('#cancel').hidden = !cancel;
  $('#field').classList.toggle('ready-stick', !p.dashCd);
}
function advance(dt) {
  if (rotate || document.hidden) return;
  if (app.view === 'countdown') {
    app.remaining -= Math.min(100, dt);
    if (app.remaining <= 0) {
      screen('fight');
      app.acc = 0;
      sound.music(app.fight.road ? 'street' : app.fight.phase === 2 ? 'flying-hat' : 'courtyard');
    }
    hud();
    return;
  }
  if (app.view === 'ending') {
    app.endTime += Math.min(100, dt);
    if (app.endTime >= 720) finish();
    return;
  }
  if (app.view !== 'fight') return;
  if (app.fight.tick > 60 && settings.fps === 'auto' && !app.simple) {
    app.slow = Math.max(0, app.slow + (dt > 22 ? Math.min(dt, 60) : -dt * 0.65));
    if (app.slow > 850) app.simple = true;
  }
  app.acc += Math.min(110, dt);
  while (app.acc + 1e-6 >= tickMs && app.fight.status === 'fight') {
    if (app.acc + 1e-6 < tickMs * 2) app.motion.capture();
    step(app.fight, reward.tick(app.controls.sample()));
    app.acc -= tickMs;
    const s = app.fight,
      slot = app.mode === 'hardcore' ? 1 : 0;
    if (!s.road && s.stats.roadTicks && selectedPhase === -1) {
      selectedPhase = 0;
      checkpoint = { ticks: s.stats.roadTicks, kills: s.stats.kills };
      reward.reachedBoss();
    }
    app.seen[slot] = Math.max(app.seen[slot], s.phase);
    for (const e of s.events) {
      sound.play(e);
      if (e === 'phase' && !s.road && s.stats.roadTicks === s.tick) sound.music('courtyard');
      if (e === 'phase' && s.phase === 2) sound.music('flying-hat');
    }
  }
  if (app.fight.status !== 'fight') {
    app.controls.reset();
    screen('ending');
    tell('swipes', { active: false });
    if (app.fight.status === 'loss') sound.player?.pause();
  }
  hud();
}
function orient() {
  rotate = innerHeight > innerWidth;
  $('#rotate').hidden = !rotate || !app.scene || (app.view === 'poster' && pendingPhase === null);
  if (!rotate && pendingPhase !== null) {
    const phase = pendingPhase;
    pendingPhase = null;
    $('#back-poster').hidden = true;
    void start(phase);
  }
  if (rotate) pause();
}
function dispose() {
  if (disposed) return;
  disposed = true;
  clearTimeout(gateTimer);
  app.controls?.reset();
  tell('swipes', { active: false });
  life.abort();
  sound.destroy();
  app.game?.destroy(true);
}
for (const button of document.querySelectorAll('[data-mode]'))
  listen(button, 'click', () => {
    app.mode = button.dataset.mode;
    for (const other of document.querySelectorAll('[data-mode]'))
      other.setAttribute('aria-pressed', String(other === button));
    $('#mode-help').textContent =
      app.mode === 'normal'
        ? 'Автоогонь · Стик ↑↓ меняет ярус'
        : 'Тап по цели · Стик ↑↓ меняет ярус';
  });
for (const k of Object.keys(settings))
  listen($('#' + k), 'change', (e) => {
    settings[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    try {
      localStorage.setItem('winter-courtyard-settings-v1', JSON.stringify(settings));
    } catch {}
    apply();
  });
for (const el of document.querySelectorAll('[data-exit]'))
  listen(el, 'click', () => {
    tell('close');
  });
listen($('#reload'), 'click', () => location.reload());
listen($('#back-poster'), 'click', () => {
  pendingPhase = null;
  $('#back-poster').hidden = true;
  $('#rotate').hidden = true;
});
listen($('#start'), 'click', () => start());
listen($('#arena'), 'click', () => start(0));
listen($('#pause'), 'click', pause);
listen($('#retry'), 'click', () =>
  start(app.fight.status === 'win' && checkpoint ? -1 : selectedPhase, true)
);
listen($('#again'), 'click', () => start(selectedPhase, true));
listen($('#resume'), 'click', resume);
listen($('#practice'), 'click', () => start(Number($('#training-phase').value)));
for (const button of document.querySelectorAll('#choose,#recast'))
  listen(button, 'click', () => {
    sound.pause();
    app.fight = createFight(app.mode);
    screen('poster');
    apply();
  });
listen(window, 'resize', () => {
  pause();
  orient();
});
listen(window, 'blur', pause);
listen(document, 'visibilitychange', () => {
  if (document.hidden) pause();
});
listen(window, 'orientationchange', () => {
  pause();
  orient();
});
listen(window, 'pagehide', dispose);
apply();
if (embedded) {
  tell('ready');
  gateTimer = setTimeout(() => failed('Закройте окно и откройте игру ещё раз.'), 10000);
} else failed('Откройте игру в приложении «Пивник».');
