// Three pooled sprites share a texture. These paint-only poses never enter
// collision tests, auto-aim or the recorded simulation.
const page = 'final-walkers';
const frame = (x, y, w, h, foot) => ({
  page,
  rect: [2 * x, 2 * y, 2 * w, 2 * h],
  size: [w, h],
  pivot: [0.5, foot / h],
});

export const walkerFrames = {};
for (let i = 0; i < 17; i++) {
  const x = i < 14 ? (i % 7) * 80 : 200 + (i - 14) * 80;
  const y = i < 14 ? Math.floor(i / 7) * 116 : 296;
  walkerFrames['coat' + i] = frame(x, y, 80, 116, 107);
}
for (let i = 0; i < 5; i++) {
  walkerFrames['bundle' + i] = frame(i * 112, 232, 112, 64, 58);
  walkerFrames['glance' + i] = frame(i * 40, 296, 40, 40, 23);
}

// Distance from the centre of the bundle to the grip plus grip-to-hip offset.
// The tied end passes behind the walker during a change of direction.
const grip = [66, 55.7, 41.04, 23.28, 0];
const headX = [8, 7, 5, 3, 0];
const gaze = (t) => {
  // A short double take, a long look over his shoulder, then face the turn.
  if (t > 191) return Math.min(2, Math.floor(Math.min(t - 192, 276 - t) / 6));
  if (t >= 48 && t < 78) return Math.min(2, Math.floor(Math.min(t - 48, 78 - t) / 4));
  return Math.max(0, Math.min(4, Math.floor(Math.min(t - 107, 175 - t) / 4)));
};

export function drawWalker(scene, centreX, tick = 0, simple = false) {
  if (centreX < -265 || centreX > 1180) return;
  const clock = (Math.floor(tick) + 398) % 552;
  const t = clock % 276;
  const walking = t < 192;
  const forward = clock < 276 === t < 234;
  const direction = forward ? 1 : -1;
  const phase = Math.floor(t / 4) % 12;
  const angle = walking ? 0 : Math.min(Math.PI, Math.max(0, ((t - 204) * Math.PI) / 60));
  const projection = Math.abs(Math.cos(angle));
  const turn =
    projection > 0.92
      ? 0
      : projection > 0.73
        ? 1
        : projection > 0.49
          ? 2
          : projection > 0.18
            ? 3
            : 4;
  const ground = 365 + Math.sin(angle) * 5;
  const x = centreX + 18 + (clock < 276 ? 1 : -1) * (Math.min(t, 192) * 1.15 - 110.4);
  const hip = x + direction * 66 * projection;
  const sack = hip - direction * grip[turn];
  if (Math.max(hip, sack) < -56 || Math.min(hip, sack) > 1016) return;
  const shift = walking ? 1.15 * Math.cos((phase * Math.PI) / 3) : 0;
  const coat = walking ? phase : 12 + turn;
  const face = gaze(t);
  const tilt = simple ? 0 : Math.sin(t * 0.09) * 0.04;
  scene.sprite('passer-bag', 'bundle' + turn, sack, ground, -7.8, 1, 0, 1, !forward);
  scene.sprite('passer-coat', 'coat' + coat, hip, ground, -7.7, 1, 0, 1, !forward);
  scene.sprite(
    'passer-head',
    'glance' + face,
    hip + direction * headX[turn],
    ground - 88 + shift,
    -7.6,
    1,
    tilt,
    1,
    !forward
  );
}
