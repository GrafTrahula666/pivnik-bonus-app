import { nearSegment, clamp } from './rules.mjs';

// Display name, health, contact radius and centre above the floor (0 for flying).
export const finalKinds = {
  mandarin: ['Мандарин', 1.6, 21, 25],
  fawn: ['Оленёнок', 1.65, 20, 0],
  cracker: ['Щелкунчик', 2, 20, 30],
  candle: ['Свеча', 2.15, 20, 28],
  brute: ['Пряничный громила', 4.2, 30, 36],
  wreath: ['Венок', 3.8, 29, 34],
  sack: ['Мешок', 4.6, 31, 39],
  mug: ['Пивная кружка', 4.3, 31, 38],
};
export const finalElite = (kind) => ['brute', 'wreath', 'sack', 'mug'].includes(kind);

function cast(s, m, insert, launch) {
  const x = m.x - 18,
    y = m.y - 12;
  if (m.kind === 'cracker') {
    const angle = Math.atan2(m.aimY - y, m.mark - x);
    launch(s, insert, 'mint', m.name, x, y, Math.cos(angle) * 7.3, Math.sin(angle) * 7.3, 11);
  } else {
    const ticks = 49,
      gravity = 0.28;
    const vy = (m.aimY - y) / ticks - gravity * (ticks - 1) * 0.5;
    launch(s, insert, 'ember', m.name, x, y, (m.mark - x) / ticks, vy, 10, gravity, 75);
  }
}

// The camera also translates armed targets. Lock the cue in world space,
// so stopping, changing levels, or reversing after the warning can evade it.
export function finalAttack(s, m, insert, damage, launch, spawn) {
  const k = m.kind,
    p = s.player;
  const caster = k === 'cracker' || k === 'candle';
  const heavy = finalElite(k);
  if (
    !m.wind &&
    (caster || k === 'sack' ? m.age >= 13 : m.x - p.x < (k === 'brute' || k === 'mug' ? 330 : 440))
  ) {
    m.wind = m.age;
    m.mark = clamp(p.x + Math.max(0, p.vx) * (k === 'candle' ? 58 : 45), 26, 925);
    m.aimY = p.y - 33;
    s.events.push('wind');
  }
  const u = m.wind ? m.age - m.wind - (heavy ? 34 : caster ? 32 : 26) : -Infinity;
  m.armed = !!m.wind && u < 0;
  let dx = m.armed ? 0 : heavy ? -1.35 : -2.3,
    dy = 0;
  let reach = 0;
  m.pose = m.armed ? 5 : 1 + (Math.floor(m.age / 6) % 4);
  if (u === 0) s.events.push(heavy ? 'slam' : 'throw');
  if (caster) {
    if (u === 0) cast(s, m, insert, launch);
    if (u >= 0 && u < 16) m.pose = 6;
    if (u > 80 && m.x > p.x + 220) m.wind = 0;
  } else if (k === 'mandarin') {
    if (u >= 0) {
      dx = m.x > 120 ? -8.8 : -Math.max(0.7, m.x * 0.065);
      m.pose = m.x > 120 ? 6 : 5;
    }
  } else if (k === 'fawn') {
    if (u >= 0 && u < 62) {
      dx = -7;
      dy = Math.sin((u * Math.PI) / 62) * (m.baseY < 200 ? 58 : 104);
      m.pose = 6;
    } else if (!m.armed) dy = Math.sin(m.age / 9) * 12;
  } else if (k === 'brute') {
    if (u >= 0 && u < 22) {
      dx = u < 14 ? -7 : 0;
      reach = 42;
      m.pose = 6;
    }
  } else if (k === 'wreath') {
    if (u >= 0 && u < 29) {
      dx = -8.65;
      m.pose = 5;
    } else if (u >= 29 && u < 58) {
      m.pose = 6;
      reach = 21;
      dx = 0;
    }
  } else if (k === 'sack') {
    // One release per sack. The fixed pool has one spare slot for the helper.
    if (u === 0) spawn(s, insert, 'mandarin', m.x - 48, m.baseY + m.offset, m.zone);
    if (u >= 0 && u < 22) m.pose = 6;
  } else if (k === 'mug' && u >= 0 && u < 44) {
    const first = u < 22,
      pulse = u % 22;
    m.pose = first ? 5 : 6;
    dx = pulse < 12 ? -5.7 : 0;
    reach = pulse < 12 ? 24 : 0;
    if (u === 22) s.events.push('slam');
    m.armed = pulse >= 12 && first;
  }
  m.vx = dx;
  m.vy = m.baseY + dy - m.y;
  m.x += dx;
  m.y += m.vy;
  if (m.x < -65) m.active = false;
  else if (
    m.age > 24 &&
    nearSegment(clamp(p.x, m.x - reach, m.x), m.y, p.x, p.y - 57, p.x, p.y - 16, m.r + 9)
  )
    damage(s, m.name);
}
