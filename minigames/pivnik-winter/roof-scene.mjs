import { ground as G, clamp } from './rules.mjs';
import { upper, span } from './street.mjs';
import { roofIce } from './rooftops.mjs';

const route = [
  'roof-yard2',
  'roof-clinic',
  'roof-udelnaya',
  'roof-honey',
  'roof-pivnik',
  'roof-mansard',
  'roof-roof',
  'roof-fort',
];
export function rooftopPages(road) {
  const boss = ['street-atlas', 'roof-actors', 'roof-boss', 'roof-fort'];
  return road ? boss.concat(route, 'roof-guest', 'roof-cage', 'roof-cameo', 'runners') : boss;
}
// Normalized start of uninterrupted ground in each painting. The back wall ends
// above the play line. Stretch only the empty floor to fill the camera below it.
const floorCuts = {
  // Keep the DJ and rider's faces above the rail and the whole wheel above the floor seam.
  'roof-clinic': 0.986,
  'roof-udelnaya': 0.89,
  'roof-honey': 0.856,
  'roof-pivnik': 0.756,
};
const barLip = 0.535;
const barHeight = 530;
export function registerFloors(page, frames) {
  const edge = floorCuts[page];
  if (!edge) return;
  const [, , w, h] = frames[page].rect;
  const cut = Math.round(edge * h);
  const piece = (name, left, top, width, height) => {
    frames[name] = { page, rect: [left, top, width, height], size: [width, height], pivot: [0, 0] };
  };
  piece(page + '-floor', 0, cut, w, h - cut);
  if (page === 'roof-pivnik') {
    const front = Math.round(0.571 * h);
    piece('counter-front', 0, front, w, cut - front);
    piece(
      'counter',
      Math.round(0.02 * w),
      Math.round(barLip * h),
      Math.round(0.55 * w),
      Math.round(0.036 * h)
    );
  }
}
const cardBeats = [72, 93, 118, 150, 169, 179, 196];
const drinkCycle = [1, 2, 3, 4, 5, 5, 6, 7, 8, 8, 7, 2];
function bar(scene, x, scale, t, alpha, simple) {
  const a = (x0) => x + x0 * scale;
  // The left monitor plays the runners. Karolina appears only in the cage.
  const screenX = a(0.16);
  // A continuation of the actual countertop carries the upper route over the sofa.
  const bottom = upper + 9;
  const floor = upper + (floorCuts['roof-pivnik'] - barLip) * barHeight;
  scene
    .sprite('counter-face', 'counter-front', x, bottom - 0.5, -2)
    ?.setDisplaySize(scale + 1, floor - bottom + 0.5);
  scene.sprite('counter', 'counter', x, upper - 1, -1)?.setDisplaySize(scale + 1, 10);
  scene.shadow.fillStyle(0x271421, alpha);
  scene.shadow.fillRoundedRect(screenX - 37, 264, 74, 96, 6);
  scene.shadow.lineStyle(2, 0xeead51, alpha);
  scene.shadow.strokeRoundedRect(screenX - 35, 266, 70, 92, 5);
  scene.sprite(
    'runners',
    'runners' + (Math.floor((t * 16) / 60) % 24),
    screenX,
    312,
    1,
    0.67,
    0,
    alpha
  );
  const local = t % 300,
    lift = clamp(Math.min((local - 16) / 20, (277 - local) / 20), 0, 1);
  if (lift > 0) {
    // He grips both top corners, pulls the ace halfway apart, then holds it up.
    let pose = 0;
    while (pose < cardBeats.length && local >= cardBeats[pose]) pose++;
    const trio = scene.sprite('trio', 'cameo' + pose, a(0.438), upper - 1, 1, 1, 0, alpha);
    if (trio) {
      // Reveal above the ledge, never through the slats.
      const h = Math.ceil(222 * lift);
      trio.setCrop(0, 0, 444, h).setY(upper - 1 + ((222 - h) * 80) / 222);
    }
  }
  const cx = a(0.741),
    y = G - 51;
  scene.shadow.fillStyle(0x211423, 0.35 * alpha);
  scene.shadow.fillEllipse(cx, y - 3, 161, 19);
  scene.sprite('cage', 'cage', cx, y + 4, 1, 0.66, 0, alpha);
  const n = drinkCycle[Math.floor(t / 12) % drinkCycle.length];
  scene.sprite('guest', 'kara' + n, cx, y - 12, 2, 0.63, 0, alpha);
  if (!simple) {
    scene.front.fillStyle(0xffe6a3, 0.55 * alpha);
    for (let i = 0; i < 5; i++) {
      const age = (t + i * 19) % 74;
      scene.front.fillCircle(cx - 37 + 5 * Math.sin(i + age / 8), y - 91 - age * 0.58, 1.6);
    }
  }
}

const edge = 480;
// Keep the couple in front of the snowy rail by reusing the matching strip
// of the courtyard texture, including fractional camera movement.
function courtyard(scene, x, width) {
  const page = route[0];
  const base = scene.sprite('roof-bg0', page, x, 0, -9.75);
  if (!base) return;
  base.setDisplaySize(width, 540);
  const sx = base.frame.width / 1964;
  const sy = base.frame.height / 540;
  // Jacket edges at the rail level in the original 1964 × 801 painting.
  const left = 1385,
    right = 1510;
  scene
    .sprite('bench', page, x, 0, -9.25)
    ?.setDisplaySize(width, 540)
    .setCrop(
      Math.round(left * sx),
      Math.floor((upper - 4) * sy),
      Math.ceil((right - left) * sx),
      Math.ceil(18 * sy)
    );
}
function panel(scene, i, distance, t, simple) {
  const page = route[i];
  const local = distance - i * span;
  const start = i === 0 ? 310 : edge;
  const finish = i === route.length - 1 ? span - 478 : span - edge;
  const progress = clamp((local - start) / (finish - start), 0, 1);
  const slide =
    i > 0 && local < edge
      ? edge - local
      : i < route.length - 1 && local > span - edge
        ? span - edge - local
        : 0;
  // Let the foreground tree wipe over the distant bench while it stays on the right.
  if (i === 0) return courtyard(scene, -280 * progress, 1325);
  let w = 1110,
    h = (w * 9) / 16,
    y = -44;
  if (i === 1) {
    w = 1330;
    y = 0;
  }
  if (i === 2 || i === 3) {
    w = i === 2 ? 1120 : 1040;
    y = -46;
  }
  if (i === 4) {
    w = 1080;
    h = barHeight;
    y = upper - barLip * h;
  }
  if (i >= 5) {
    w = 1120;
    h = 630;
    y = -82;
  }
  // Let the rider stay ahead of the player. Reveal the far chimney before the dialogue.
  const pan = i === 2 ? progress ** 3 : i === 6 ? 1 - (1 - progress) ** 3 : progress;
  const x = (960 - w) * pan + slide;
  const cut = floorCuts[page];
  if (cut) {
    if (i !== 4) h = (G - 52 - y) / cut;
    const floorY = y + cut * h;
    // The clinic has only a narrow strip of ground. Continue with the wider
    // snow surface from the next street, on the same plane as the other doors.
    const floor = i === 1 ? 'roof-udelnaya-floor' : page + '-floor';
    scene
      .sprite('roof-floor' + i, floor, x, floorY - 0.5, -8.5 + i * 0.1)
      ?.setDisplaySize(w + 1, 541 - floorY);
  }
  scene.sprite('roof-bg' + i, page, x, y, -9 + i * 0.1)?.setDisplaySize(w + 1, h);
  if (i === 4) bar(scene, x, w, t, 1, simple);
}

export function drawRoofs(scene, s, t, simple) {
  const r = s.road,
    offset = r?.camera || 0;
  if (!r) {
    scene.sprite('roof-arena', 'roof-fort', -44, -55, -9)?.setDisplaySize(1064, 599);
    scene.sprite('eave', 'chimney', 90, 409, -2, 0.69);
    scene.sprite('spire', 'vane', 900, 402, -2, 0.74);
  } else {
    // Adjoining panels meet behind a foreground tree, with no translucent double exposure.
    const d = offset + 310;
    const i = Math.min(route.length - 1, Math.max(0, Math.floor((d - edge) / span)));
    panel(scene, i, d, t, simple);
    const seam = (i + 1) * span + edge - d;
    if (i + 1 < route.length && seam < 960) {
      panel(scene, i + 1, d, t, simple);
      scene.sprite('split', 'tree', seam, 475, 2.5, 2.08);
    }
    if (i >= 5 && !simple) {
      const start = Math.floor((offset * 0.64) / 404);
      for (let n = start; n <= start + 3; n++) {
        const x = 404 * n - offset * 0.64;
        const id = ['chimney', 'vane', 'attic', 'pipe'][n % 4];
        scene.sprite('gable' + (n % 4), id, x, 397, -2, 0.85, 0, 0.91);
        if (id === 'chimney') {
          for (let j = 0; j < 4; j++) {
            const age = (t / 114 + j / 4) % 1;
            scene.shadow.fillStyle(0xffecd4, 0.17 * (1 - age));
            scene.shadow.fillEllipse(
              x + age * 38 + 6 * Math.sin(age * 7),
              308 - age * 95,
              18 + 28 * age,
              17 + 12 * age
            );
          }
        }
      }
    }
    for (let n = 0; n < roofIce.length; n++) {
      const [x, lane] = roofIce[n],
        local = x - offset;
      if (local < -60 || local > 1020) continue;
      scene.sprite('ice' + n, 'magic12', local, lane - 18, 6)?.setDisplaySize(92, 45);
    }
  }
  const begin = Math.floor(offset / 200);
  const left = 4 * span + edge - 310 - offset;
  const right = left + span;
  for (let n = begin; n <= begin + 5; n++) {
    const x = n * 200 - offset + 100;
    const inYard = r && x + offset < span + edge - 310;
    // Keep snow outside even when the camera straddles the doorway.
    const before = r && x - 102 < left;
    const from = r && !before ? Math.max(x - 102, right) : x - 102;
    const to = before ? Math.min(x + 102, left) : x + 102;
    if (to <= from) continue;
    scene
      .sprite(
        'bridge' + (n % 6),
        before && !inYard ? 'stripe' : 'iron',
        (from + to) / 2,
        upper - 2,
        inYard ? -9.5 : 4,
        1,
        0,
        r ? 0.95 : 0.8
      )
      ?.setDisplaySize(to - from, 12);
  }
  if (r && r.zone !== 4 && !simple) {
    const start = Math.floor(offset / 331);
    for (let j = start; j <= start + 4; j++)
      scene.sprite('bank' + (j % 5), 'drift', j * 331 - offset, 532, 20, 1.14);
  }
}

function mark(scene, key, x, y, t) {
  scene.sprite(key, 'effects4', x, y, 6, 0.72 + Math.sin(t / 5) * 0.045);
}
function team(scene, s, x, y, t, flip, pose) {
  const d = flip ? 1 : -1;
  for (let i = 0; i < 4; i++) {
    const row = i % 2,
      column = i >> 1;
    const dx = x + d * (108 + column * 63 + row * 15),
      dy = y - 10 + row * 36 + Math.sin(t / 9 + i) * 6;
    const stride = 1 + (Math.floor(t / 6 + i * 0.6) % 4);
    scene.shadow.lineStyle(2, 0x522333, 0.88);
    scene.shadow.lineBetween(x + d * 43, y + 9, dx, dy + 5);
    scene.sprite('team' + i, 'deer' + (pose === 8 ? 8 : stride), dx, dy, 5 + row, 0.96, 0, 1, flip);
  }
  scene.sprite('ride', 'sleigh' + pose, x, y, 8, 1, 0, 1, flip);
}
function warning(scene, x, y, t) {
  scene.front.fillStyle(0x5c1529, 0.93);
  scene.front.fillTriangle(x, y - 17, x - 18, y + 15, x + 18, y + 15);
  scene.front.fillStyle(0xffdf7c, 0.9 + 0.1 * Math.sin(t / 3));
  scene.front.fillRect(x - 2, y - 6, 4, 10);
  scene.front.fillCircle(x, y + 9, 2);
}
export function drawFrost(scene, s, t, simple, endTime) {
  const k = s.clock,
    b = s.bodyX,
    m = s.move,
    intro = s.intro;
  const front = scene.front,
    back = scene.shadow;
  if (s.phase === 0) {
    const flip = s.pattern >= 0 && s.pattern % 2 === 1;
    if ((intro && intro < 50) || (!intro && k <= 42)) warning(scene, flip ? 55 : 897, 164, t);
    if (!intro) team(scene, s, s.head.x, s.head.y, t, flip, s.bossFlash > 3 ? 7 : s.bodyPose);
    return;
  }
  if (intro && s.phase === 1 && intro > 40) {
    const v = (84 - intro) / 44;
    team(scene, s, 957 - v * 167, 150 + v * v * 197, t, false, 8);
    return;
  }
  const staff = s.phase === 2;
  const pose = s.status === 'win' ? 8 : intro ? 1 : s.bossFlash > 3 ? (staff ? 7 : 8) : s.bodyPose;
  const y =
    (staff || intro ? G : s.head.y) + (s.status === 'win' ? Math.min(14, endTime * 0.03) : 0);
  back.fillStyle(0x29233e, 0.3);
  back.fillEllipse(b, y + 3, 190, 17);
  if (!intro && !s.weak && s.status === 'fight') {
    back.fillStyle(0x6acdff, 0.2);
    back.fillCircle(b, y - 99, 117);
    back.lineStyle(3, 0xc0f4ff, 0.7);
    back.strokeCircle(b, y - 99, 117);
  }
  if (!intro && m === 'line' && k <= 60) {
    front.lineStyle(2, 0xffcb74, 0.9);
    for (let i = 0; i < 680; i += 23) front.lineBetween(i, s.lane - 33, i + 10, s.lane - 33);
    warning(scene, b - 123, s.lane - 33, t);
  }
  if (!intro && m === 'lob' && k < 128)
    for (let i = 0; i < s.marks.length; i++) mark(scene, 'lob' + i, s.marks[i], s.lane, t);
  if (!intro && m === 'surf' && k < 125) {
    const floor = k <= 61 ? s.lane : s.lane === upper ? G : upper;
    warning(scene, b - 102, floor - 24, t);
  }
  if (!intro && m === 'blizzard' && k < 124) {
    const x = s.marks[0],
      hit = k >= 94;
    back.fillStyle(0x2665a5, hit ? 0.52 : 0.2);
    back.fillRect(0, 0, x - 104, G);
    back.fillRect(x + 104, 0, 960 - x - 104, G);
    back.fillStyle(0x47fbfb, 0.19);
    back.fillRect(x - 104, 80, 208, G - 80);
    back.lineStyle(3, 0x88ffff, 0.97);
    for (const z of [x - 104, x + 104]) back.lineBetween(z, 85, z, G);
    scene.sprite('safe', 'rune', x, 170, 7, 1.14, t * 0.027);
    front.lineStyle(2, 0xf5ffff, hit ? 0.79 : 0.46);
    for (let i = 0; i < (simple ? 15 : 36); i++) {
      const left = (i * 139 + 1920 - ((t * 6) % 960)) % 960,
        top = (i * 51 + t * 2) % 427;
      if (Math.abs(x - left) > 126) front.lineBetween(left, top, left - 20, top + 7);
    }
  }
  scene.sprite('moroz', (staff ? 'staff' : 'cannon') + pose, b, y, 8);
  if (s.target && !intro && s.status === 'fight')
    scene.sprite('heart', 'rune', s.target.x, s.target.y, 9, 0.64, 0, s.weak ? 0.92 : 0.56);
}
export function roofHazard(scene, h, i) {
  const key = 'haz' + i;
  if (h.kind === 'parcel') {
    if (h.age < 81) {
      const t = clamp((h.age - 46) / 35, 0, 1);
      const g = scene.marks;
      g.fillStyle(0x7d1a26, 0.32);
      g.fillEllipse(h.mark, h.lane, 144, 14);
      g.lineStyle(3, 0xffcb50, 0.97);
      g.strokeEllipse(h.mark, h.lane, 142, 14);
      scene.sprite(
        key,
        'parcel',
        h.x,
        h.y,
        12,
        1 + t * 0.22,
        h.age < 46 ? h.age * 0.12 : Math.sin(h.age * 0.75) * t * 0.18
      );
    } else
      scene.sprite(key, 'spark' + (1 + Math.min(3, Math.floor((h.age - 81) / 3))), h.x, h.y, 12);
  } else if (h.kind === 'surge')
    scene
      .sprite(key, 'surge' + (2 + (Math.floor(h.age / 5) % 3)), h.x, h.y + 16, 12)
      ?.setDisplaySize(73, 45);
  else if (h.kind === 'shard') scene.sprite(key, 'effects2', h.x, h.y, 12, 0.84);
  else scene.sprite(key, h.kind, h.x, h.y, 12, h.r / 14, -h.age * 0.1);
}

// The visible leading edge and the collision ring share one radius, including in the low-cost mode.
export function rift(scene, q, calm, simple) {
  const g = scene.front,
    r = q.radius,
    a = Math.min(1, (q.life - q.age) / 12);
  g.lineStyle(12, 0x143553, 0.38 * a);
  g.strokeCircle(q.x, q.y, r);
  g.lineStyle(6, 0x67f2ff, 0.88 * a);
  g.strokeCircle(q.x, q.y, r);
  g.lineStyle(2, 0xffffdb, 0.95 * a);
  g.strokeCircle(q.x, q.y, r - 4);
  if (!calm && !simple) {
    g.lineStyle(2, 0xffe6a3, 0.67 * a);
    g.strokeCircle(q.x, q.y, r * 0.87);
  }
  const count = calm || simple ? 8 : 22;
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + q.age * 0.021;
    const x = q.x + Math.cos(angle) * r,
      y = q.y + Math.sin(angle) * r;
    if (x >= -30 && x <= 990 && y >= 0 && y <= 490)
      scene.sprite('rift' + i, 'magic16', x, y, 18, i % 2 ? 0.59 : 0.88, angle, a);
  }
}
