import { finalSections, finalFinish, finalPhases, revealed, inCutscene, wonBarDeposit } from './finale.mjs';
import { guestIds, albumRect } from './final-streets.mjs';
import { shrimpHistory } from './shrimp-pub.mjs';
import { finalBookmarks } from './final-save.mjs';
import { chapters, mountPracticeMap, placeOnRoute } from './practice-map.mjs';
import { FramePacer, Motion, tickMs } from './motion.mjs';
import { winterReward } from './reward.mjs?v=2';
import { sections, finishX } from './street.mjs';
import { createFight, canChain, finishTreeStrike } from './fight.mjs';
import {
  createChapter,
  step,
  roofSections,
  frostPhases,
  roofFinish,
  storyLine,
} from './rooftops.mjs';
import { RULES as R } from './rules.mjs';
import { Controls } from './input.mjs?v=2';
import { Sound } from './sound.mjs';
import { TreeMovies } from './tree-movies.mjs';
import { makeScene } from './scene.mjs';
import { heroes, heroFor } from './heroes.mjs';
import { mountStandings } from '/assets/pivnik-winter/standings.js?v=1';

const bookmarks = finalBookmarks();
let durable = true;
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
  },
});
const sound = new Sound();
const movies = new TreeMovies($('#tree-movie'));
const watched = new Set();
const reward = winterReward(tell);
const pub = shrimpHistory();
const vitalik = 8;
const heroLock = $('#hero-lock-note');
let selectedHero = 1, preferredHero = 1;
try {
  const savedHero = Number(localStorage.getItem('winter-hero-v1'));
  if (heroes[savedHero]) preferredHero = savedHero;
} catch {}
function selectHero(id, remember = false) {
  if (app.chapter === 3 && id === vitalik) return;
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
  $('#special').textContent = '✦ ' + h.special + ' · 2× Разлом';
  // A chapter III pick (including the automatic substitute) is local to this chapter.
  if (remember && app.chapter !== 3) {
    preferredHero = id;
    try {
      localStorage.setItem('winter-hero-v1', String(id));
    } catch {}
  }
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
  listen(button, 'click', () => selectHero(id, true));
}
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
  chapter: 1,
  pubWasBurned: false,
  seen: [
    0,
    0,
    0,
    0,
    Math.max(0, bookmarks.read('normal')),
    Math.max(0, bookmarks.read('hardcore')),
  ],
  simple: false,
  slow: 0,
  ready,
  failed,
  advance,
};
selectHero(preferredHero);
let gateTimer = 0,
  loaded = false,
  disposed = false,
  hudKey = '',
  rotate = false,
  pendingStart = null,
  creatorPractice = false,
  practiceZone = 0,
  selectedPhase = 0,
  phasePractice = false,
  checkpoint = null;
function screen(view) {
  app.view = view;
  $('#tree-movie').hidden = view !== 'movie';
  if (['poster', 'gate', 'result'].includes(view)) movies.clear();
  $('#guests').hidden = true;
  $('#rotate').hidden = !rotate || view === 'poster' || view === 'gate';
  for (const id of ['poster', 'intermission', 'result', 'gate']) $('#' + id).hidden = id !== view;
  $('#field').hidden = !['fight', 'countdown', 'ending'].includes(view);
  $('#fire').hidden = app.fight.mode !== 'hardcore';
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
        if (app.view === 'movie' && !this.pendingDestroy) return;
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
      if (Number.isFinite(px))
        root.style.setProperty('--host-' + side, Math.min(120, Math.max(0, px)) + 'px');
    }
    return;
  }
  reward.message(m);
  // Existing chapter I winners already passed the pub on an earlier run.
  if (m.type === 'enroll-reply' && !m.error && m.claimed === true && m.chapter === 1) pub.remember();
  if (m.type === 'init') {
    if (m.creatorPractice === true && !creatorPractice) {
      creatorPractice = true;
      mountPracticeMap($('#poster'), listen, () => app.chapter, (chapter, phase, zone) => {
        selectChapter(chapter);
        void start(phase, false, true, zone);
      });
    }
    winners.hidden = m.winners !== true;
    if (!winners.hidden) void refreshWinners();
    boot();
  }
  if (m.type === 'claim-reply' && m.chapter === 1 && !m.error && !winners.hidden) void refreshWinners();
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
    active: settings.swipes && ['fight', 'countdown', 'movie'].includes(app.view) && !rotate,
  });
  if (settings.fps !== 'auto') app.simple = false;
}
function selectChapter(chapter) {
  app.chapter = chapter;
  const locked = chapter === 3;
  const portrait = $('#roster [data-hero="' + vitalik + '"]');
  portrait.disabled = locked;
  portrait.title = locked ? heroLock.textContent : heroFor(vitalik).name;
  portrait.setAttribute('aria-label', portrait.title);
  heroLock.hidden = !locked;
  if (locked && selectedHero === vitalik) selectHero(1);
  if (!locked && selectedHero !== preferredHero) selectHero(preferredHero);
  for (const btn of document.querySelectorAll('[data-chapter]'))
    btn.setAttribute('aria-pressed', String(Number(btn.dataset.chapter) === chapter));
  reward.select(chapter);
  $('#route-title').textContent = chapter === 3 ? 'К площади' : chapter === 2 ? 'За кегой' : 'В путь';
  updateArena();
}
function updateArena() {
  const final = app.chapter === 3;
  const locked = final && bookmarks.read(app.mode) < 0;
  $('#arena').disabled = locked && !creatorPractice;
  $('#arena').textContent = !final
    ? 'Тренировка с боссом'
    : locked
      ? (creatorPractice ? 'Тренировка с Ёлкой' : 'Дойди до Ёлки для сохранения')
      : 'К Ёлке · с сохранения →';
  $('#mode-help').textContent = final
    ? 'Финал · Стик ↑↓ меняет ярус'
    : app.mode === 'normal'
      ? 'Автоогонь · Стик ↑↓ меняет ярус'
      : 'Прицел или тап по цели · ↑↓ ярус';
}
function seenSlot() {
  return (app.chapter - 1) * 2 + Number(app.mode === 'hardcore');
}
function track(phase) {
  if (app.chapter === 3) return phase === -1 ? 'chase' : phase >= 2 ? 'flying-hat' : 'moroz';
  if (app.chapter === 2) return phase === -1 ? 'chase' : 'moroz';
  return phase === -1 ? 'street' : phase === 2 ? 'flying-hat' : 'courtyard';
}
async function start(phase = -1, retry = false, practice = retry && phasePractice,
  zone = retry && practice ? practiceZone : 0) {
  if (!app.scene || $('#start').disabled) return;
  // All entry points share this check, including direct practice and retries.
  if (app.chapter === 3 && selectedHero === vitalik) selectHero(1);
  const privateStart = creatorPractice && practice;
  if (zone && !privateStart) return;
  if (
    app.chapter === 3 &&
    phase >= 0 &&
    !privateStart &&
    (bookmarks.read(app.mode) < 0 || phase > app.seen[seenSlot()])
  )
    return;
  if (rotate) {
    pendingStart = [phase, retry, practice, zone];
    $('#rotate').hidden = false;
    $('#back-poster').hidden = false;
    sound.unlock();
    return;
  }
  if (!retry || phase !== 0) checkpoint = null;
  selectedPhase = phase;
  phasePractice = practice;
  practiceZone = zone;
  movies.clear();
  app.firAwake = false;
  if (phase === -1) watched.clear();
  app.controls.reset();
  sound.unlock();
  // Start playback on the actual gesture while the selected artwork loads.
  sound.music(track(phase), true);
  const fromSave = app.chapter === 3 && phase === 0 && !practice;
  if ((phase === -1 && !practice) || fromSave) {
    $('#start').disabled = true;
    screen('gate');
    $('#gate-info').textContent = 'Готовим забег…';
    const ok = await reward.prepare(fromSave);
    $('#start').disabled = false;
    if (disposed || app.error) return;
    if (!ok) {
      sound.pause();
      screen('poster');
      $('#mode-help').textContent = 'Нет связи · Попробуй ещё раз';
      return;
    }
  }
  if (!app.scene.hasActor(selectedHero) || !app.scene.hasLevel(app.chapter, phase === -1)) {
    screen('gate');
    $('#gate-info').textContent = 'На арену выходит ' + heroFor(selectedHero).name;
    await app.scene.loadActor(selectedHero, phase === -1, app.chapter);
    if (disposed || app.error) return;
    if (rotate || document.hidden) {
      screen('poster');
      sound.pause();
      return;
    }
  }
  app.slow = 0;
  app.simple = false;
  const seed = reward.start(phase, !!checkpoint, selectedHero, app.mode, phasePractice);
  app.fight = createChapter(
    app.mode,
    seed ?? Math.floor(Math.random() * 4294967295),
    phase,
    selectedHero,
    app.chapter
  );
  if (privateStart && phase === -1) placeOnRoute(app.fight, zone);
  // A snapshot keeps the first ignition visible after saving it.
  app.pubWasBurned = app.chapter === 1 && phase === -1 && (privateStart || pub.read());
  app.motion = new Motion(app.fight);
  $('.vital span').textContent = heroFor(selectedHero).name;
  app.acc = 0;
  app.endTime = 0;
  screen('fight');
  hudKey = '';
  apply();
  hud();
}
function playTreeMovie() {
  app.controls.reset();
  app.acc = 0;
  screen('movie');
  movies.play(settings.music, () => sound.player?.pause());
}
function afterStrike() {
  // The cut already happened on film. Keep the last beat before combat.
  const s = app.fight;
  finishTreeStrike(s);
  const slot = seenSlot();
  if (!(creatorPractice && phasePractice) && app.seen[slot] < s.phase) {
    app.seen[slot] = s.phase;
    durable = bookmarks.record(s);
  }
}
function showTreeMovie(phase) {
  if (phase > 2) return false;
  if (watched.has(phase)) {
    if (phase === 2) afterStrike();
    return false;
  }
  function resume(shown) {
    if (phase === 0) app.firAwake = shown;
    if (shown) {
      watched.add(phase);
      if (phase === 2) afterStrike();
    }
    app.motion.capture();
    app.acc = 0;
    screen('fight');
    sound.music(track(phase));
    hud();
  }
  // The storm and the strike are a single skippable sequence. Leave the 2D
  // fallback intact when decoding fails before the impact.
  function finish(shown, ended) {
    if (phase === 2 && ended) {
      if (movies.begin(3, resume)) playTreeMovie();
      else resume(false);
    } else resume(shown);
  }
  if (!movies.begin(phase, finish)) return false;
  playTreeMovie();
  return true;
}
function pause() {
  if (!['fight', 'countdown', 'ending', 'movie'].includes(app.view)) return;
  if (app.view === 'movie') movies.pause();
  app.controls?.reset();
  app.acc = 0;
  sound.pause();
  if (app.view === 'ending') {
    finish();
    return;
  }
  $('#show-guests').hidden = app.chapter !== 3 || !app.scene.registered.has('final-album');
  $('#pause-area').textContent = $('#place').textContent;
  screen('intermission');
  apply();
}
function resume() {
  if (rotate || app.view !== 'intermission') return;
  if (movies.finish) {
    sound.unlock();
    sound.music(track(app.fight.phase));
    playTreeMovie();
    apply();
    return;
  }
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
  const second = s.chapter === 2;
  const final = s.chapter === 3;
  $('#bar-deposit').hidden = !wonBarDeposit(s, phasePractice);
  $('#sequel').hidden = !final || win || (creatorPractice && phasePractice);
  $('#sequel').textContent = s.road
    ? 'Дойди до Ёлки, чтобы открыть сохранение'
    : durable
      ? 'Сохранено на устройстве · можно вернуться к Ёлке'
      : 'К Ёлке можно вернуться до закрытия игры';
  $('#continue-story').hidden = !win || final || !checkpoint;
  const switchNote = $('#continue-hero-note');
  switchNote.hidden = $('#continue-story').hidden || !second || s.player.id !== vitalik;
  if (!switchNote.hidden) switchNote.textContent = heroLock.textContent + '. Выйдет Кирилл.';
  $('#continue-story').textContent = second ? 'Глава III · К площади →' : 'Глава II · За кегой →';
  $('#outcome').textContent =
    win && final
      ? phasePractice || selectedPhase > 0
        ? 'Тренировка пройдена!'
        : 'Борис повержен!'
      : win
        ? second
          ? checkpoint
            ? 'Глава II пройдена!'
            : 'Дед Мороз повержен!'
          : checkpoint
            ? 'Глава I пройдена!'
            : 'Снеговик повержен!'
        : 'Поражение';
  $('#retry').textContent =
    win && checkpoint ? 'Пройти заново →' : final && selectedPhase === 0 ? 'К Ёлке →' : 'Ещё раз →';
  $('#result-text').textContent =
    (win && final
      ? phasePractice || selectedPhase > 0
        ? 'Тренировка · '
        : 'Праздник спасён! '
      : win
        ? second
          ? 'Крыши снова ваши. '
          : 'Двор снова ваш. '
        : 'Последний удар — ' + s.lastHit + '. ') +
    (s.road
      ? (final ? finalSections : second ? roofSections : sections)[s.road.zone] +
        ' · ' +
        s.stats.kills +
        ' KO · '
      : 'Фаза ' + (s.phase + 1) + ' из ' + (s.phaseHealth || R.phaseHealth).length + ' · ') +
    Math.floor(s.tick / 3600) +
    ':' +
    String(Math.floor(s.tick / 60) % 60).padStart(2, '0') +
    '.';
  if (win && checkpoint) {
    if (!final) reward.win();
    const total = s.tick + (s.stats.roadTicks ? 0 : checkpoint.ticks);
    $('#result-text').textContent =
      (final
        ? 'Праздник спасён · '
        : second
          ? 'Кегу вернули! Теперь к ёлке · '
          : 'Снеговик повержен · ') +
      checkpoint.kills +
      ' KO · ' +
      Math.floor(total / 3600) +
      ':' +
      String(Math.floor(total / 60) % 60).padStart(2, '0');
  }
  const seen = creatorPractice ? chapters[app.chapter - 1].phases.length - 1 : app.seen[seenSlot()];
  $('#training').hidden = !seen;
  const phases = $('#training-phase');
  phases.replaceChildren();
  for (let i = 0; i <= seen; i++)
    phases.add(
      new Option(
        'Фаза ' +
          (i + 1) +
          ' · ' +
          (final ? finalPhases[i] : second ? frostPhases[i] : R.phases[i].name),
        String(i)
      )
    );
  phases.value = String(seen);
  if (win && sound.active) sound.music('curtain-call');
}
function hud() {
  const s = app.fight,
    p = s.player;
  const second = s.chapter === 2,
    final = s.chapter === 3,
    names = final ? finalSections : second ? roofSections : sections;
  let hint = '';
  if (app.view === 'countdown') hint = String(Math.max(1, Math.ceil(app.remaining / 440)));
  else if (s.road) {
    if (s.road.ready && s.mode === 'hardcore') hint = 'Выстрели в верхний балкон!';
    else if (s.tick < 145) hint = 'Стик ↑ на ярус · ↓ вниз';
    else if (s.tick < 245 && s.mode === 'hardcore')
      hint = 'Веди прицел и отпусти · или тап по цели';
    else if (s.road.chain >= 3 && s.road.chainTicks > 70) hint = 'Серия ×' + s.road.chain;
  } else if (s.intro && final) {
    if (!s.phase)
      hint =
        creatorPractice && phasePractice ? 'Тренировка · Ёлка' : s.intro > 60
          ? durable
            ? 'Сохранено · К Ёлке можно вернуться'
            : 'Сохранено до закрытия игры'
          : 'Победи последнего босса!';
    else if (s.phase === 1 || !s.coup) hint = finalPhases[s.phase];
  } else if (s.intro)
    hint =
      s.phase === 0
        ? s.tick < 60
          ? second
            ? 'Дед Мороз'
            : 'Безумный снеговик'
          : s.mode === 'hardcore'
            ? 'Веди прицел и отпусти · или тап по цели'
            : 'Стик — движение · ↑ — прыжок'
        : 'Фаза ' +
          (s.phase + 1) +
          ' · ' +
          (second ? frostPhases[s.phase] : R.phases[s.phase].name);
  const cancel = app.controls?.preview?.role === 'aim',
    charge = Math.floor(p.energy);
  const chain = canChain(s);
  const notice = final && s.phase === 2 && !s.intro && s.phaseTick < 150 ? reward.treeNotice : '';
  const story = app.view === 'fight' && (!hint || hint.startsWith('Серия')) ? storyLine(s) || notice : '';
  if (story) hint = '';
  const progress = s.road
    ? Math.floor((100 * s.road.dist) / (final ? finalFinish : second ? roofFinish : finishX))
    : null;
  const cinematic = inCutscene(s);
  const key = [
    cinematic,
    p.hp,
    progress,
    s.road?.zone,
    Math.ceil(s.hp),
    s.phase,
    charge,
    hint,
    cancel,
    !!p.dashCd,
    chain,
    story,
  ].join('|');
  if (hudKey === key) return;
  hudKey = key;
  $('#field').classList.toggle('cinematic', !!cinematic);
  $('#field').classList.toggle(
    'at-balcony',
    !second && !final && s.road?.zone === sections.length - 1
  );
  $('#health').textContent =
    '♥'.repeat(Math.max(0, p.hp)) +
    '♡'.repeat(Math.max(0, (s.mode === 'hardcore' ? 3 : 5) - p.hp));
  $('#place').textContent = s.road
    ? names[s.road.zone]
    : final
      ? revealed(s)
        ? finalPhases[s.phase]
        : 'Ёлка Апокалипсиса'
      : second
        ? 'Дед Мороз'
        : 'Безумный снеговик';
  $('#roman').textContent = s.road
    ? s.road.zone + 1 + '/' + names.length
    : ['I', 'II', 'III', 'IV', 'V'][s.phase];
  $('#boss-hp').style.transform =
    'scaleX(' +
    (s.road ? progress / 100 : Math.max(0, s.hp / (s.phaseHealth || R.phaseHealth)[s.phase])) +
    ')';
  $('#super').style.setProperty('--charge', String(charge));
  $('#super').classList.toggle('ready', charge >= 100);
  $('#super').classList.toggle('chain', chain);
  $('#super').setAttribute(
    'aria-label',
    chain ? 'Полярный разлом' : heroFor(p.id).special + ' · ' + charge + '%'
  );
  $('#story').hidden = !story;
  $('#story').textContent = story;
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
      sound.music(track(app.fight.road ? -1 : app.fight.phase));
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
    const input = app.controls.sample();
    step(app.fight, reward.tick(input));
    if (app.chapter === 3) sound.updateCar(app.fight);
    app.acc -= tickMs;
    const s = app.fight,
      slot = seenSlot();
    const ignition = app.chapter === 1 && s.road?.fire === 1;
    if (s.coup && (s.intro === s.coupTicks || s.intro === 1)) app.controls.reset();
    if (ignition && !phasePractice) pub.remember();
    if (s.chapter === 3) {
      if (s.road?.zone === finalSections.length - 1) movies.prepare(0);
      else if (!s.road && s.phase < 2 && s.intro === 1 && !watched.has(s.phase + 1))
        movies.prepare(s.phase + 1);
    }
    if (!s.road && s.stats.roadTicks && selectedPhase === -1) {
      selectedPhase = 0;
      if (!phasePractice) {
        checkpoint = { ticks: s.stats.roadTicks, kills: s.stats.kills };
        reward.reachedBoss();
        if (s.chapter === 3) {
          durable = bookmarks.record(s);
          updateArena();
        }
      }
    }
    if (!(creatorPractice && phasePractice) && s.phase > app.seen[slot] &&
        (s.chapter !== 3 || s.phase < 2 || revealed(s))) {
      app.seen[slot] = s.phase;
      if (s.chapter === 3) durable = bookmarks.record(s);
    }
    // Close the tree replay on the transition, before playback or any further combat.
    if (!phasePractice && s.chapter === 3 && s.phase === 2 && s.coup && s.events.includes('phase'))
      reward.win();
    // Commit the bookmark first. No sim ticks, input or damage during a movie.
    if (s.chapter === 3 && !s.road && s.events.includes('phase') && showTreeMovie(s.phase)) {
      hud();
      return;
    }
    for (const e of s.events) {
      if (ignition && app.pubWasBurned && e === 'blast') continue;
      sound.play(e);
      if (e === 'phase') sound.music(track(s.phase));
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
  $('#rotate').hidden = !rotate || !app.scene || (app.view === 'poster' && pendingStart === null);
  if (!rotate && pendingStart !== null) {
    const args = pendingStart;
    pendingStart = null;
    $('#back-poster').hidden = true;
    void start(...args);
  }
  if (rotate) pause();
}
function dispose() {
  if (disposed) return;
  disposed = true;
  clearTimeout(gateTimer);
  app.controls?.reset();
  tell('swipes', { active: false });
  movies.clear();
  life.abort();
  sound.destroy();
  app.game?.destroy(true);
}
for (const button of document.querySelectorAll('[data-mode]'))
  listen(button, 'click', () => {
    app.mode = button.dataset.mode;
    for (const other of document.querySelectorAll('[data-mode]'))
      other.setAttribute('aria-pressed', String(other === button));
    updateArena();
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
  pendingStart = null;
  $('#back-poster').hidden = true;
  $('#rotate').hidden = true;
});
for (const btn of document.querySelectorAll('[data-chapter]'))
  listen(btn, 'click', () => selectChapter(Number(btn.dataset.chapter)));
listen($('#continue-story'), 'click', () => {
  selectChapter(app.chapter + 1);
  start();
});
listen($('#start'), 'click', () => start());
listen($('#arena'), 'click', () => {
  const personal = creatorPractice && app.chapter === 3 && bookmarks.read(app.mode) < 0;
  start(0, false, personal);
});
listen($('#pause'), 'click', pause);
listen($('#pause-movie'), 'click', pause);
listen($('#skip-movie'), 'click', () => movies.end(true));
listen(window, 'keydown', (e) => {
  if (app.view !== 'movie' || e.repeat) return;
  if (e.code === 'Escape' || e.code === 'KeyP') pause();
  else if (['Space', 'Enter'].includes(e.code) && e.target.tagName !== 'BUTTON') {
    e.preventDefault();
    movies.end(true);
  }
});
listen($('#retry'), 'click', () =>
  start(app.fight.status === 'win' && checkpoint ? -1 : selectedPhase, true)
);
listen($('#again'), 'click', () => start(selectedPhase, true));
listen($('#resume'), 'click', resume);
let photoIndex = 0;
function showGuests(shift) {
  if (app.view !== 'intermission' || app.chapter !== 3 || !app.scene.registered.has('final-album'))
    return;
  photoIndex = (photoIndex + shift + guestIds.length) % guestIds.length;
  const bitmap = app.scene.textures.get('final-album').getSourceImage();
  $('#photo')
    .getContext('2d')
    .drawImage(bitmap, ...albumRect(photoIndex), 0, 0, 288, 512);
  $('#photo-position').textContent = 'Пивник  ·  ' + (photoIndex + 1) + ' / ' + guestIds.length;
  $('#guests').hidden = false;
}
listen($('#show-guests'), 'click', () => showGuests(0));
listen($('#photo-back'), 'click', () => showGuests(-1));
listen($('#photo-forward'), 'click', () => showGuests(1));
listen($('#close-photos'), 'click', () => {
  $('#guests').hidden = true;
});
listen($('#practice'), 'click', () => start(Number($('#training-phase').value), false, true));
for (const button of document.querySelectorAll('#choose,#recast'))
  listen(button, 'click', () => {
    sound.pause();
    sound.resetCar();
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
