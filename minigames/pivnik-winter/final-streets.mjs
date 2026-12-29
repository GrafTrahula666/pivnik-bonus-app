import { finalIce, finalFinish, coupTicks, impactTick } from './finale.mjs';
import { span, upper } from './street.mjs';
import { ground as G } from './rules.mjs';
import { walkerFrames, drawWalker } from './final-walkers.mjs';

// Each stop has a continuous illustration. Only adjacent paintings overlap.
// The last two markers share one extended view along the same facade.
export const flats = 'winter-flats';
export const places = [
  'final-places-a',
  'final-places-b',
  'final-places-c',
  'final-places-d',
  'final-sosnovka',
  'final-places-f',
];
export const backdrops = {
  ...walkerFrames,
  'final-engels': {
    page: 'final-engels',
    pivot: [0, 0],
    rect: [0, 0, 1728, 576],
    size: [1300, 480],
  },
  'final-square': {
    page: 'final-square',
    pivot: [0, 0],
    rect: [0, 0, 1440, 810],
    size: [960, 540],
  },
  'final-mityay': {
    page: 'final-mityay',
    pivot: [0.5, 1],
    rect: [0, 0, 224, 336],
    size: [78, 117],
  },
  'final-plaid': { page: 'final-plaid', pivot: [0.5, 1], rect: [0, 0, 224, 360], size: [69, 110] },
  night: { page: flats, pivot: [0, 0], rect: [0, 0, 960, 540], size: [960, 540] },
  plate47: { page: flats, pivot: [0.5, 0.5], rect: [2, 544, 338, 74], size: [66, 14.45] },
  fixtureGlow: { page: flats, pivot: [0.5, 0.5], rect: [352, 544, 120, 120], size: [96, 96] },
};
for (const [i, page] of places.entries()) {
  const w = [1260, 1260, 1180, 1260, 1404, 1404][i];
  backdrops[page] = {
    page,
    pivot: [0.5, 0],
    rect: [0, 0, 1728, 576],
    size: [w, 480],
  };
}

// Bake the snow under the paintings and the two small overlays once per route.
// The plate is typeset at atlas resolution so the region survives downscaling.
export const plateNumber = 'В666ОР';
export function makeFlats(scene) {
  if (scene.registered.has(flats)) return;
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 666;
  const c = canvas.getContext('2d');
  const sky = c.createLinearGradient(0, 0, 0, 540);
  for (const [a, tint] of [
    [0, '#1c2850'],
    [0.62, '#83789e'],
    [0.72, '#b6bdd8'],
    [0.82, '#dcdff0'],
    [0.94, '#9bafd1'],
    [1, '#66799b'],
  ])
    sky.addColorStop(a, tint);
  c.fillStyle = sky;
  c.fillRect(0, 0, 960, 540);
  c.fillStyle = '#192137';
  c.fillRect(2, 544, 338, 74);
  c.fillStyle = '#f9efd6';
  c.fillRect(8, 550, 326, 62);
  c.fillStyle = '#131925';
  c.fillRect(259, 550, 4, 62);
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (let i = 0; i < plateNumber.length; i++) {
    c.font = '900 ' + (i >= 1 && i <= 3 ? 68 : 50) + 'px Arial, sans-serif';
    c.fillText(plateNumber[i], 30 + i * 41, i >= 1 && i <= 3 ? 584 : 589, 39);
  }
  c.font = '900 48px Arial, sans-serif';
  c.fillText('47', 299, 573, 62);
  c.font = 'bold 14px Arial, sans-serif';
  c.fillText('RUS', 283, 603, 30);
  for (const [i, color] of ['#fff', '#2252ba', '#d54536'].entries()) {
    c.fillStyle = color;
    c.fillRect(301, 595 + 5 * i, 26, 5);
  }
  const lamp = c.createRadialGradient(412, 604, 1, 412, 604, 60);
  lamp.addColorStop(0, '#fff6b8');
  lamp.addColorStop(0.18, '#ffb954b0');
  lamp.addColorStop(1, '#ff702200');
  c.fillStyle = lamp;
  c.fillRect(352, 544, 120, 120);
  scene.textures.addCanvas(flats, canvas);
  scene.register(flats);
}

// Keep instruments and performers in the same frame so the stage is also
// correct when starting a new run with a different hero in the same scene.
const band = [
  [4, [90, 46, 435, 546], 166],
  [9, [632, 9, 596, 581], 189],
  [2, [107, 621, 443, 623], 187],
  [7, [684, 657, 478, 587], 167],
];
for (const [id, rect, height] of band) {
  backdrops['artist' + id] = {
    page: 'final-band',
    rect,
    pivot: [0.5, 1],
    size: [(height * rect[2]) / rect[3], height],
  };
}
const quartet = [-265, -94, 77, 222];
const trio = [-218, -21, 176];
function drawBand(scene, centre, hero) {
  if (centre < -310 || centre > 1298) return;
  const slots = band.some(([id]) => hero === id) ? trio : quartet;
  let slot = 0;
  for (const [id] of band) {
    if (id === hero) continue;
    const x = centre + slots[slot++];
    if (x < -100 || x > 1060) continue;
    scene.sprite('musician-' + id, 'artist' + id, x, 353, -8.5);
  }
}
const spots = [-220, -150, 0, 148, 220];

function drawPlaces(scene, camera, tick, simple, hero) {
  // Ease the camera into its normal parallax speed without exposing the left edge.
  const pan = camera + 480 * Math.max(0, 1 - camera / 1050) ** 2;
  for (let i = 0; i < places.length; i++) {
    const centre = 480 + (i * span + 740 - pan) * 0.44;
    const x = i === 5 ? Math.max(centre, frontageLeft(camera) - 612) : centre;
    const id = places[i];
    const half = backdrops[id].size[0] / 2;
    if (x < -half || x > 960 + half) continue;
    scene.sprite('vista' + i, id, x, 0, -10 + i * 0.2);
    if (i === 1 && x > -225 && x < 815) {
      const guestX = x + 179;
      scene.shadow.fillStyle(0x28213d, 0.3);
      scene.shadow.fillEllipse(guestX, 371, 66, 8);
      scene.sprite('station-friend', 'final-mityay', guestX, 372, 0.2);
    }
    if (i === 3 && x > -117 && x < 928) {
      const guestX = x + 72;
      scene.shadow.fillStyle(0x28213d, 0.3);
      scene.shadow.fillEllipse(guestX, 369, 64, 9);
      scene.sprite('tobacco-friend', 'final-plaid', guestX, 370, 0.2);
    }
    if (i === 4) drawWalker(scene, x, tick, simple);
    if (i === 5) drawBand(scene, x, hero);
    if (i === 5 && !simple) {
      for (let j = 0; j < 5; j++) {
        const sx = x + spots[j];
        if (sx < -54 || sx > 1014) continue;
        scene.sprite(
          'concert' + j,
          'fixtureGlow',
          sx,
          188,
          -8.6,
          1.08,
          0,
          0.38 + 0.29 * Math.sin(tick / 14 + j * 1.35)
        );
      }
    }
  }
}

export const guestIds = [4, 7, 8, 13, 14, 15, 17, 19, 20, 22, 23, 24, 25, 26, 28, 33, 36];
export function albumRect(i) {
  return [2 + (i % 6) * 290, 2 + Math.floor(i / 6) * 514, 288, 512];
}
for (const [i, n] of guestIds.entries()) {
  const [x, y] = albumRect(i);
  // Uniform area without the closing titles. Full stills remain in the pause album.
  backdrops['print' + n] = {
    page: 'final-album',
    pivot: [0.5, 0.5],
    rect: [x, y + 73, 288, 253],
    size: [67, 59],
  };
}
function memories(scene, offset) {
  const g = scene.shadow;
  for (let i = 0; i < guestIds.length; i++) {
    const x = 7 * span - 150 + i * 99 - offset;
    if (x < -70 || x > 1030) continue;
    const y = 119 + Math.sin(i * 0.72) * 4;
    g.lineStyle(2, 0x151b29, 1);
    g.lineBetween(x - 50, y - 42, x + 50, y - 42);
    g.fillStyle(0x161b2e, 0.6);
    g.fillRect(x - 39, y - 32, 78, 75);
    g.fillStyle(0xffe6c6, 0.98);
    g.fillRect(x - 37, y - 33, 74, 70);
    g.fillStyle(0xcd743e, 1);
    g.fillRect(x - 3, y - 44, 6, 16);
    scene.sprite('mem' + i, 'print' + guestIds[i], x, y, 1);
  }
}
// The last two route markers share a single painting. All positions are relative
// to one wall, so the party cannot slide away from the passage as the camera moves.
function frontageLeft(camera) {
  const remaining = finalFinish - 788 - camera;
  return -334 + remaining * 0.2 + Math.max(0, remaining - 3100) * 0.14;
}
export function carX(camera) {
  const x = frontageLeft(camera) + 170;
  return x > -155 && x < 1115 ? x : null;
}
function drawFrontage(scene, offset) {
  const left = frontageLeft(offset);
  if (left > 1060) return;
  scene.sprite('frontage', 'final-engels', left, 0, -7);
  if (left > -105) scene.sprite('corner-tree', 'tree', left - 13, 407, -6, 1.14);
  const car = carX(offset);
  const crowd = left + 1045;
  if (car !== null) {
    scene.shadow.fillStyle(0x28213d, 0.27);
    scene.shadow.fillEllipse(car, 412, 284, 14);
    scene.sprite('car', 'car-party', car, 413, 2);
    scene.sprite('registration', 'plate47', car - 100, 390.5, 2.1, 1, 0.034);
  }
  if (crowd < 1190) {
    scene.shadow.fillStyle(0x202043, 0.24);
    scene.shadow.fillEllipse(crowd, 402, 419, 17);
    scene.sprite('guests', 'spectators', crowd, 404, 2);
  }
}
export function streets(scene, s, simple) {
  const road = s.road,
    offset = road?.camera || 0;
  if (road) {
    scene.sprite('blue-hour', 'night', 0, 0, -12);
    drawPlaces(scene, offset, s.tick ?? 0, simple, s.player?.id);
    drawFrontage(scene, offset);
    if (road.zone >= 6) memories(scene, offset);
    for (const [i, [world, lane]] of finalIce.entries()) {
      const x = world - offset;
      if (x > -60 && x < 1020)
        scene.sprite('ice' + i, 'magic12', x, lane - 18, 6)?.setDisplaySize(92, 45);
    }
    if (!road.zone && offset < 350) scene.sprite('forward', 'arrow', 260 - offset, G, 2, 0.8);
  } else {
    scene.sprite('square', 'final-square', 0, 0, -8);
    const fade =
      s.status === 'win'
        ? 0
        : s.phase === 0
          ? 0.12
          : s.phase === 1
            ? 0.26
            : s.phase === 2
              ? s.coup && s.intro > coupTicks - impactTick
                ? 0.33
                : 0.04
              : s.phase === 3
                ? 0.46
                : 0.59;
    scene.snow.fillStyle(s.phase < 3 ? 0x17122b : 0x340f24, fade);
    scene.snow.fillRect(0, 0, 960, 418);
  }
  const first = Math.floor(offset / 200);
  const tiers = !s.coup || !s.intro;
  for (let i = first; tiers && i < first + 6; i++) {
    const x = i * 200 - offset + 100;
    scene
      .sprite('rail' + (i % 6), 'iron', x, upper - 2, road && road.zone >= 6 ? 1 : 0)
      ?.setDisplaySize(201, 13);
  }
  if (!simple) {
    const a = Math.floor(offset / 322);
    for (let i = a; i < a + 5; i++)
      scene.sprite('bank' + (i % 5), 'drift', i * 322 - offset, 532, 20, 1.14);
  }
}
