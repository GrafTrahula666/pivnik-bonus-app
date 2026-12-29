// Bake eight looping, painted-looking cels into a small shared atlas at chapter
// load. In combat only a pooled sprite's UVs and transform need to change.
export const firePage = 'winter-fire';
export const fireFrames = {};
function frame(rect, size, pivot) {
  return { page: firePage, rect, size, pivot };
}
for (let i = 0; i < 8; i++) {
  fireFrames['brand' + i] = frame([i * 112, 0, 112, 128], [93, 106], [0.5, 0.703125]);
  fireFrames['wake' + i] = frame(
    [(i % 4) * 224, 128 + 96 * (i >> 2), 224, 96],
    [181, 78],
    [0.79, 0.5]
  );
}
fireFrames.hotEdge = frame([0, 320, 128, 40], [80, 25], [0.5, 0.5]);

const circle = Math.PI * 2;
function halo(c, x, y, rx, ry) {
  c.save();
  c.translate(x, y);
  c.scale(rx, ry);
  const a = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  a.addColorStop(0, 'rgba(255,235,70,.94)');
  a.addColorStop(0.31, 'rgba(255,115,5,.80)');
  a.addColorStop(0.69, 'rgba(255,43,0,.32)');
  a.addColorStop(1, 'rgba(247,23,0,0)');
  c.fillStyle = a;
  c.fillRect(-1, -1, 2, 2);
  c.restore();
}
function leaf(c, x, y, w, h, lean, sway, fill) {
  c.fillStyle = fill;
  c.beginPath();
  c.moveTo(x - w, y);
  c.bezierCurveTo(
    x - w * 1.35 + sway,
    y - 0.39 * h,
    x + w * 0.25 - sway + lean,
    y - 0.49 * h,
    x + lean,
    y - h
  );
  c.bezierCurveTo(
    x + w * 1.1 - sway + lean,
    y - 0.78 * h,
    x + w * 0.22 + sway + lean,
    y - 0.59 * h,
    x + w * 0.78 + sway,
    y - 0.36 * h
  );
  c.quadraticCurveTo(x + w * 1.5, y - 0.43 * h, x + w * 1.2, y - 0.58 * h);
  c.bezierCurveTo(x + w * 1.8, y - 0.31 * h, x + w * 1.28, y - 0.08 * h, x + 0.4 * w, y);
  c.quadraticCurveTo(x, y + h * 0.056, x - w, y);
  c.fill();
}
function sparks(c, n, phase, x, y, width, h) {
  for (let i = 0; i < n; i++) {
    const u = (i * 0.618 + phase) % 1;
    const px = x + Math.sin(i * 37 + phase * circle) * (width * (0.36 + 0.55 * u));
    const py = y - h * u;
    const size = 0.7 + 2.25 * (1 - u);
    c.fillStyle = i % 3 ? '#ffe770' : '#fc7213';
    c.beginPath();
    c.moveTo(px, py - size * 2.35);
    c.lineTo(px + size * 0.7, py);
    c.lineTo(px, py + size);
    c.lineTo(px - size * 0.7, py);
    c.fill();
  }
}
function flameCell(c, phase, flying) {
  const turn = phase * circle;
  if (flying) {
    // Draw upright in local space, then point the trail away from the flight.
    c.translate(177, 48);
    c.rotate(-Math.PI / 2);
    halo(c, 0, -6, 46, 50);
    halo(c, 0, -61, 32, 93);
  } else {
    c.translate(56, 90);
    halo(c, 0, -8, 55, 45);
    halo(c, 0, -33, 41, 49);
  }
  const height = flying ? 152 : 77;
  const n = flying ? 3 : 5;
  for (let j = 0; j < n; j++) {
    const u = j / (n - 1) - 0.5;
    const p = turn + j * 4.12;
    const h = height * (0.82 + 0.17 * Math.cos(p) - 0.54 * Math.abs(u));
    const sway = 7 * Math.sin(p),
      lean = 10 * Math.cos(p) + u * (flying ? 3 : 13);
    const x = u * (flying ? 33 : 39);
    const y = 3 + 3.7 * Math.sin(p);
    const w = flying ? 12 : 9.5 + 1.9 * Math.sin(p);
    leaf(c, x, y, w, h, lean, sway, '#ed3503');
    leaf(c, x, y - 0.5, w * 0.81, h * 0.84, lean * 0.86, sway, '#ff7606');
    leaf(c, x, y - 1, w * 0.6, h * 0.61, lean * 0.65, sway * 0.7, '#ffd322');
    leaf(c, x, y - 1.6, w * 0.34, h * 0.39, lean * 0.43, sway * 0.36, '#fff5a2');
  }
  if (flying) {
    const d = Math.sin(turn) * 6;
    leaf(c, 0, 4, 8, 157 + 7 * Math.cos(turn), -4, d, '#ff9b06');
    leaf(c, 0, 2, 6, 139 - 9 * Math.cos(turn), -3, d, '#ffe736');
    leaf(c, 0, -1, 4, 102 - 10 * Math.sin(turn), -3, d, '#fffcd0');
  }
  sparks(c, flying ? 15 : 10, phase, 0, -12, flying ? 40 : 48, height - 12);
}
export function prepareFire(scene) {
  if (scene.registered.has(firePage)) return;
  const canvas = document.createElement('canvas');
  canvas.width = 896;
  canvas.height = 360;
  const c = canvas.getContext('2d');
  if (!c) return;
  for (let i = 0; i < 8; i++) {
    for (const name of ['brand', 'wake']) {
      const [x, y, w, h] = fireFrames[name + i].rect;
      c.save();
      c.translate(x, y);
      c.beginPath();
      c.rect(1, 1, w - 2, h - 2);
      c.clip();
      flameCell(c, i / 8, name === 'wake');
      c.restore();
    }
  }
  // An incandescent line down the curved cutting edge on the source painting.
  c.translate(0, 320);
  halo(c, 64, 20, 63, 19);
  for (const [w, color] of [
    [15, '#ff4506'],
    [10, '#ff8704'],
    [6, '#ffe53d'],
    [3.5, '#ffffdc'],
  ]) {
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(6, 23);
    c.quadraticCurveTo(57, 18 - w, 122, 16);
    c.quadraticCurveTo(54, 18 + w, 6, 23);
    c.fill();
  }
  c.setTransform(1, 0, 0, 1, 0, 0);
  scene.textures.addCanvas(firePage, canvas);
  scene.register(firePage);
}

// Centre of the two painted edges in each cel relative to the foot pivot,
// followed by their inclination and length (game units, before scaling).
const edges = [
  [
    [-85, -28, -0.61, 58],
    [101, -25, 0.92, 49],
  ],
  [
    [-143, -53, -0.57, 50],
    [144, -82, 0.68, 51],
  ],
  [
    [-102, -26, -0.59, 61],
    [105, -216, 0.82, 52],
  ],
  [
    [-92, -123, 0.43, 71],
    [63, -48, -0.64, 72],
  ],
  [
    [-113, -62, -1.16, 62],
    [102, -53, 1.43, 63],
  ],
];
const handKeys = ['handFire0', 'handFire1'];
const edgeKeys = ['hotMetal0', 'hotMetal1'];
function cell(t, index, simple) {
  const n = (Math.floor(t / 3) + index * 3) & 7;
  return simple ? n & 6 : n;
}
export function burnHands(scene, pose, x, y, scale, angle, flip, t, simple, alpha = 1) {
  const pair = edges[pose];
  if (!pair || alpha <= 0) return;
  const cos = Math.cos(angle) * scale,
    sin = Math.sin(angle) * scale;
  const dir = flip ? -1 : 1;
  for (let i = 0; i < 2; i++) {
    const [u, v, a, l] = pair[i];
    const px = x + u * dir * cos - v * sin,
      py = y + u * dir * sin + v * cos;
    const n = cell(t, i, simple);
    scene.sprite(
      handKeys[i],
      'brand' + n,
      px,
      py,
      8.35,
      scale * 0.91,
      dir * (i ? 0.19 : -0.19),
      alpha * 0.85,
      !!i
    );
    scene.sprite(edgeKeys[i], 'hotEdge', px, py, 8.42, (scale * l) / 80, angle + dir * a, alpha);
  }
}
const bladeAngles = [1.99, 1.44];
const bladeKeys = ['blade0', 'blade1', 'blade2', 'blade3'];
const fireKeys = ['bladeFire0', 'bladeFire1', 'bladeFire2', 'bladeFire3'];
const glintKeys = ['glint0', 'glint1', 'glint2', 'glint3'];
export function burnBlade(scene, index, x, y, heading, t, active, simple, scale = 0.74, alpha = 1) {
  const i = index % 2,
    n = cell(t, index, simple);
  if (active) {
    scene.sprite(fireKeys[index], 'wake' + n, x, y, 8.35, scale * 1.31, heading, 0.94);
  }
  scene.sprite(bladeKeys[index], 'blade' + i, x, y, 9.3, scale, heading - bladeAngles[i], alpha);
  scene.sprite(glintKeys[index], 'hotEdge', x, y, 9.39, scale * 0.85, heading, alpha);
  if (!active)
    scene.sprite(fireKeys[index], 'brand' + n, x, y, 9.36, scale * 0.97, 0, 0.8 * alpha, !!i);
}
