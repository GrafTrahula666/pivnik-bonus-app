import { waist, palms } from './mounts.mjs';
import { heroFor } from './heroes.mjs';
import { bindings } from './bindings.mjs';

export const RULES = {
  version: 4,
  width: 960,
  height: 540,
  ground: 426,
  hz: 60,
  hero: {
    normal: 5,
    hardcore: 3,
    speed: 3.85,
    jump: -9.45,
    streetJump: -8.35,
    gravity: 0.34,
    radius: 12,
    coyote: 6,
    buffer: 7,
    dashTicks: 9,
    dashShield: 6,
    dashCooldown: 54,
    grace: 75,
    manualGap: 7,
    chargeTicks: 60,
    energyMax: 100,
  },
  bossX: 766,
  phaseHealth: [74, 63, 75],
  intro: 120,
  transition: 84,
  tell: 49,
  phases: [
    {
      name: 'Цилиндр набекрень',
      sequence: ['low', 'high', 'fist', 'high', 'low', 'fist'],
      period: 173,
      rest: 86,
      mobEvery: 3,
    },
    {
      name: 'Ледяное сердце',
      sequence: ['spikes', 'icicles', 'slam'],
      period: 148,
      rest: 177,
      mobEvery: 4,
    },
    {
      name: 'Голова кругом',
      sequence: ['dive', 'beat', 'dive', 'beat'],
      period: 162,
      rest: 80,
      mobEvery: 3,
    },
  ],
  mobs: { cookie: { hp: 3, speed: 1.75 }, bauble: { hp: 3, speed: 1.25 } },
};
export const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
export const ground = RULES.ground;
export function nearSegment(x, y, x1, y1, x2, y2, r) {
  const dx = x2 - x1,
    dy = y2 - y1;
  const u = clamp(((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return (x1 + u * dx - x) ** 2 + (y1 + u * dy - y) ** 2 <= r * r;
}
export function aimPose(angle) {
  const lift = -Math.sin(angle);
  return (Math.cos(angle) < 0 ? 4 : 0) + (lift > 0.86 ? 3 : lift > 0.32 ? 2 : lift < -0.3 ? 4 : 1);
}
export function locomotionFrame(p, tick = p.animationTick || 0) {
  if (!p.grounded || p.landing)
    return 'C' + (p.landing ? 4 : p.jumpAge < 5 ? 1 : p.vy < -2 ? 2 : 3);
  if (Math.abs(p.vx) > 0.12) return 'B' + (1 + (Math.floor(p.stride / heroFor(p.id).stride) % 8));
  return 'A' + (1 + (Math.floor(tick / 8) % 6));
}
export function shotOrigin(p, angle = p.angle) {
  const side = Math.cos(angle) < 0 ? 'l' : 'r';
  if (p.id > 1) {
    const binding = bindings[p.id],
      motion = locomotionFrame(p);
    const [dx, dy] = binding.aim[aimPose(angle) - 1];
    return { x: p.x + dx, y: p.y - binding.waist[motion] + dy };
  }
  if (p.grounded && Math.abs(p.vx) <= 0.12 && (p.superPose || Math.abs(Math.sin(angle)) <= 0.32)) {
    const [dx, dy] = palms[side + (p.superPose ? 'E6' : 'D2')];
    return { x: p.x + dx, y: p.y + dy };
  }
  const legs = (p.facing < 0 ? 'l' : 'r') + locomotionFrame(p);
  const [dx, dy] = palms['aim' + aimPose(angle)];
  return { x: p.x + dx, y: p.y - waist[legs] + dy };
}
export function aimAt(p, x, y) {
  return manualRay(p, x, y).angle;
}
export function manualRay(p, x, y, edgeAim = true) {
  const poseAngle =
    Math.abs(x - p.x) < 0.001 && Math.abs(y - p.y + 60) < 0.001
      ? p.angle
      : Math.atan2(y - (p.y - 60), x - p.x);
  const origin = shotOrigin(p, poseAngle);
  // Aiming at the boundary must not turn a shot back into the arena
  // if the animated hand extends beyond it. Keep the actual launch point.
  if (edgeAim && (x === 0 || x === RULES.width || y === 0 || y === RULES.height))
    return { origin, poseAngle, angle: poseAngle };
  const dx = x - origin.x,
    dy = y - origin.y;
  const angle = Math.hypot(dx, dy) < 6 ? p.angle : Math.atan2(dy, dx);
  return { origin, poseAngle, angle };
}
