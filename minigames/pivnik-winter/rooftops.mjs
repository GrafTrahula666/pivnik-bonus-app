import { RULES, ground as G, nearSegment, clamp } from './rules.mjs';
import { createFight, step as simulate } from './fight.mjs';
import {
  setupFinal,
  finalBoss,
  finalFinish,
  finalWaves,
  finalIce,
  finalSections,
  finalStory,
} from './finale.mjs';
import { startStreet, upper, span, scroll, arrive } from './street.mjs';
import { finalAttack, finalElite, finalKinds } from './final-minions.mjs';

export const roofSections = [
  'За Пивником',
  'Фермское, 36',
  'Метро «Удельная»',
  'Money Honey',
  'Новый год в Пивнике',
  'Над каналом',
  'Исаакиевский купол',
  'Над Невой',
];
// Lines are tied to the route, so the player stays in control while reading.
export function storyLine(s) {
  if (s.chapter === 3) return finalStory(s);
  if (s.chapter !== 2 || s.status !== 'fight') return '';
  if (!s.road) {
    if (s.phase === 0 && s.phaseTick < 145 && !s.intro)
      return 'Дед Мороз • «А я думал, мне оставили!»';
    if (s.move === 'blizzard' && s.clock < 87) return 'Встань под голубую руну!';
    return '';
  }
  const { dist, zone } = s.road;
  const x = dist - span * zone;
  if (zone === 0 && s.tick >= 146 && x < 1980) return 'Снеговика одолели. А пиво в баре забыли!';
  if (zone === 1 && x > 300 && x < 1390) return 'Назад в «Пивник»!';
  if (zone === 4 && x > 350 && x < 1610) return 'Каролина • «Вашу кегу Дед увёз!»';
  if (zone === 5 && x > 260 && x < 1500) return 'След от саней ведёт на крыши…';
  if (zone === 6 && x > 1040 && x < 1910) return 'Кирилл и Виталик • «Да мы тут сидим, курим»';
  return '';
}
export const roofFinish = roofSections.length * span;
export const frostPhases = ['Ночная упряжка', 'Конфетный залп', 'Сердце метели'];
export const frostHealth = [44, 38, 58];
export const roofKinds = {
  elf: ['Эльф с бутылкой', 2, 20, 30],
  mimic: ['Зубастый подарок', 2.4, 25, 26],
  flake: ['Снежинка', 1.65, 20, 0],
  rotor: ['Вертушка', 1.8, 21, 0],
  gunner: ['Эльф-канонир', 2.3, 21, 30],
  witch: ['Ледяная ведьма', 2.35, 22, 32],
  golem: ['Ледяной голем', 5.2, 31, 39],
  stag: ['Рогатый олень', 4.7, 33, 38],
};
const formations = [
  'elf flake elf mimic rotor',
  'elf mimic flake elf gunner mimic',
  'rotor elf gunner flake mimic witch elf',
  'gunner flake witch mimic elf rotor gunner',
  'elf rotor mimic flake witch mimic elf',
  'witch gunner golem rotor elf',
  'flake mimic stag witch gunner',
  'rotor witch elf golem flake gunner',
];
export const roofWaves = formations.flatMap((line, zone) => {
  const group = line.split(' ');
  return group.map((kind, i) => ({
    kind,
    zone,
    x: zone * span + (zone ? 260 : 680) + (i * (zone ? 1860 : 1430)) / (group.length - 1),
    lane: (i + zone) % 3 === 1 ? upper : G,
  }));
});
// Icicles alternate between the two traversable paths. Never block both at once.
export const roofIce = [
  [1060, G],
  [1980, upper],
  [2930, G],
  [3880, upper],
  [4910, upper],
  [6530, G],
  [7440, G],
  [8930, upper],
  [9670, upper],
  [11030, G],
  [11880, G],
  [13330, upper],
  [14130, upper],
  [15360, G],
  [16680, G],
  [17890, upper],
];

export function createChapter(mode, seed, phase, id, chapter = 1) {
  const s = createFight(mode, seed, phase, id);
  if (chapter === 2) {
    s.chapter = 2;
    s.twoTiers = true;
    s.phaseHealth = frostHealth;
    s.hp = frostHealth[s.phase];
    s.target = null;
    s.bodyX = 733;
    s.head.x = 1160;
    s.head.y = 191;
    s.stats.landings = 0;
  }
  if (chapter === 3) setupFinal(s, phase);
  if (phase === -1) startStreet(s);
  return s;
}
export function step(s, input) {
  simulate(s, input, s.chapter === 2 || s.chapter === 3 ? chapterStep : undefined);
}

const elite = (k) => k === 'golem' || k === 'stag' || finalElite(k);
function spawn(s, insert, kind, x, lane, zone = -1) {
  const [name, hp, r, offset] = roofKinds[kind] ?? finalKinds[kind];
  const y = offset ? lane - offset : lane === upper ? 164 : 288;
  return insert(s, s.mobs, {
    kind,
    zone,
    name,
    hp,
    r,
    offset,
    x,
    y,
    baseY: y,
    vx: 0,
    vy: 0,
    hit: 0,
    dying: 0,
    dir: -1,
    armed: false,
    air: !offset,
    burn: 0,
    tagUntil: 0,
    streak: 0,
    pose: 1,
    lastHit: -100,
    counted: false,
    wind: 0,
    aimY: 0,
    mark: 0,
  });
}
function launch(s, insert, kind, cause, x, y, vx, vy, r, gravity = 0, life = 190) {
  return insert(s, s.hazards, {
    kind,
    cause,
    x,
    y,
    vx,
    vy,
    r,
    gravity,
    life,
    mark: 0,
    armed: false,
  });
}
function roadWave(s, insert, damage) {
  const road = s.road;
  const final = s.chapter === 3;
  const end = final ? finalFinish : roofFinish;
  scroll(s, end - 788, final ? finalSections.length : roofSections.length);
  if (road.dist >= end) return arrive(s);
  for (const [x, lane] of final ? finalIce : roofIce) {
    const dx = Math.abs(x - road.dist);
    if (dx < 42 && s.player.y <= lane + 8 && s.player.y > lane - 33 + Math.max(0, dx - 15) * 0.8)
      damage(s, 'Ледяные шипы');
  }
  const next = (final ? finalWaves : roofWaves)[road.next];
  if (!next || next.x - road.camera > 941) return;
  if (s.mobs.some((m) => m.active && (elite(next.kind) || elite(m.kind)))) return;
  // A queued enemy must always enter ahead of the player, even after a dash.
  const x = Math.max(790, next.x - road.camera);
  if (spawn(s, insert, next.kind, x, next.lane, next.zone)) road.next++;
}
function minions(s, insert, damage) {
  const p = s.player;
  for (const m of s.mobs) {
    if (!m.active) continue;
    if (m.dying) {
      if (!--m.dying) m.active = false;
      continue;
    }
    if (m.hit) m.hit--;
    const k = m.kind,
      t = ++m.age % 156;
    if (finalKinds[k]) {
      finalAttack(s, m, insert, damage, launch, spawn);
      continue;
    }
    const wind = k === 'elf' || k === 'mimic' ? 39 : 15;
    const u = t - wind - (elite(k) ? 42 : 33);
    if (t === wind) {
      m.armed = true;
      // Target in world space, including the player's advance while the spell charges.
      m.mark = k === 'witch' ? clamp(p.x + p.vx * 53, 32, 918) : m.x;
      s.events.push(k === 'witch' || k === 'flake' ? 'above' : 'wind');
    }
    if (u === 0) {
      m.armed = false;
      if (k === 'witch') launch(s, insert, 'shard', m.name, m.mark, 75, 0, 7, 12, 0.12);
      if (k === 'gunner') launch(s, insert, 'mint', m.name, m.x - 26, m.y, -6.8, 0, 11);
      if (k === 'golem')
        launch(s, insert, 'surge', m.name, m.x - 30, m.y + m.offset - 15, -5.3, 0, 14);
      if (k === 'rotor') launch(s, insert, 'cork', m.name, m.x - 19, m.y, -2.4, 3.5, 11, 0.2);
      if (k === 'flake')
        for (const dx of [-16, 16])
          launch(s, insert, 'shard', m.name, m.x + dx, m.y, 0, 5, 9, 0.11);
      s.events.push(elite(k) ? 'slam' : 'throw');
    }
    const lunge = u >= 0 && u < 23;
    let dx = m.armed ? 0 : -1.32,
      dy = 0;
    if (k === 'elf') dx = m.armed ? Math.sin(t * 0.31) * 1.7 : lunge ? -7 : -1.8;
    if (k === 'mimic') {
      dx = m.armed ? Math.sin(t * 2) * 2 : lunge ? -5.5 : -1.4;
      if (u >= 0 && u < 33) dy = -Math.sin((u * Math.PI) / 33) * 84;
    }
    if (k === 'rotor') {
      dx = t < 24 || lunge ? -5.2 : -1;
      dy = Math.sin(m.age / 9) * 20;
    }
    if (k === 'flake') {
      dx = m.armed ? 0 : -2.65;
      dy = Math.sin(m.age / 14) * 22;
    }
    if (k === 'stag') {
      if (u >= 0 && u < 36) dx = -10.8;
      if (u >= 36) dx = 0;
    }
    if (k === 'witch' || k === 'gunner') dx *= 0.6;
    m.pose = m.armed
      ? 5
      : k === 'stag' && u >= 36
        ? 7
        : lunge
          ? 6
          : 1 + (Math.floor(m.age / 6) % 4);
    m.vx = dx;
    m.vy = m.baseY + dy - m.y;
    m.x += dx;
    m.y += m.vy;
    if (m.x < -65 || (m.zone < 0 && m.age > 150)) m.active = false;
    else if (m.age > 24 && nearSegment(m.x, m.y, p.x, p.y - 57, p.x, p.y - 16, m.r + 9))
      damage(s, m.name);
  }
}

function pattern(s) {
  const phase = s.phase;
  s.pattern++;
  s.clock = 0;
  s.lane = s.player.upper ? upper : G;
  s.move =
    phase === 0
      ? 'ride'
      : phase === 1
        ? s.pattern % 2
          ? 'lob'
          : 'line'
        : s.pattern % 2
          ? 'blizzard'
          : 'surf';
  s.end = [302, 196, 218][phase];
  const aim = clamp(s.player.x, 100, 860);
  s.marks = [aim];
  if (s.move === 'lob') s.marks.push(aim + (aim < 480 ? 202 : -202));
  if (s.move === 'blizzard') {
    // At most 182px to shelter with 1.5s notice. Both tiers share this gap.
    s.marks[0] = clamp(aim + (aim < 480 ? 182 : -182), 115, 845);
  }
  s.events.push(phase === 0 ? 'bells' : s.move === 'line' ? 'wind' : 'above');
}
function sleigh(s, insert) {
  const k = s.clock,
    reverse = s.pattern % 2 === 1;
  const x = 1190 - k * 5,
    y = 172 + 29 * Math.sin(k / 32);
  const head = s.head;
  head.vx = reverse ? 5 : -5;
  head.vy = y - head.y;
  head.x = reverse ? 960 - x : x;
  head.y = y;
  s.bodyPose = 1 + (Math.floor(k / 12) % 4);
  const toss = (k - 65) % 61;
  if (k >= 65 && k <= 212 && toss < 20) s.bodyPose = toss < 12 ? 5 : 6;
  if (k >= 65 && k <= 212 && toss === 12) {
    const mark = clamp(s.player.x, 62, 898),
      lane = s.player.upper ? upper : G;
    const time = 46,
      g = 0.21,
      fromY = head.y - 26;
    const box = launch(
      s,
      insert,
      'parcel',
      'Взрыв подарка',
      head.x,
      fromY,
      (mark - head.x) / time,
      (lane - 18 - fromY) / time - (g * (time - 1)) / 2,
      14,
      g,
      time + 47
    );
    if (box) Object.assign(box, { mark, lane });
    s.events.push('throw');
  }
  if (head.x > 45 && head.x < 915) {
    s.weak = toss >= 12 && toss < 32;
    s.target = { id: -1, air: true, x: head.x, y: head.y, vx: head.vx, vy: head.vy, r: 51 };
  }
}
function sweets(s, insert) {
  const k = s.clock,
    arc = s.move === 'lob';
  const lift = clamp(Math.min(k, s.end - k) / 34, 0, 1);
  s.head.y = G + (s.lane - G) * lift * lift * (3 - 2 * lift);
  s.bodyPose = k < 18 ? 1 : k < 34 ? 2 : k < 61 ? (arc ? 5 : 3) : k < 89 ? (arc ? 6 : 4) : 7;
  if (arc && k === 61) {
    for (const x of s.marks) {
      const dt = 67,
        g = s.lane === G ? 0.22 : 0.13,
        start = s.lane - 128;
      launch(
        s,
        insert,
        'mint',
        'Конфетный залп',
        s.bodyX - 106,
        start,
        (x - (s.bodyX - 106)) / dt,
        (s.lane - start - 24) / dt - (g * (dt - 1)) / 2,
        15,
        g,
        dt + 4
      );
    }
    s.events.push('throw');
  }
  if (!arc && (k === 61 || k === 77)) {
    const x = s.bodyX - 103;
    launch(s, insert, 'mint', 'Конфетная очередь', x, s.lane - 33, -7.3, 0, 15);
    s.events.push('throw');
  }
  s.weak = k >= 95;
}
function storm(s, insert, damage) {
  const k = s.clock;
  const cast = s.move === 'blizzard';
  s.bodyPose = k < 20 ? 1 : k < 37 ? 2 : k < 61 ? 3 : cast ? 5 : 4;
  if (!cast && (k === 61 || k === 125)) {
    const lane = k === 61 ? s.lane : s.lane === G ? upper : G;
    launch(s, insert, 'surge', 'Волна посоха', s.bodyX - 80, lane - 15, -5.45, 0, 15);
    s.events.push('slam');
    s.impact = 12;
  }
  if (cast && k >= 94 && k <= 118 && Math.abs(s.player.x - s.marks[0]) > 104)
    damage(s, 'Метель вне руны');
  if (k >= 141) {
    s.bodyPose = 6;
    s.weak = true;
  }
}
function frost(s, insert, damage) {
  s.target = null;
  s.weak = false;
  if (s.bossFlash) s.bossFlash--;
  if (s.impact) s.impact--;
  if (s.intro) {
    s.intro--;
    if (!s.phase) {
      s.head.x = 1190;
      s.head.y = 172;
      if (s.intro === 36 || s.intro === 10) s.events.push('bells');
    }
    return;
  }
  if (s.pattern < 0 || s.clock >= s.end) pattern(s);
  s.clock++;
  s.phaseTick++;
  if (!s.phase) sleigh(s, insert);
  else {
    s.bodyX = 733;
    if (s.phase === 1) sweets(s, insert);
    else storm(s, insert, damage);
    // The sleigh team is scenery. Only the rider or the exposed boss can take damage.
    if (s.weak || (s.phase === 2 && s.clock < 55))
      s.target = {
        id: -1,
        x: s.bodyX,
        y: (s.phase === 1 ? s.head.y : G) - 106,
        vx: 0,
        vy: 0,
        r: 46,
      };
  }
  if (
    s.clock === (s.phase === 0 ? 230 : 132) &&
    s.pattern % 2 === 0 &&
    !s.mobs.some((m) => m.active)
  ) {
    spawn(s, insert, ['elf', 'rotor', 'mimic'][s.phase], 934, s.player.upper ? G : upper);
    s.events.push('mob');
  }
}
function hazards(s, damage) {
  const p = s.player;
  for (const h of s.hazards) {
    if (!h.active) continue;
    h.age++;
    h.x += h.vx;
    h.y += h.vy;
    h.vy += h.gravity || 0;
    if (h.kind === 'parcel') {
      if (h.age === 46) Object.assign(h, { x: h.mark, y: h.lane - 18, vx: 0, vy: 0, gravity: 0 });
      if (h.age < 81) continue;
      if (h.age === 81) s.events.push('blast');
      h.r = 66;
    }
    if (nearSegment(h.x, h.y, p.x, p.y - 59, p.x, p.y - 15, h.r + RULES.hero.radius))
      damage(s, h.cause);
    if (h.age >= h.life || h.x < -55 || h.x > 1015 || h.y > G + 20) h.active = false;
  }
}
function chapterStep(s, insert, damage) {
  if (s.road) roadWave(s, insert, damage);
  else if (s.chapter === 3) finalBoss(s, insert, damage);
  else frost(s, insert, damage);
  minions(s, insert, damage);
  hazards(s, damage);
}
