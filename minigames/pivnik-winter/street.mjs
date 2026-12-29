import { ground as G, clamp, nearSegment, RULES } from './rules.mjs';

export const sections = [
  'Набережная',
  'У моста',
  'Витрины',
  'Трамвайная линия',
  'Фермское, 36',
  'Палата',
  'Shrimp Pub',
  'Энгельса, 55',
];
export const span = 2300,
  finishX = span * sections.length;
export const upper = 244,
  spikes = [],
  waves = [];
export { kinds as streetKinds };
const kinds = {
  cookie: ['Пряник', 1.45, 22, 25],
  hopper: ['Снеговичок', 1.9, 22, 28],
  soldier: ['Солдатик', 2, 19, 32],
  bauble: ['Ёлочный шар', 1.35, 21, 0],
  skull: ['Ледяной череп', 1.25, 22, 0],
  bell: ['Колокольчик', 1.6, 20, 0],
  kettle: ['Самовар', 2.2, 24, 31],
  barrel: ['Бочка', 2.5, 26, 30],
};
// The route is measured in world pixels. Only active combatants and shots use camera-local coordinates.
const plan = [
  ['cookie hopper cookie bauble cookie hopper', [900, 1830]],
  ['soldier bauble cookie hopper bauble soldier cookie', [550, 1490]],
  ['kettle cookie skull hopper kettle bauble soldier', [830, 1730]],
  ['barrel soldier skull cookie kettle hopper barrel skull', [490, 1340, 2110]],
  ['bell hopper soldier skull bauble barrel cookie bell', [710, 1620]],
  ['skull kettle hopper soldier bell cookie barrel bauble', []],
  ['soldier bell hopper cookie skull kettle bauble', [540]],
  ['hopper cookie bell barrel soldier skull kettle', [470]],
];
for (const [zone, [sequence, ice]] of plan.entries()) {
  const start = zone * span;
  for (const x of ice) spikes.push(start + x);
  const enemies = sequence.split(' ');
  for (const [i, kind] of enemies.entries()) {
    const x = start + (zone === 0 ? 620 : 220) + i * (zone === 0 ? 291 : 255);
    const floor = (i + zone) % 3 === 1 ? upper : G;
    waves.push({ kind, x, zone, y: kinds[kind][3] ? floor - kinds[kind][3] : i % 2 ? 175 : 303 });
  }
}

export function startStreet(s) {
  s.road = {
    remaining: plan.slice(6).map(([m]) => m.split(' ').length),
    fire: 0,
    grannyAge: 0,
    blast: 0,
    ready: false,
    camera: 0,
    zone: 0,
    next: 0,
    chain: 0,
    chainTicks: 0,
    peak: 0,
    dist: s.player.x,
  };
  s.intro = 0;
  s.stats.kills = 0;
  s.stats.roadTicks = 0;
  s.stats.landings = 0;
  return s;
}
export function floorAt(s, fromY) {
  return (s.road || s.twoTiers) && s.player.upper && fromY <= upper ? upper : G;
}
// Background and hit targets share the same tracking points. Hold each pub in view until cleared.
const pub = 6 * span + 1080,
  balcony = 7 * span + 1120;
const tracking = [
  [0, 0],
  [4200, 1220],
  [8500, 2800],
  [10300, 3540],
  [12500, 5040],
  [pub, 6830],
  [balcony, 8520],
  [finishX - 788, 8880],
];
export function pan(camera) {
  for (let i = 1; i < tracking.length; i++) {
    const [x, y] = tracking[i];
    if (camera <= x) {
      const [x0, y0] = tracking[i - 1];
      return y0 + ((y - y0) * (camera - x0)) / (x - x0);
    }
  }
  return 8880;
}
export const sill = 113;
export const balconyX = (r) => 8200 + 1052 - pan(r.camera);
function venues(s, insert) {
  const r = s.road,
    p = s.player;
  if (r.camera >= pub && !r.remaining[0]) {
    if (!r.fire) s.events.push('blast');
    r.fire++;
  }
  if (r.blast) {
    r.blast++;
    return;
  }
  if (balconyX(r) > 975) return;
  r.grannyAge++;
  if (!r.remaining[1] && r.camera === balcony) {
    if (!r.ready) {
      r.ready = true;
      r.volleyStart = s.uid;
      p.fireCd = 0;
    }
    return;
  }
  const beat = r.grannyAge % 93;
  if (beat === 1) s.events.push('shout');
  if (beat !== 33) return;
  const x = balconyX(r) - 27,
    y = sill - 38,
    flight = 49,
    gravity = 0.19;
  insert(s, s.hazards, {
    kind: 'egg',
    cause: 'Яйцо с балкона',
    x,
    y,
    vx: (p.x - x) / flight,
    vy: (p.y - 36 - y) / flight - (gravity * (flight - 1)) / 2,
    r: 11,
    life: 95,
  });
  s.events.push('throw');
}
export function breakBalcony(s, q, x, y) {
  const r = s.road;
  if (
    !r?.ready ||
    q.id <= r.volleyStart ||
    q.kind === 'ring' ||
    q.kind === 'strike' ||
    !nearSegment(balconyX(r), sill - 29, x, y, q.x, q.y, 48 + q.radius)
  )
    return false;
  r.blast = 1;
  r.ready = false;
  s.events.push('blast');
  for (const a of s.hazards) if (a.kind === 'egg') a.active = false;
  return true;
}
export function scroll(s, endpoint, count = sections.length) {
  const road = s.road,
    p = s.player;
  const limit = endpoint ?? (road.fire < 62 ? pub : road.blast < 114 ? balcony : finishX - 788);
  const shift = Math.min(clamp(p.x - 310, 0, 8.15), limit - road.camera);
  if (road.camera + shift === limit && limit !== span * count - 788)
    p.x = Math.min(p.x, 601 + shift);
  if (shift) {
    road.camera += shift;
    p.x -= shift;
    for (const slots of [s.mobs, s.shots, s.hazards, s.fx])
      for (const a of slots)
        if (a.active) {
          a.x -= shift;
          if (a.armed) a.mark -= shift;
        }
    if (s.orbit) s.orbit.anchor.x -= shift;
  }
  road.dist = p.x + road.camera;
  road.zone = Math.min(count - 1, Math.floor(road.dist / span));
  if (road.chainTicks > 0 && !--road.chainTicks) road.chain = 0;
}
export function knockout(s, m, fx) {
  if (!s.road || m.counted) return;
  m.counted = true;
  s.stats.kills++;
  const road = s.road;
  if (!s.chapter && m.zone >= 6) road.remaining[m.zone - 6]--;
  road.chain++;
  road.chainTicks = 104;
  road.peak = Math.max(road.peak, road.chain);
  s.events.push('burst');
  for (let i = 0; i < 4; i++) {
    const a = ((i + 0.13 * m.id) * Math.PI) / 2;
    const bit = fx(s, m.x + Math.cos(a) * 12, m.y + Math.sin(a) * 12, i % 2 ? 6 : 8, 10 + i * 2);
    if (bit && !(i % 2))
      Object.assign(bit, { spark: true, vx: Math.cos(a) * 3.1, vy: Math.sin(a) * 3.1 - 1.6 });
  }
}
function spawn(s, insert) {
  const a = waves[s.road.next];
  if (!a || a.x - s.road.camera > 941 || s.mobs.every((m) => m.active)) return;
  const [name, hp, r, offset] = kinds[a.kind];
  insert(s, s.mobs, {
    name,
    kind: a.kind,
    zone: a.zone,
    hp,
    r,
    offset,
    baseY: a.y,
    x: Math.max(450, a.x - s.road.camera),
    y: a.y,
    vx: 0,
    vy: 0,
    dir: -1,
    hit: 0,
    dying: 0,
    armed: false,
    air: !offset,
    burn: 0,
    tagUntil: 0,
    streak: 0,
    lastHit: -100,
    counted: false,
  });
  s.road.next++;
}
function attack(s, m, insert) {
  const p = s.player,
    t = m.age % 144,
    k = m.kind;
  const wind = k === 'cookie' ? 86 : k === 'kettle' || k === 'barrel' || k === 'bell' ? 18 : 35;
  const strike = wind + 34;
  if (t === wind) {
    m.mark = clamp(p.x + Math.max(0, p.vx) * 33, 30, 920);
    m.armed = true;
    m.aim = Math.atan2(p.y - 40 - m.y, p.x - m.x);
    s.events.push('wind');
  }
  if (t === strike) {
    m.armed = false;
    const shot = (vx, vy, art, offset = 0) =>
      insert(s, s.hazards, {
        kind: 'street',
        cause: m.name,
        art,
        x: m.x - 19,
        y: m.y + offset,
        vx,
        vy,
        r: 11,
        life: 153,
      });
    if (k === 'kettle') shot(-6.1, 0, 'magic9');
    if (k === 'barrel') shot(-6.7, 0, 'effects1', -3);
    if (k === 'bell') {
      shot(-5.3, -1.7, 'magic2');
      shot(-5.3, 1.7, 'magic2');
    }
    s.events.push('throw');
  }
  const u = t - strike,
    lunging = u >= 0 && u < 22;
  let vx = -1.42,
    vy = 0;
  switch (k) {
    case 'cookie':
      vx = lunging ? -5.7 : -2;
      break;
    case 'soldier':
      vx = m.armed ? 0 : lunging ? -7.6 : -1.45;
      break;
    case 'hopper':
      vx = lunging ? -4.1 : -1.6;
      vy = m.baseY - (u >= 0 && u < 54 ? Math.sin((u * Math.PI) / 54) * 129 : 0) - m.y;
      break;
    case 'bauble':
      vx = lunging ? -4.3 : -1.55;
      vy =
        m.baseY +
        (u >= 0 && u < 69
          ? Math.sin((u * Math.PI) / 69) * (G - 31 - m.baseY)
          : Math.sin((t * Math.PI) / 72) * 14) -
        m.y;
      break;
    case 'skull':
      vx = lunging ? Math.min(-3, Math.cos(m.aim) * 9) : -1.9;
      vy = lunging ? Math.sin(m.aim) * 8 : clamp((p.y - 95 - m.y) * 0.028, -1.5, 1.5);
      break;
    case 'kettle':
    case 'barrel':
      vx = m.armed ? 0 : -0.62;
      break;
    case 'bell':
      vx = -1.35;
      vy = m.baseY + Math.sin((t * Math.PI) / 36) * 32 - m.y;
      break;
  }
  m.vx = vx;
  m.vy = vy;
  m.x += vx;
  m.y = clamp(m.y + vy, 85, G - (m.offset || 22));
  m.pose = m.armed ? 5 : lunging ? 6 : 1 + (Math.floor(m.age / 6) % 4);
}
export function arrive(s) {
  const p = s.player,
    road = s.road;
  s.stats.roadTicks = s.tick;
  s.stats.peak = road.peak;
  for (const slots of [s.mobs, s.shots, s.hazards, s.fx]) for (const a of slots) a.active = false;
  s.road = null;
  s.intro = RULES.intro;
  s.orbit = null;
  s.aimLock = 0;
  s.lockTicks = 0;
  Object.assign(p, {
    x: 184,
    y: G,
    vx: 0,
    vy: 0,
    grounded: true,
    upper: false,
    rise: false,
    buffer: 0,
    facing: 1,
    hp: RULES.hero[s.mode],
    inv: 0,
    hurt: 0,
    cast: 0,
    superPose: 0,
    dash: 0,
    dashCd: 0,
    landing: 0,
    fireCd: 0,
  });
  s.events.push('phase');
}

export function streetStep(s, insert, damage) {
  scroll(s);
  const p = s.player,
    road = s.road;
  venues(s, insert);
  if (road.blast > 113 && road.dist >= finishX) return arrive(s);
  for (const x of spikes) {
    const dx = Math.abs(x - road.dist);
    // The central spike is tall, the outer shards slope down towards the snow.
    if (dx >= 43) continue;
    const height = s.version === 3 ? 35 : 35 - Math.max(0, dx - 16) * 0.85;
    if (G - p.y < height) damage(s, 'Ледяные шипы');
  }
  spawn(s, insert);
  for (const m of s.mobs) {
    if (!m.active) continue;
    if (m.dying) {
      if (!--m.dying) m.active = false;
      continue;
    }
    if (m.hit) m.hit--;
    m.age++;
    attack(s, m, insert);
    if (m.x < -64 && m.zone >= 6) {
      m.x = 963;
      m.y = m.baseY;
      m.age = 0;
      m.armed = false;
    }
    if (m.x < -64) {
      m.active = false;
      continue;
    }
    if (
      m.age > 24 &&
      nearSegment(m.x, m.y, p.x, p.y - 57, p.x, p.y - 16, m.r + RULES.hero.radius - 3)
    )
      damage(s, m.name);
  }
}
