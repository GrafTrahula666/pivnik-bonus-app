import { ground as G, clamp, nearSegment } from './rules.mjs';
import { span, upper } from './street.mjs';

// The last two stretches pass along a single facade on Engelsa, 55.
export const stops = [
  ['Удельный рынок', 'market', 'УДЕЛЬНЫЙ РЫНОК', 'mandarin fawn mandarin cracker candle mandarin'],
  ['У платформы', 'rail', 'УДЕЛЬНАЯ', 'cracker mandarin fawn candle mandarin cracker'],
  ['Удельный парк', 'park', 'УДЕЛЬНЫЙ ПАРК', 'fawn candle brute mandarin cracker'],
  ['LA Шаверма', 'shawarma', 'LA ШАВЕРМА', 'mandarin candle wreath fawn candle'],
  ['Парк Сосновка', 'sosnovka', 'ПАРК СОСНОВКА', 'fawn mandarin sack cracker candle'],
  ['Пивник Фест', 'fest', 'ПИВНИК ФЕСТ', 'cracker candle mug fawn mandarin cracker'],
  ['У «Пивника»', 'pub', 'ПИВНИК', 'mandarin fawn candle brute cracker'],
  ['Арка у бара', 'arch', '', 'wreath cracker mandarin fawn'],
];
export const finalSections = stops.map(([title]) => title);
export const finalFinish = span * stops.length;
export const finalWaves = stops.flatMap(([, , , line], zone) => {
  const group = line.split(' ');
  return group.map((kind, i) => ({
    kind,
    zone,
    x:
      zone * span +
      (zone ? 230 : 720) +
      (i * (zone === 7 ? 1160 : zone ? 1820 : 1360)) / (group.length - 1),
    lane: (i + zone) % 2 ? upper : G,
  }));
});
// No last ice bank in front of the guests. Both paths lead directly to the checkpoint.
export const finalIce = stops.flatMap((_, i) => {
  const obstacles = [[span * i + 830 + (i % 3) * 95, i % 2 ? upper : G]];
  if (i < stops.length - 1) obstacles.push([span * i + 1710 - (i % 3) * 70, i % 2 ? G : upper]);
  return obstacles;
});
export const finalHealth = [32, 32, 1000, 500, 500];

// The venue handles the deposit in person. This only controls the result message.
export function wonBarDeposit(s, practice) {
  return (
    !practice &&
    s.chapter === 3 &&
    s.status === 'win' &&
    s.phase === 4 &&
    s.hp === 0 &&
    s.phaseHealth[2] === 1000 &&
    s.phaseHealth[3] === 500 &&
    s.phaseHealth[4] === 500 &&
    s.stats.phases.join(',') === '1,2,3,4,5'
  );
}

export const finalPhases = [
  'Ёлка Апокалипсиса',
  'Стальные ветви',
  'Виталик',
  'Стас • Разнос',
  'Борис • Зверь',
];
export const coupTicks = 456,
  impactTick = 226;
export const inCutscene = (s) => s.chapter === 3 && s.phase === 2 && s.coup && s.intro > 0;
export const giantScale = [1, 1, 1, 1.06, 1.12];
export const splitY = (G + upper) / 2;
export const revealed = (s) => s.phase >= 2 && (!s.coup || s.intro <= coupTicks - impactTick);
export function finalStory(s) {
  if (s.status !== 'fight') return '';
  if (s.road) {
    const { zone, dist } = s.road;
    const x = dist - span * zone;
    if (zone === 0 && x > 1530 && x < 2260) return 'Дед вернул кегу. А где все?';
    if (zone === 3 && x > 390 && x < 1570) return 'Слышишь музыку? Все на фестивале!';
    if (zone === 5 && x > 1540 && x < 2270) return 'Все к арке! Ёлку зажгут в полночь.';
    if (zone === 6 && x > 1620 && x < 2240) return 'Наши у арки! • Фото гостей в паузе';
    return '';
  }
  if (s.intro) {
    if (inCutscene(s)) {
      const k = coupTicks - s.intro;
      if (k >= impactTick + 78 && k < coupTicks - 32) return 'А вам что, тоже надо?';
    }

    return '';
  }
  if (!s.phase && s.phaseTick < 132) return 'Уходи от тени шара!';
  if (s.phase === 1 && s.phaseTick < 132) return 'Смени ярус до удара ветвей!';
  if (s.move === 'crossfire' && s.clock < s.tell) return 'Клинки! В голубой просвет!';
  if (s.move === 'chains') {
    if (s.clock < s.tell) return 'Смени ярус • клинки на цепях!';
    if (s.clock >= s.tell + s.chainTurn && s.clock < s.tell + s.chainReturn)
      return 'Клинки возвращаются • смени ярус!';
  }
  if (s.phase >= 2 && s.move !== 'chains' && s.pattern >= 0 && s.pattern <= 1 && s.clock < s.tell)
    return 'В голубой просвет!';
  if (s.move === 'double' && s.clock > s.tell + 10 && s.clock < s.echo) return 'Второй удар!';
  return '';
}
export function setupFinal(s, phase) {
  if (phase === 3 || phase === 4) {
    s.phase = phase;
    s.stats.phases = [phase + 1];
  }
  Object.assign(s, {
    chapter: 3,
    twoTiers: true,
    phaseHealth: finalHealth,
    hp: finalHealth[s.phase],
    target: null,
    bodyX: 737,
    coupTicks,
    coup: false,
    impact: 0,
  });
  s.stats.landings = 0;
}

// Keep cues, collisions and animation on fixed 60 Hz ticks. Only Vitalik's
// attacks run at 1.10x. The opening to counterattack is unchanged.
const vitalikTicks = (ticks) => Math.round(ticks / 1.1);
const styles = [
  {
    moves: [['pinch', 'vertical'], 'chains', 'rush', 'uppercut'],
    follow: vitalikTicks(46),
    reach: 121,
    gap: 53,
    tell: 1 + vitalikTicks(60), // The first warning is shown on tick 1.
    recover: 65,
    flight: vitalikTicks(40),
    between: vitalikTicks(10),
    hold: vitalikTicks(51),
    shift: vitalikTicks(29),
    strike: vitalikTicks(15),
  },
  {
    moves: [['cross', 'pinch'], 'chains', 'clap', 'uppercut', ['vertical', 'cross'], 'rush'],
    follow: 43,
    reach: 148,
    gap: 39,
    tell: 51,
    recover: 50,
    flight: 34,
    between: 9,
    hold: 46,
  },
  {
    moves: [
      ['cross', 'vertical', 'cross'],
      'chains',
      'rush',
      'clap',
      'double',
      'uppercut',
      ['pinch', 'cross'],
      'double',
    ],
    follow: 41,
    reach: 160,
    gap: 28,
    tell: 47,
    recover: 41,
    flight: 28,
    between: 8,
    hold: 43,
  },
  {
    moves: [
      ['cross', 'cross', 'cross'],
      'chains',
      'double',
      'clap',
      'rush',
      ['cross', 'vertical', 'cross'],
      'double',
    ],
    follow: 39,
    reach: 166,
    gap: 23,
    tell: 45,
    recover: 35,
    flight: 23,
    between: 7,
    hold: 40,
  },
];

const bladeRadius = 32;

// Lock the entire volley at the first wind-up. The next warning starts only
// after every blade of the previous wave has left the playable rectangle.
function planCrossfire(s, moves, style, direction) {
  let x = s.player.x;
  let lane = s.lane;
  let start = 1;
  return moves.map((kind, i) => {
    const launch = i ? start + style.follow : s.tell;
    const end = launch + s.flight + 1;
    const rays = [];
    if (kind !== 'vertical') {
      const y = lane - 42;
      rays.push({ x0: -18, y0: y, x1: 978, y1: y }, { x0: 978, y0: y, x1: -18, y1: y });
      lane = G + upper - lane;
    }
    if (kind !== 'pinch') {
      const dir = x < 240 ? 1 : x > 720 ? -1 : i % 2 ? -direction : direction;
      // One vertical path crosses the last goal. The other, if present,
      // bounds the opposite edge of the new opening on the next tier.
      const width = kind === 'cross' ? s.gap + bladeRadius + 1 : 0;
      const center = kind === 'cross' ? x + dir * width : x;
      rays.push(
        { x0: center - width, y0: 38, x1: center - width, y1: 476 },
        { x0: center + width, y0: 476, x1: center + width, y1: 38 }
      );
      x = kind === 'cross' ? center : x + dir * Math.min(style.reach, 128);
    }
    const beat = { kind, start, launch, end, rays, goal: { x, lane } };
    start = end;
    return beat;
  });
}

export function crossfireAt(s, time = s.clock) {
  if (s.move !== 'crossfire' || !s.crossfire) return null;
  for (const beat of s.crossfire) {
    if (time >= beat.start && time < beat.end) return beat;
  }
  return null;
}

export function crossBladeAt(beat, index, time) {
  const ray = beat?.rays[index];
  if (!ray || time < beat.launch || time >= beat.end) return null;
  const u = (time - beat.launch) / (beat.end - beat.launch - 1);
  const dx = ray.x1 - ray.x0;
  const dy = ray.y1 - ray.y0;
  return { x: ray.x0 + u * dx, y: ray.y0 + u * dy, angle: Math.atan2(dy, dx) };
}

function prepare(s) {
  const p = s.player;
  const n = ++s.pattern;
  s.clock = 0;
  s.lane = p.y < splitY ? upper : G;
  s.marks = [p.x];
  if (s.phase === 0) {
    s.move = 'baubles';
    s.tell = 66;
    s.end = 150;
    s.marks[0] = clamp(p.x, 62, 898);
    if (n % 2) s.marks.push(s.marks[0] + (p.x < 480 ? 220 : -220));
  } else if (s.phase === 1) {
    s.move = n % 2 ? 'roots' : 'bough';
    s.tell = 58;
    s.end = 136;
    if (s.move === 'roots') s.marks.push(p.x + (p.x > 480 ? -216 : 216));
  } else {
    s.rage = s.phase === 4 && s.hp <= finalHealth[4] / 2;
    const style = styles[s.rage ? 3 : s.phase - 2];
    s.flight = style.flight;
    s.between = style.between;
    s.chainShift = style.shift ?? 29;
    s.chainTurn = s.flight + s.between + 1;
    s.chainReturn = s.chainTurn + style.hold;
    const move = style.moves[n % style.moves.length];
    s.move = Array.isArray(move) ? 'crossfire' : move;
    const direction = p.x < 240 ? 1 : p.x > 720 ? -1 : (n * 7 + Math.floor(n / 3)) % 5 < 2 ? 1 : -1;
    s.gap = style.gap;
    s.tell = style.tell;
    s.echo = s.tell + (s.rage ? 43 : 48);
    s.crossfire = s.move === 'crossfire' ? planCrossfire(s, move, style, direction) : null;
    if (s.crossfire) {
      s.marks = s.crossfire.map((beat) => beat.goal.x);
      s.rest = s.crossfire.at(-1).end;
    } else {
      const x = clamp(p.x + direction * style.reach, 85, 875);
      // A double hit shows both destinations before the first hit. The follow-up
      // is 98–108 units back on the opposite tier, within 29 ticks on foot.
      s.marks = [x, x - direction * (s.rage ? 108 : 98)];
      s.rest =
        s.move === 'chains'
          ? s.tell + s.chainReturn + s.chainTurn
          : s.move === 'double'
            ? s.echo + 12
            : s.tell + (style.strike ?? 15);
    }
    s.end = s.rest + (s.move === 'clap' ? 9 : style.recover);
    s.fromX = s.bodyX;
    s.toX =
      s.move === 'rush'
        ? s.fromX > 480
          ? 118
          : 842
        : s.move === 'uppercut'
          ? s.marks[0] > 480
            ? 205
            : 755
          : s.fromX;
  }
  s.events.push(s.move === 'rush' || s.move === 'bough' ? 'wind' : 'above');
}
export function echoing(s) {
  return s.move === 'double' && s.clock >= s.tell + 12;
}
export function safePoint(s) {
  if (s.move === 'crossfire') return (crossfireAt(s) ?? s.crossfire.at(-1)).goal;
  const second = echoing(s);
  return { x: s.marks[second ? 1 : 0], lane: second ? s.lane : s.lane === upper ? G : upper };
}
export function inDanger(s, x, y) {
  const off = Math.abs(x - s.marks[0]);
  const lane = y < splitY ? upper : G;
  switch (s.move) {
    case 'crossfire': {
      const beat = crossfireAt(s);
      if (!beat || s.clock < beat.launch) return false;
      for (let i = 0; i < beat.rays.length; i++) {
        const blade = crossBladeAt(beat, i, s.clock);
        if (nearSegment(blade.x, blade.y, x, y - 57, x, y - 16, bladeRadius)) return true;
      }
      return false;
    }
    case 'roots':
      return s.marks.some((mark) => Math.abs(mark - x) < 70);
    case 'bough':
      return lane === s.lane;
    case 'rush':
    case 'uppercut':
    case 'double': {
      const goal = safePoint(s);
      return Math.abs(x - goal.x) > s.gap || lane !== goal.lane;
    }
    case 'clap':
      return off > s.gap;
    default:
      return false;
  }
}
const causes = {
  roots: 'Корни Ёлки',
  bough: 'Взмах ветвей',
  rush: 'Рывок',
  clap: 'Ледяной хлопок',
  uppercut: 'Взмах цепей',
  double: 'Двойной разлом',
};
function expose(s, y, r) {
  s.target = { id: -1, x: s.bodyX, y, vx: 0, vy: 0, r };
}
function tree(s, insert, damage) {
  const k = s.clock;
  s.bodyX = 737;
  if (!s.phase) {
    // The travelling glass is a warning. Only the marked impact and its two
    // shards hurt. A player changing lanes cannot run into the telegraph.
    if (k === 1) s.events.push('throw');
    if (k === s.tell) {
      for (const x of s.marks) {
        for (const dir of [-1, 1])
          insert(s, s.hazards, {
            kind: 'shard',
            cause: 'Осколок шара',
            x: x + dir * 16,
            y: s.lane - 20,
            r: 9,
            vx: dir * 4.6,
            vy: -2.3,
            gravity: 0.115,
            life: 42,
          });
      }
      s.events.push('blast');
    }
    if (
      k >= s.tell &&
      k < s.tell + 9 &&
      s.marks.some((x) => Math.abs(s.player.x - x) < 61) &&
      Math.abs(s.player.y - s.lane) < 73
    )
      damage(s, 'Стеклянный шар');
    s.weak = k >= s.tell + 24;
    expose(s, G - 121, 58);
  } else {
    if (k === s.tell) {
      s.impact = 10;
      s.events.push('slam');
    }
    if (k >= s.tell && k < s.tell + 18 && inDanger(s, s.player.x, s.player.y))
      damage(s, causes[s.move]);
    if (k >= s.tell + 18) {
      s.weak = true;
      expose(s, G - 129, 62);
    }
  }
}
// The renderer and hit test use the very same path. Each blade stays at the
// far edge while the return lane lights up. The chains themselves are harmless.
export function bladeAt(s, index, time = s.clock) {
  const t = time - s.tell - s.between * index;
  if (t < 0 || t > s.chainReturn + s.flight) return null;
  const back = t >= s.chainReturn;
  const u = clamp((back ? t - s.chainReturn : t) / s.flight, 0, 1);
  const side = s.fromX > 480 ? -1 : 1;
  const start = s.fromX + side * (index ? -48 : 54);
  const edge = side > 0 ? 946 : 14;
  const x = start + (edge - start) * (back ? 1 - u : u);
  const y0 = s.lane - 42;
  const y1 = G + upper - s.lane - 42;
  const shift = clamp((time - s.tell - s.chainTurn) / s.chainShift, 0, 1);
  const y = y0 + (y1 - y0) * shift + Math.sin(u * Math.PI) * (index ? 14 : -14);
  return { x, y, back, active: t <= s.flight || back };
}
function sweep(s, damage) {
  if (s.clock === s.tell + s.chainTurn) s.events.push('wind');
  for (let i = 0; i < 2; i++) {
    const t = s.clock - s.tell - s.between * i;
    if (t === 0 || t === s.chainReturn) s.events.push('throw');
    const blade = bladeAt(s, i);
    if (!blade?.active) continue;
    const p = s.player;
    if (nearSegment(blade.x, blade.y, p.x, p.y - 57, p.x, p.y - 16, bladeRadius))
      damage(s, blade.back ? 'Возврат клинка' : 'Летящий клинок');
  }
}
function fury(s, damage) {
  const k = s.clock;
  const turn = clamp((k - s.tell) / (s.rest - s.tell - 1), 0, 1);
  s.bodyX = s.fromX + (s.toX - s.fromX) * turn;
  if (s.move === 'chains') sweep(s, damage);
  else if (s.move === 'crossfire') {
    const beat = crossfireAt(s);
    if (beat?.start === k && k > 1) s.events.push('wind');
    if (beat?.launch === k) s.events.push('throw');
    if (inDanger(s, s.player.x, s.player.y)) damage(s, 'Перекрёстные клинки');
  } else {
    const combo = s.move === 'double';
    if (k === s.tell || (combo && k === s.echo)) {
      s.impact = 10;
      s.events.push(s.move === 'clap' ? 'blast' : 'slam');
    }
    const impact = combo
      ? (k >= s.tell && k < s.tell + 12) || (k >= s.echo && k < s.rest)
      : k >= s.tell && k < s.rest;
    if (impact && inDanger(s, s.player.x, s.player.y)) damage(s, causes[s.move]);
  }
  if (k >= s.rest && s.move !== 'clap') {
    s.weak = true;
    expose(s, G - 125, 54);
  }
}
export function finalBoss(s, insert, damage) {
  s.target = null;
  s.weak = false;
  if (s.bossFlash) s.bossFlash--;
  if (s.impact) s.impact--;
  if (s.intro) {
    s.intro--;
    if (s.phase >= 3 && s.intro === 46) s.events.push('slam');
    s.bodyX = 737;
    if (s.coup && s.phase === 2) {
      const f = coupTicks - s.intro;
      if (f === impactTick - 21) s.events.push('wind');
      if (f === impactTick) {
        s.events.push('slam', 'blast');
        s.impact = 13;
      }
      if (f === coupTicks - 33) s.events.push('above');
    }
    return;
  }
  if (s.pattern < 0 || s.clock >= s.end) prepare(s);
  s.phaseTick++;
  s.clock++;
  if (s.phase >= 2) fury(s, damage);
  else tree(s, insert, damage);
}
