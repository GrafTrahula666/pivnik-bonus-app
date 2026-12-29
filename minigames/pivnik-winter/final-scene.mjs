import { ground as G, clamp, RULES } from './rules.mjs';
import { upper } from './street.mjs';
import {
  coupTicks,
  impactTick,
  bladeAt,
  crossfireAt,
  crossBladeAt,
  safePoint,
  echoing,
  giantScale,
} from './finale.mjs';
import { burnHands, burnBlade, fireFrames } from './final-fire.mjs';
export { prepareFire, firePage } from './final-fire.mjs';
import { backdrops, streets, flats, makeFlats, places } from './final-streets.mjs';

export { makeFlats, flats };
export function finalPages(road) {
  const pages = ['street-atlas', 'roof-actors', 'final-tree', 'final-boss', 'final-square'];
  if (road)
    pages.push(
      ...places,
      'final-fir',
      'final-walkers',
      'final-mityay',
      'final-plaid',
      'final-band',
      'final-engels',
      'final-foes',
      'final-car',
      'final-arch',
      'final-album'
    );
  return pages;
}
function frame(page, rect, w, pivot = [0.5, 1]) {
  return { page, rect, size: [w, (w * rect[3]) / rect[2]], pivot };
}
export const finalFrames = {
  ...backdrops,
  ...fireFrames,
  // Even the 360-unit crop on wide phones keeps the whole star above the branches.
  festiveFir: frame('final-fir', [0, 0, 640, 700], 306),
  spectators: frame('final-arch', [0, 0, 1200, 400], 420),
  'car-party': frame('final-car', [0, 0, 768, 444], 294),
};
for (const [i, rect] of [
  [74, 49, 506, 524],
  [650, 55, 541, 517],
  [67, 626, 525, 562],
  [636, 616, 575, 575],
].entries()) {
  finalFrames['fir' + i] = frame('final-tree', rect, 290, [0.5, 0.976]);
}
// The pivot is the stem of each star. In the later poses the adjacent fuse
// and green flame share those top rows, but stay attached to the branches.
const crowns = [
  {
    stem: 332,
    cut: 139,
    tip: 103,
    lights: [319, 151, 354, 179, 405, 285, 361, 309, 307, 332, 268, 398, 330, 388],
  },
  {
    stem: 894,
    cut: 138,
    tip: 104,
    lights: [742, 246, 837, 173, 1006, 152, 1047, 333, 961, 316, 932, 353, 893, 375],
  },
  {
    stem: 310,
    cut: 736,
    tip: 700,
    lights: [132, 858, 297, 754, 425, 731, 471, 802, 386, 856, 374, 903, 328, 935],
  },
];
for (const [phase, { stem, cut }] of crowns.entries()) {
  const [x, y, w] = finalFrames['fir' + phase].rect;
  const unit = 290 / w;
  finalFrames['firStar' + phase] = frame(
    'final-tree',
    [stem - 61, y, 128, cut - y + 3],
    128 * unit,
    [61 / 128, (cut - y) / (cut - y + 3)]
  );
  if (phase)
    finalFrames['firSpark' + phase] = frame(
      'final-tree',
      [stem + 67, y, 100, cut - y],
      100 * unit,
      [0, 1]
    );
}
// Two adjacent subframes share the exact pixels and pivot of living fir2.
// A split at the trunk keeps the star, face and both root clusters on the snow.
const firWidth = finalFrames.fir2.rect[2];
const treeCut = Math.floor(firWidth / 2);
const treeX = 568,
  standingScale = 0.906;
for (let side = 0; side < 2; side++) {
  const [x, y, w, h] = finalFrames.fir2.rect;
  const width = side ? w - treeCut : treeCut;
  finalFrames['fallenFir' + side] = frame(
    'final-tree',
    [x + (side ? treeCut : 0), y, width, h],
    (290 * width) / w,
    [side ? 0 : 1, 0.976]
  );
}

// The standing cel has the correct costume. The boots and hanging blades
// approach one another at the ankles, so crop their outlines in short rows.
// This keeps the knees independent without loading the playable actor sheet.
const march = [];
function strip(x, y, right, bottom, knee = 0) {
  const id = 'march' + march.length;
  const w = right - x,
    h = bottom - y;
  const px = knee || 229.5,
    py = knee ? 385 : 462;
  finalFrames[id] = frame('final-boss', [x, y, w, h], w * 0.54, [(px - x) / w, (py - y) / h]);
  march.push({ id, knee });
}
strip(7, 7, 452, 394);
strip(7, 393, 141, 415);
strip(7, 415, 122, 462);
strip(141, 382, 243, 415, 205);
strip(122, 415, 243, 462, 205);
for (const [top, bottom, edge] of [
  [382, 399, 351],
  [399, 411, 356],
  [411, 419, 364],
  [419, 426, 370],
  [426, 436, 378],
  [436, 462, 384],
]) {
  strip(277, top, edge, bottom, 320);
  if (bottom > 393) strip(edge, Math.max(top, 393), 452, bottom);
}

const actorFrames = [
  [7, 7, 445, 455],
  [455, 8, 628, 385],
  [1094, 4, 500, 485],
  [6, 501, 546, 381],
  [569, 500, 477, 479],
  [1056, 539, 513, 375],
];
for (const [i, rect] of actorFrames.entries())
  finalFrames['giant' + i] = frame('final-boss', rect, rect[2] * 0.54, [0.5, i === 5 ? 0.93 : 1]);
// Separate the cuffs from the cast. The last row of boots flares wider than
// the legs below the hanging left blade. All three strips share the same atlas.
finalFrames.torso = frame('final-boss', [569, 500, 477, 230], 477 * 0.54);
finalFrames.legs = frame('final-boss', [658, 730, 287, 187], 287 * 0.54);
finalFrames.boots = frame('final-boss', [608, 917, 353, 62], 353 * 0.54);
finalFrames.blade0 = frame('final-boss', [567, 760, 91, 159], 62, [0.5, 0.5]);
finalFrames.blade1 = frame('final-boss', [948, 771, 91, 168], 62, [0.5, 0.5]);

const amber = 0xffc267,
  ice = 0x8ffaff,
  red = 0xff4143,
  white = 0xfff9d1;
const ramp = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
function glow(g, x, y, r, color, a) {
  g.fillStyle(color, 0.15 * a);
  g.fillCircle(x, y, r);
  g.fillStyle(color, 0.32 * a);
  g.fillCircle(x, y, r * 0.58);
  g.fillStyle(white, a);
  g.fillCircle(x, y, r * 0.16);
}
function pillar(g, x, y, w, h, live) {
  if (h <= 0 || w <= 0) return;
  g.fillStyle(0x731b36, live ? 0.64 : 0.23);
  g.fillRect(x, y, w, h);
  g.lineStyle(live ? 4 : 2, live ? amber : 0xff8167, 0.94);
  g.lineBetween(x, y, x + w, y);
  g.lineBetween(x, y + h, x + w, y + h);
  // Inset chevrons keep warning direction legible without relying on colour.
  for (let u = x + 18; u < x + w - 8; u += 60) {
    g.lineBetween(u - 7, y + 6, u, y + 14);
    g.lineBetween(u, y + 14, u + 7, y + 6);
  }
}
function beacon(g, x, base, gap, charge, alpha) {
  g.fillStyle(0x00c5e1, 0.17 * alpha);
  g.fillRect(x - gap, base - 119, 2 * gap, 119);
  g.lineStyle(3, ice, alpha);
  g.lineBetween(x - gap, base - 119, x - gap, base);
  g.lineBetween(x + gap, base - 119, x + gap, base);
  g.lineStyle(5, white, alpha);
  g.lineBetween(x - gap * charge, base - 3, x + gap * charge, base - 3);
  const y = base - 99;
  g.fillStyle(ice, alpha);
  g.fillTriangle(x - 11, y - 6, x + 11, y - 6, x, y + 5);
}
function isBladeCast(s) {
  return s.move === 'chains' || s.move === 'crossfire';
}
// The same rays drive the telegraph and the hit test. Each strip has the
// blade's diameter, with directional chevrons that converge where shots meet.
function fireLane(g, vertical, axis, dir, both, charge, clock, active) {
  const size = vertical ? 540 : 960;
  const pulse = active ? 0 : Math.pow(charge, 3);
  g.fillStyle(0x71112e, active ? 0.15 : 0.31 + 0.2 * pulse);
  if (vertical) g.fillRect(axis - 32, 0, 64, 540);
  else g.fillRect(0, axis - 32, 960, 64);
  g.lineStyle(active ? 2 : 2 + 1.5 * pulse, active ? 0xff7844 : 0xff9a47, active ? 0.6 : 0.95);
  for (let d = -1; d <= 1; d += 2) {
    const edge = axis + d * 32;
    if (vertical) g.lineBetween(edge, 0, edge, 540);
    else g.lineBetween(0, edge, 960, edge);
  }
  g.lineStyle(3.2, active ? 0xffac43 : 0xffea9f, active ? 0.54 : 0.92);
  for (let i = 0; i < (both ? 2 : 1); i++) {
    const sign = i ? -dir : dir;
    const end = both ? size / 2 : size;
    for (let n = 23 + ((clock * 1.3) % 74); n < end - 10; n += 74) {
      const p = sign > 0 ? n : size - n;
      const back = p - sign * 12;
      if (vertical) {
        g.lineBetween(axis - 10, back, axis, p);
        g.lineBetween(axis + 10, back, axis, p);
      } else {
        g.lineBetween(back, axis - 10, p, axis);
        g.lineBetween(back, axis + 10, p, axis);
      }
    }
  }
  if (active) return;
  // The bright marks on either side close in as launch approaches.
  const inset = 32 - 27 * charge;
  g.lineStyle(2, 0xfffae7, 0.35 + 0.55 * pulse);
  for (let d = -1; d <= 1; d += 2) {
    const p = axis + d * inset;
    if (vertical) g.lineBetween(p, 0, p, 540);
    else g.lineBetween(0, p, 960, p);
  }
}
function warnings(scene, s) {
  const g = scene.marks,
    k = s.clock;
  if (!k || k >= s.rest || s.intro) return;
  if (s.move === 'crossfire') {
    const beat = crossfireAt(s);
    if (!beat) return;
    const { rays, goal, start, launch } = beat;
    const charge = ramp(k, start, launch);
    for (let i = 0; i < rays.length; i++) {
      const ray = rays[i];
      const vertical = ray.x0 === ray.x1;
      const axis = vertical ? ray.x0 : ray.y0;
      const dir = vertical ? Math.sign(ray.y1 - ray.y0) : Math.sign(ray.x1 - ray.x0);
      const next = rays[i + 1];
      const both =
        next &&
        (vertical ? next.x0 === axis && next.x1 === axis : next.y0 === axis && next.y1 === axis);
      fireLane(g, vertical, axis, dir, both, charge, k, k >= launch);
      if (both) i++;
    }
    beacon(g, goal.x, goal.lane, s.gap, charge, 1);
    return;
  }
  if (s.move === 'chains') {
    const back = k >= s.tell + s.chainTurn;
    const lane = back ? G + upper - s.lane : s.lane;
    const launch = back ? s.tell + s.chainReturn : s.tell;
    const start = back ? s.tell + s.chainTurn : 0;
    const dir = (s.fromX > 480 ? -1 : 1) * (back ? -1 : 1);
    fireLane(g, false, lane - 42, dir, false, ramp(k, start, launch), k, k >= launch);
    return;
  }
  const echo = echoing(s),
    time = echo ? s.echo : s.tell;
  const charge = echo ? ramp(k, s.tell + 12, s.echo) : k / s.tell;
  const active = k >= time,
    goal = safePoint(s);
  for (const lane of [G, upper]) {
    if (lane === goal.lane || s.move === 'clap') {
      pillar(g, 0, lane - 127, goal.x - s.gap, 127, active);
      pillar(g, goal.x + s.gap, lane - 127, 960 - goal.x - s.gap, 127, active);
      beacon(g, goal.x, lane, s.gap, Math.min(1, charge), 1);
    } else pillar(g, 0, lane - 127, 960, 127, active);
  }
  if (s.move === 'double' && !echo) beacon(g, s.marks[1], s.lane, s.gap, 0.35, 0.41);
  if (active) {
    for (let x = 28; x < 960; x += 66) {
      if (Math.abs(x - goal.x) < s.gap + 20) continue;
      const lane = x % 4 ? upper : G;
      scene.sprite('rip' + x, 'effects2', x, lane - 31, 5, 1.3, -0.24, 0.93);
    }
  }
}
function treeAttack(scene, s) {
  const k = s.clock,
    g = scene.marks;
  if (s.intro || !k) return;
  if (s.move === 'baubles' && k < s.tell + 18) {
    const u = Math.min(1, k / s.tell);
    for (const [i, x] of s.marks.entries()) {
      g.fillStyle(0x771b37, 0.48);
      g.fillEllipse(x, s.lane, 122, 20);
      g.lineStyle(3, amber, 0.94);
      g.strokeEllipse(x, s.lane, 122, 20);
      if (u < 1) {
        const from = s.bodyX + (i ? 80 : -98);
        const y = 276 + (s.lane - 276 - 15) * u - 584 * u * (1 - u);
        const a = from + (x - from) * u;
        g.fillStyle(0x9e162e, 0.8);
        g.fillCircle(a, y, 22);
        g.lineStyle(2, amber, 1);
        g.strokeCircle(a, y, 22);
        scene.sprite(
          'ornament' + i,
          'minions' + (9 + (Math.floor(k / 8) % 4)),
          a,
          y + 19,
          10,
          0.88,
          k * 0.09
        );
        g.fillStyle(0xe4f6ff, 0.7);
        g.fillEllipse(x, s.lane, 33 * u, 8);
      } else glow(g, x, s.lane - 19, 64, amber, 1 - (k - s.tell) / 18);
    }
  } else if (s.move === 'bough' && k < s.tell + 18) {
    pillar(g, 0, s.lane - 142, 960, 142, k >= s.tell);
    if (k >= s.tell)
      scene.sprite('slash', 'surge3', 915 - 56 * (k - s.tell), s.lane, 5)?.setDisplaySize(256, 126);
  } else if (s.move === 'roots' && k < s.tell + 18) {
    for (const [i, x] of s.marks.entries()) {
      for (const base of [upper, G]) {
        const live = k >= s.tell;
        pillar(g, x - 70, base - 128, 140, 128, live);
        g.lineStyle(4, amber, 0.96);
        for (let n = 0; n < 6; n++)
          g.lineBetween(
            x - 65 + n * 22,
            base - 4 - (n % 2) * 8,
            x - 43 + n * 22,
            base - 4 - (1 - (n % 2)) * 8
          );
        if (live)
          scene.sprite('root' + i + base, 'magic12', x, base - 43, 6)?.setDisplaySize(142, 103);
      }
    }
  }
}
function links(g, x, y, ex, ey, sag, simple) {
  const count = clamp(
    Math.ceil(Math.hypot(ex - x, ey - y) / (simple ? 25 : 16)),
    2,
    simple ? 18 : 32
  );
  let ax = x,
    ay = y;
  for (let i = 1; i <= count; i++) {
    const t = i / count,
      bx = x + (ex - x) * t,
      by = y + (ey - y) * t + 4 * t * (1 - t) * sag;
    g.lineStyle(5.5, 0x23152a, 0.9);
    g.lineBetween(ax, ay, bx, by);
    g.lineStyle(i % 2 ? 3 : 2, i % 2 ? 0xe5b674 : 0x91b3da, 1);
    g.lineBetween(ax, ay, bx, by);
    if (!simple) {
      g.fillStyle(0x272439, 1);
      g.fillCircle(bx, by, 2);
    }
    ax = bx;
    ay = by;
  }
}
function cast(scene, s, x, y, scale, flip, simple) {
  const sign = flip ? -1 : 1;
  scene.sprite('giantBoots', 'boots', x - sign * scale * 12.42, y, 6, scale, 0, 1, flip);
  scene.sprite(
    'giantLegs',
    'legs',
    x - sign * scale * 3.24,
    y - 33.48 * scale,
    6,
    scale,
    0,
    1,
    flip
  );
  scene.sprite('giantTorso', 'torso', x, y - 134.46 * scale, 6, scale, 0, 1, flip);
  const cross = s.move === 'crossfire';
  const beat = cross ? crossfireAt(s) : null;
  const launched = beat && s.clock >= beat.launch;
  const count = launched ? beat.rays.length : 2;
  for (let i = 0; i < count; i++) {
    const hand = x + sign * (i % 2 ? 97 : -97) * scale,
      hy = y - 156 * scale;
    const b = cross ? (launched ? crossBladeAt(beat, i, s.clock) : null) : bladeAt(s, i);
    if (!b) {
      if (i > 1) continue;
      const bx = hand + sign * (i ? 6 : -5) * scale,
        by = hy + 84 * scale;
      const angle = Math.PI / 2 + sign * (i ? -0.14 : 0.44);
      links(scene.chains, hand, hy, bx - Math.cos(angle) * 28 * scale, by - 32 * scale, 3, simple);
      burnBlade(scene, i, bx, by, angle, s.tick, false, simple, 0.83 * scale);
      continue;
    }
    const active = cross || b.active;
    const angle = cross ? b.angle : s.fromX > 480 !== b.back ? Math.PI : 0;
    // Only the two solid blades have physical chains. The other two are fiery projections.
    if (i < 2)
      links(
        scene.chains,
        hand,
        hy,
        b.x - Math.cos(angle) * 24,
        b.y - Math.sin(angle) * 24,
        19,
        simple
      );
    burnBlade(
      scene,
      i,
      b.x,
      b.y,
      angle,
      s.tick,
      active,
      simple,
      active ? 0.74 : 0.67,
      active ? 1 : 0.72
    );
  }
}
function giant(scene, s, t, simple, endTime) {
  const scale = giantScale[s.phase];
  const x = s.bodyX,
    k = s.clock,
    flip = x < 480;
  const g = scene.marks;
  const win = s.status === 'win',
    air = (s.move === 'rush' || s.move === 'uppercut') && k >= s.tell && k < s.rest;
  const y =
    G +
    (win ? 0 : Math.sin(t * 0.096) * 2) -
    (air ? Math.sin(((k - s.tell) * Math.PI) / (s.rest - s.tell)) * 44 : 0);
  scene.shadow.fillStyle(0x140d23, 0.45);
  scene.shadow.fillEllipse(x, G, 175 * scale, 20);
  if (s.phase >= 3 && !win) {
    const color = s.phase === 4 ? 0xff390c : 0xff8e15;
    g.fillStyle(color, s.rage ? 0.32 : 0.18);
    g.fillCircle(x, G - 115, 133 * scale);
    if (!simple)
      for (let i = 0; i < 18; i++) {
        const lift = (i * 41 + t * 2.35) % 244;
        g.fillStyle(i % 3 ? color : amber, 1 - lift / 244);
        const p = x + Math.sin(i * 15 + t * 0.031) * 135;
        g.fillTriangle(p - 5, G - lift, p + 5, G - lift, p + 4, G - lift - 23);
      }
  }
  if (!s.intro && !win) warnings(scene, s);
  if (!win && !s.intro && isBladeCast(s) && k >= s.tell - 3 && k < s.rest)
    cast(scene, s, x, y, scale, flip, simple);
  else {
    let pose = win
      ? 5
      : s.intro
        ? 4
        : air
          ? 1
          : s.weak
            ? 0
            : k >= s.tell
              ? 3
              : k >= s.tell - 20
                ? 2
                : 0;
    if (s.bossFlash && !s.intro && !win) pose = 3;
    const angle = win ? 0 : (s.bossFlash ? 0.043 : Math.sin(t * 0.078) * 0.015) * (flip ? -1 : 1);
    scene.sprite('giant', 'giant' + pose, x, y, 7, scale, angle, 1, flip);
    if (!win) burnHands(scene, pose, x, y, scale, angle, flip, t, simple);
  }
  if (win) celebrate(scene, endTime, simple);
}

function celebrate(scene, end, simple) {
  const g = scene.front;
  for (let i = 0; i < (simple ? 32 : 88); i++) {
    g.fillStyle([ice, amber, red, white][i % 4], 0.9);
    g.fillRect((i * 137) % 960, ((i * 97 + end * (0.35 + (i % 7) * 0.07)) % 575) - 50, 5, 11);
  }
}
// The seam has a short root and one long trunk. Skip the gap between them
// and the star at the top. Irregular notches make the cut read at phone size.
const wood = [
  [22, 39],
  [55, 77],
  [76, 108],
  [107, 149],
  [148, 166],
  [165, 207],
  [206, 238],
];
function exposedWood(g, x, y, side, sin, cos, size, amount) {
  const dx = side * sin * size,
    dy = -cos * size;
  for (let n = 0; n < wood.length; n++) {
    const [a, b] = wood[n];
    const ax = x + dx * a,
      ay = y + dy * a,
      bx = x + dx * b,
      by = y + dy * b;
    const thickness = n === 3 ? 5 : 3.9;
    g.lineStyle(thickness + 1.5, 0x522d24, 0.81 * amount);
    g.lineBetween(ax, ay, bx, by);
    g.lineStyle(thickness, n % 2 ? 0xa5744e : 0xc4915d, 0.88 * amount);
    g.lineBetween(ax, ay, bx, by);
    const chip = n % 3 === 0 ? 6 : 3;
    g.fillStyle(0xffda92, 0.84 * amount);
    g.fillTriangle(ax, ay, bx, by, ax + dx * 8 - side * cos * chip, ay + dy * 8 - sin * chip);
    if (n === 0 || n === 2 || n === 5) {
      g.fillStyle(0xb77a47, 0.92 * amount);
      g.fillTriangle(
        bx,
        by,
        bx - dx * 14,
        by - dy * 14,
        bx + dx * 6 - side * cos * 6,
        by + dy * 6 - sin * 6
      );
    }
  }
}
// Ground support points in fir2, in game units from its original root pivot.
// As a half turns over, contact passes from root to branch to outstretched claw.
function fallenFir(scene, elapsed = 100, calm = false) {
  const done = elapsed >= 95;
  for (let i = 0; i < 2; i++) {
    const side = i ? 1 : -1;
    const duration = i ? 64 : 56;
    const p = done ? 1 : ramp(elapsed, 0, duration);
    const slide = 1 - (1 - p) ** 2;
    const rebound = done || calm ? 0 : Math.sin(Math.PI * ramp(elapsed, duration, duration + 18));
    const a = (i ? 1.64 : 1.47) * (0.4 * p + 0.6 * p * p) - 0.055 * rebound;
    const sin = Math.sin(a),
      cos = Math.cos(a);
    const support = i
      ? Math.max(50 * sin, 101 * sin - 6 * cos, 109 * sin - 15 * cos, 135 * sin - 136 * cos)
      : Math.max(78 * sin, 113 * sin - 10 * cos, 134 * sin - 84 * cos);
    // A small launch impulse and gravity, followed by one damped snow landing.
    const lift = calm ? 0 : 4 * p * (1 - p) * (i ? 24 : 34) + 5 * rebound;
    const size = standingScale - 0.16 * slide;
    const x = treeX + (i ? -107 : -196) * slide;
    const ground = G - 12 * slide;
    const y = ground - support * size - lift;
    const shadow = x + side * size * (116 * sin + 53 * cos);
    scene.shadow.fillStyle(0x16132d, 0.26 - 0.003 * lift);
    scene.shadow.fillEllipse(shadow, ground - 1, 104 + 105 * sin, 16);
    const fade = done ? 1 : smooth(elapsed, 38, 95);
    // Stay below rails, telegraphs and both fighters, including in practice.
    const key = i ? 'fallenFir1' : 'fallenFir0';
    scene.sprite(key, key, x, y, -1.5, size, side * a, 1 - 0.28 * fade);
    if (elapsed > 9)
      exposedWood(scene.shadow, x, y, side, sin, cos, size, done ? 1 : smooth(elapsed, 9, 24));
  }
}
function marchIn(scene, x, y, k, scale, simple, calm) {
  const stride = (k * Math.PI) / 16;
  const amount = smooth(k, 0, 9) * (1 - smooth(k, 161, 178));
  const swing = Math.sin(stride) * amount;
  const tilt = calm ? 0 : 0.012 * swing;
  const base = y - (calm ? 0 : Math.abs(swing) * 2.5);
  for (const { id, knee } of march) {
    if (!knee) {
      scene.sprite(id, id, x, base, 7, scale, tilt, 1, true);
      continue;
    }
    const sign = knee === 205 ? 1 : -1;
    const weight = Math.cos(stride) * sign;
    const lift = Math.max(0, -weight) * 8 * amount;
    const dx = (229.5 - knee) * 0.54;
    const turn = swing * sign * 0.28;
    const legY = base - lift - 41.58 * scale;
    scene.sprite(id, id, x + (dx - 4 * sign * swing) * scale, legY, 6.9, scale, turn, 1, true);
  }
  burnHands(scene, 0, x, base, scale, tilt, true, k, simple);
}
function interrupt(scene, s, simple, calm, t) {
  const k = coupTicks - s.intro + clamp(t - s.tick, -1, 0),
    u = k - impactTick;
  const approach = ramp(k, 0, 176);
  const lunge = smooth(u, -9, 0);
  const settle = smooth(u, 34, 78);
  const x = -114 + 486 * approach + 106 * lunge + 259 * settle;
  const y = G - (calm ? 0 : 48 * Math.sin(Math.PI * settle));
  const scale = giantScale[2];
  const turn = u >= 63;
  scene.shadow.fillStyle(0x140d23, 0.42);
  scene.shadow.fillEllipse(x, G, 165 * scale, 16);
  if (u < 0) {
    const brace = smooth(k, 0, 159);
    // It recoils from the raised hand, then straightens exactly on the cut.
    const recoil = smooth(u, -51, -14) * (1 - smooth(u, -14, 0));
    const motion = calm ? 0 : 1 - smooth(u, -15, 0);
    const rock = motion * (0.036 * Math.sin(k * 0.075) + 0.064 * recoil);
    const size =
      1 + (standingScale - 1) * brace + motion * (0.017 * Math.sin(k * 0.12) - 0.028 * recoil);
    const tx = 737 + (treeX - 737) * brace;
    scene.shadow.fillStyle(0x16132d, 0.48);
    scene.shadow.fillEllipse(tx, G, 214, 21);
    livingFir(scene, 2, tx, k, size, rock, simple, motion, recoil);
  } else fallenFir(scene, u, calm);
  if (k < 178) marchIn(scene, x, y, k, scale, simple, calm);
  else {
    const pose =
      u < -26
        ? 0
        : u < 0
          ? 2
          : u < 34
            ? 3
            : u < 68 && !calm
              ? 1
              : u < 76 || (k >= 379 && k < 405)
                ? 4
                : 0;
    const windup = smooth(u, -29, -12) * (1 - lunge);
    const angle = -0.11 * windup + (calm ? 0 : 0.022 * Math.sin(k * 0.1));
    scene.sprite('entrance', 'giant' + pose, x, y, 7, scale, angle, 1, !turn);
    burnHands(scene, pose, x, y, scale, angle, !turn, k, simple);
  }
  if (u >= 0 && u < 18) {
    // A single downward sweep runs along the cut. No full-screen whiteout.
    const g = scene.front,
      a = 1 - smooth(u, 4, 18);
    const top = G - 264;
    const bottom = top + 246 * smooth(u, -3, 6);
    g.lineStyle(12, 0xff6216, 0.65 * a);
    g.lineBetween(treeX, top, treeX, bottom);
    g.lineStyle(4, white, a);
    g.lineBetween(treeX, top, treeX, bottom);
    if (!calm) glint(g, treeX, bottom, 47 * a, a);
  }
  if (!calm && u >= 0 && u < 48) {
    const alpha = 1 - smooth(u, 9, 48);
    for (let i = 0; i < (simple ? 5 : 12); i++) {
      const side = i % 2 ? 1 : -1;
      const bx = treeX + side * u * (1 + (i % 5));
      const by = G - 61 - ((i * 41) % 167) + u * (u * 0.15 - 3 - (i % 4));
      if (by < G) glint(scene.front, bx, by, 4 + (i % 6), alpha);
    }
  }
}
function livingFir(scene, phase, x, t, size, sway, simple, motion, charge, alpha = 1) {
  const id = 'fir' + phase;
  const z = phase === 2 ? 6 : 7;
  const body = scene.sprite(
    phase === 2 ? 'transformed' : 'treeBoss',
    id,
    x,
    G,
    z,
    size,
    sway,
    alpha
  );
  if (!motion) {
    if (body?.isCropped) body.setCrop();
    return;
  }
  const { stem, cut, tip, lights } = crowns[phase];
  const [left, top, w, h] = finalFrames[id].rect;
  const unit = (size * 290) / w;
  const c = Math.cos(sway) * unit,
    s = Math.sin(sway) * unit;
  const cx = left + w / 2,
    cy = top + h * 0.976;
  const px = x + (stem - cx) * c - (cut - cy) * s;
  const py = G + (stem - cx) * s + (cut - cy) * c;
  const twist = sway + motion * (0.14 * Math.sin(t * 0.111 - 1) - 0.11 * charge);
  body?.setCrop?.(0, cut - top, w, top + h - cut);
  scene.sprite('firStar', 'firStar' + phase, px, py, z, size, twist, alpha);
  if (phase)
    scene.sprite('firSpark', 'firSpark' + phase, px + 67 * c, py + 67 * s, z, size, sway, alpha);

  // Local coordinates keep the shimmer on the painted bulbs during hit recoil.
  const g = scene.chains;
  const color = phase === 2 ? 0xbdff47 : amber;
  const power = motion * alpha;
  const pulse = 0.5 + 0.5 * Math.sin(t * 0.135);
  const sx = px + (cut - tip) * unit * Math.sin(twist);
  const sy = py - (cut - tip) * unit * Math.cos(twist);
  const diameter = (45 + pulse * 22 + charge * 15) * size;
  halo(g, sx, sy, diameter, diameter, power * (0.3 + 0.4 * pulse), true, color);
  glint(g, sx, sy, (8 + 10 * pulse + charge * 6) * size, power * 0.8);
  for (let i = 0; i < lights.length; i += simple ? 4 : 2) {
    const u = lights[i] - cx,
      v = lights[i + 1] - cy;
    const wave = 0.5 + 0.5 * Math.cos(t * 0.16 - i * 0.49);
    const flare = phase && i !== 2 && i <= 6;
    const lx = x + u * c - v * s,
      ly = G + u * s + v * c;
    const r = (flare ? 11 : 5) + wave * 6 + charge * 3;
    glow(g, lx, ly, size * r, color, power * (0.13 + 0.82 * wave * wave));
    if (flare && !simple) {
      const age = ((t + i * 9) % 31) / 31;
      glint(g, lx + 5 * Math.sin(age * 5 + i), ly - 25 * age, 4, power * Math.sin(age * Math.PI));
    }
  }
}

function treePose(scene, x, t, phase, stretch, flash, simple, calm, alpha = 1, lift = 0) {
  const motion = calm ? 0 : 1 - lift;
  const sway = stretch * 0.1 + motion * (0.041 * Math.sin(t * 0.075) - (flash ? 0.064 : 0));
  const size = 1 + motion * 0.019 * Math.sin(t * 0.12) + stretch * 0.036;
  // Align the star on the living sprite with the one on the 640 × 700 painting.
  livingFir(
    scene,
    phase,
    x,
    t,
    size + lift * (1.13 - size),
    sway + lift * (-0.014 - sway),
    simple,
    motion,
    stretch,
    alpha
  );
}

// Coordinates on the 640 × 700 painting, ordered from the foot to the star.
const festiveLights = [
  [158, 502],
  [199, 504],
  [243, 459],
  [279, 479],
  [335, 479],
  [378, 456],
  [429, 515],
  [474, 513],
  [404, 358],
  [376, 381],
  [327, 396],
  [286, 384],
  [255, 366],
  [237, 302],
  [272, 290],
  [365, 289],
  [399, 294],
  [338, 202],
  [303, 192],
  [273, 177],
];
const baubleGlints = [
  [190, 566],
  [325, 540],
  [513, 498],
  [106, 488],
  [421, 308],
  [188, 312],
  [231, 217],
  [376, 203],
];
function smooth(t, start, end) {
  const u = ramp(t, start, end);
  return u * u * (3 - 2 * u);
}
function glint(g, x, y, r, a) {
  const w = r * 0.13;
  g.fillStyle(white, a);
  g.fillTriangle(x - w, y, x + w, y, x, y - r);
  g.fillTriangle(x - w, y, x + w, y, x, y + r);
  g.fillTriangle(x, y - w, x, y + w, x - r * 0.72, y);
  g.fillTriangle(x, y - w, x, y + w, x + r * 0.72, y);
}
function halo(g, x, y, w, h, power, simple, color = amber) {
  const count = simple ? 6 : 12;
  for (let i = 1; i <= count; i++) {
    const r = 1 - (i - 1) / count;
    g.fillStyle(color, (power * 2 * i) / (count * (count + 1)));
    g.fillEllipse(x, y, w * r, h * r);
  }
}
// All of the light travels inside the original two-second walk-in. The tree
// shares the boss's ground contact, and its glow sits behind the player at z=8.
export function drawSquareFir(
  scene,
  elapsed = 24,
  simple = false,
  calm = false,
  x = 737,
  t = elapsed
) {
  const [width, height] = finalFrames.festiveFir.size;
  const scale = width / 640;
  const top = G - height;
  const starY = top + 80 * scale;
  const behind = scene.marks,
    light = scene.chains;
  const wake = smooth(elapsed, 63, 71);
  const tree = 1 - smooth(elapsed, 64, 72);
  const charge = calm ? 0 : smooth(elapsed, 32, 63) * (1 - smooth(elapsed, 67, 94));
  const settle = 1 - smooth(elapsed, 75, 111);
  const lift = calm ? 0 : settle;
  scene.shadow.fillStyle(0x16132d, 0.52);
  scene.shadow.fillEllipse(x, G, 214 + 56 * tree, 21);
  if (settle) {
    halo(behind, x, G - 6, 417, 57, 0.36 * settle, simple);
    halo(behind, x, G - 162, 437, 432, 0.46 * settle + 0.42 * charge, simple);
  }
  if (tree) scene.sprite('festiveFir', 'festiveFir', x, G, 7, 1, 0, tree);
  if (wake) treePose(scene, x, t, 0, 0, false, simple, calm, wake, lift);
  if (tree) {
    for (let i = 0; i < festiveLights.length; i += simple ? 2 : 1) {
      const [u, v] = festiveLights[i];
      const lx = x + (u - 320) * scale,
        ly = top + v * scale;
      const wave = calm ? 0.5 : 0.5 + 0.5 * Math.cos(elapsed * 0.14 - i * 0.85);
      const power = tree * (0.48 + 0.5 * wave) * (1 - smooth(elapsed - i, 35, 48));
      if (power <= 0) continue;
      glow(light, lx, ly, 9 + 6 * wave, amber, power);
    }
    if (!simple && !calm) {
      for (let i = 0; i < baubleGlints.length; i++) {
        const [u, v] = baubleGlints[i];
        const a = Math.max(0, Math.cos(elapsed * 0.16 - i * 1.7)) ** 4;
        if (a > 0.05) glint(light, x + (u - 320) * scale, top + v * scale, 10 * a, tree * a);
      }
    }
    const pulse = calm ? 0 : Math.sin(elapsed * 0.16);
    const shine = 92 + 10 * pulse + charge * 43;
    halo(light, x, starY, shine, shine, tree * 0.85, simple);
    glint(light, x, starY, 22 + 4 * pulse, tree * 0.94);
  }
  if (charge) {
    const y = starY + 133 * smooth(elapsed, 53, 66);
    const burst = smooth(elapsed, 59, 67) * (1 - smooth(elapsed, 68, 84));
    const diameter = 122 + 243 * burst;
    halo(light, x, y, diameter, diameter, charge + 2.3 * burst, simple);
    glint(light, x, y, 39 + 52 * burst, charge);
  }
  if (!calm && wake && settle) {
    const p = ramp(elapsed, 60, 111);
    for (let i = 0; i < (simple ? 5 : 13); i++) {
      const a = i * 2.4;
      const r = (122 + (i % 5) * 21) * (1 - (1 - p) ** 3);
      const px = x + Math.cos(a) * r;
      const py = G - 155 + Math.sin(a) * r * 0.68 + p * (135 * p - 82);
      glint(light, px, py, 5 + (i % 4) * 3, wake * settle);
    }
  }
}

// Location 09 uses the same geometry and light cues on a 960 × 540 canvas.
export function drawSquareFirPreview(ctx, image) {
  const ink = {
    fillStyle(color, alpha) {
      ctx.fillStyle = '#' + color.toString(16).padStart(6, '0');
      ctx.globalAlpha = alpha;
    },
    fillEllipse(x, y, w, h) {
      ctx.beginPath();
      ctx.ellipse(x, y, w / 2, h / 2, 0, 0, 2 * Math.PI);
      ctx.fill();
    },
    fillCircle(x, y, r) {
      this.fillEllipse(x, y, 2 * r, 2 * r);
    },
    fillTriangle(x, y, bx, by, cx, cy) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(bx, by);
      ctx.lineTo(cx, cy);
      ctx.fill();
    },
  };
  ctx.save();
  drawSquareFir({
    marks: ink,
    chains: ink,
    shadow: ink,
    sprite(key, id, x, y) {
      const [w, h] = finalFrames[id].size;
      ctx.globalAlpha = 1;
      ctx.drawImage(image, x - w / 2, y - h, w, h);
    },
  });
  ctx.restore();
}

export function drawFinal(scene, s, t, simple, calm, endTime, firAwake = false) {
  streets(scene, s, simple);
  if (s.road) return;
  if (s.coup && s.intro) return interrupt(scene, s, simple, calm, t);
  if (!firAwake && s.phase === 0 && s.intro && s.stats?.roadTicks) {
    const elapsed = RULES.intro - s.intro + clamp(t - s.tick, -1, 0);
    return drawSquareFir(scene, elapsed, simple, calm, s.bodyX, t);
  }
  if (s.phase >= 2) {
    fallenFir(scene);
    giant(scene, s, t, simple, endTime);
  } else {
    const k = s.clock;
    const stretch = !s.intro && s.tell > 0 && k <= s.tell ? Math.sin((k / s.tell) * Math.PI) : 0;
    scene.shadow.fillStyle(0x16132d, 0.52);
    scene.shadow.fillEllipse(s.bodyX, G, 214, 21);
    treePose(scene, s.bodyX, t, s.phase, stretch, s.bossFlash, simple, calm);
    if (!s.intro) treeAttack(scene, s);
  }
  if (s.status === 'fight' && s.target && s.weak) {
    const { x, y } = s.target;
    if (s.phase < 2)
      scene.sprite('core', 'rune', x, y, 9, 1 + 0.11 * Math.sin(t / 6), t * 0.04, 0.91);
    else glint(scene.front, x, y, 13 + Math.sin(t / 6) * 3, 0.84);
    scene.front.lineStyle(2, s.phase < 2 ? ice : amber, 0.87);
    scene.front.strokeCircle(x, y, 31);
  }
}
