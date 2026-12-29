import { streetStep, floorAt, knockout, breakBalcony, balconyX, sill } from './street.mjs';
import { heroFor, closeGesture, flightAngle } from './heroes.mjs';
import { RULES as R, ground as G, clamp, nearSegment, shotOrigin, manualRay } from './rules.mjs';

const H = R.hero;
export const canChain = (s) => s.version >= 4 && !!s.orbit && !s.orbit.chained && s.orbit.age <= 20;
function pool(n) {
  return Array.from({ length: n }, () => ({ active: false }));
}
function insert(s, slots, fields) {
  const o = slots.find((item) => !item.active);
  if (!o) return null;
  return Object.assign(o, { active: true, id: ++s.uid, age: 0 }, fields);
}
function noise(s) {
  s.rng = (Math.imul(s.rng, 1664525) + 1013904223) >>> 0;
  return s.rng / 4294967296;
}
export function createFight(mode = 'normal', seed = 12345, phase = 0, heroId = 1) {
  phase = clamp(Math.trunc(phase) || 0, 0, 2);
  return {
    version: R.version,
    mode: mode === 'hardcore' ? 'hardcore' : 'normal',
    seed,
    rng: seed >>> 0,
    tick: 0,
    uid: 0,
    status: 'fight',
    phase,
    hp: R.phaseHealth[phase],
    intro: R.intro,
    phaseTick: 0,
    pattern: -1,
    clock: 0,
    move: '',
    end: 0,
    marks: [],
    weak: false,
    head: { x: R.bossX, y: 230, vx: 0, vy: 0 },
    bodyX: R.bossX,
    bodyPose: 1,
    headPose: 1,
    impact: 0,
    bossFlash: 0,
    bossStatus: {},
    player: {
      id: heroFor(heroId) === heroFor(1) ? 1 : heroId,
      x: 184,
      y: G,
      vx: 0,
      vy: 0,
      grounded: true,
      coyote: H.coyote,
      buffer: 0,
      jumpAge: 0,
      landing: 0,
      dash: 0,
      dashCd: 0,
      inv: 0,
      facing: 1,
      angle: 0,
      hp: mode === 'hardcore' ? H.hardcore : H.normal,
      energy: 0,
      fireCd: 0,
      cast: 0,
      superPose: 0,
      hurt: 0,
      animationTick: 0,
      stride: 0,
    },
    mobs: pool(2),
    hazards: pool(20),
    shots: pool(48),
    fx: pool(16),
    orbit: null,
    aimLock: 0,
    lockTicks: 0,
    stats: {
      shots: 0,
      melee: 0,
      ricochets: 0,
      hits: 0,
      supers: 0,
      rifts: 0,
      autoQueries: 0,
      damage: 0,
      airHits: 0,
      dashes: 0,
      jumps: 0,
      phases: [phase + 1],
    },
    events: [],
    lastHit: '',
  };
}
function event(s, key) {
  s.events.push(key);
}
function effect(s, x, y, art, life = 12) {
  return insert(s, s.fx, { x, y, art, life, spark: false });
}
function damage(s, cause) {
  const p = s.player;
  if (p.inv || s.intro || s.status !== 'fight') return;
  p.hp--;
  p.inv = H.grace;
  p.hurt = 20;
  s.stats.damage++;
  s.lastHit = cause;
  event(s, 'hurt');
  effect(s, p.x, p.y - 48, 8);
  if (p.hp <= 0) {
    s.status = 'loss';
    event(s, 'loss');
  }
}
function movePlayer(s, input) {
  const p = s.player,
    axis = clamp(input.move || 0, -1, 1);
  for (const name of ['inv', 'hurt', 'dashCd', 'fireCd', 'cast', 'superPose', 'landing'])
    if (p[name] > 0) p[name]--;
  if (input.jump || input.rise) {
    p.buffer = H.buffer;
    p.rise = !!input.rise;
  }
  if ((s.road || s.twoTiers) && input.drop && p.upper) {
    p.upper = false;
    p.grounded = false;
    p.buffer = p.coyote = 0;
    p.vy = Math.max(2, p.vy);
  }
  if (input.dash && !p.dashCd) {
    p.dash = H.dashTicks;
    p.dashDir = Math.sign(input.dash);
    p.inv = Math.max(p.inv, H.dashShield);
    p.dashCd = H.dashCooldown;
    s.stats.dashes++;
    event(s, 'dash');
  }
  p.vx = p.dash ? p.dashDir * 8.15 : axis * (s.road ? 5.2 : H.speed);
  if (p.dash) p.dash--;
  p.x = clamp(p.x + p.vx, 25, 928);
  if (p.vx) {
    p.facing = Math.sign(p.vx);
    p.stride += Math.abs(p.vx) / H.speed;
  }
  const floor = floorAt(s, p.y);
  if (p.grounded && p.y < floor) {
    p.grounded = false;
    p.vy = 0;
    p.landing = 0;
  }
  if (p.grounded) p.coyote = H.coyote;
  else p.coyote = Math.max(0, p.coyote - 1);
  if (p.buffer && p.coyote) {
    p.buffer = p.coyote = 0;
    p.grounded = false;
    const climb = (s.road || s.twoTiers) && p.rise && !p.upper;
    if (climb) p.upper = true;
    const streetJump = s.version === 3 ? -7.1 : H.streetJump;
    p.vy = climb ? -11.85 : p.upper ? -6.1 : s.road ? streetJump : H.jump;
    p.jumpAge = 0;
    s.stats.jumps++;
    event(s, 'jump');
  } else if (p.buffer) p.buffer--;
  if (!p.grounded) {
    p.jumpAge++;
    p.vy += H.gravity;
    p.y += p.vy;
    if (p.vy >= 0 && p.y >= floor) {
      if (floor < G) s.stats.landings++;
      p.y = floor;
      p.vy = 0;
      p.grounded = true;
      p.landing = 5;
    }
  }
}
function spawnMob(s) {
  if (s.mobs.some((m) => m.active) || s.intro) return;
  const kind =
    s.phase === 0 ? 'cookie' : s.phase === 1 ? 'bauble' : s.pattern % 2 ? 'cookie' : 'bauble';
  const fromLeft = s.player.x > R.width * 0.55;
  insert(s, s.mobs, {
    kind,
    air: kind === 'bauble',
    burn: 0,
    tagUntil: 0,
    streak: 0,
    lastHit: -100,
    x: fromLeft ? 35 : 920,
    y: kind === 'cookie' ? G - 25 : 195,
    dir: fromLeft ? 1 : -1,
    vx: 0,
    vy: 0,
    hp: R.mobs[kind].hp,
    dying: 0,
    hit: 0,
    mark: 0,
    baseY: 195,
    r: kind === 'cookie' ? 22 : 24,
    armed: false,
  });
  event(s, 'mob');
}
function mobs(s) {
  const p = s.player;
  for (const m of s.mobs) {
    if (!m.active) continue;
    m.age++;
    if (m.dying) {
      if (--m.dying === 0) m.active = false;
      continue;
    }
    if (m.hit) m.hit--;
    let tx = m.x,
      ty = m.y;
    if (m.kind === 'cookie') {
      const speed = m.age % 144 > 96 ? 2.45 : R.mobs.cookie.speed;
      if (m.age > 36) tx += m.dir * speed;
    } else {
      const k = m.age % 225;
      if (k < 74) {
        tx += m.dir * R.mobs.bauble.speed;
        ty = m.baseY + Math.sin(k / 16) * 14;
      }
      if (k === 74) {
        m.mark = clamp(p.x, 42, 916);
        m.startX = m.x;
        m.startY = m.y;
        m.armed = true;
        event(s, 'above');
      }
      if (k >= 116 && k <= 176) {
        const t = (k - 116) / 60;
        tx = m.startX + (m.mark - m.startX) * Math.sin((t * Math.PI) / 2);
        ty = m.startY + (G - 30 - m.startY) * Math.sin(t * Math.PI);
      }
      if (k > 176) {
        m.armed = false;
        tx += m.dir * 2;
        ty += (m.baseY - ty) * 0.1;
      }
    }
    m.vx = tx - m.x;
    m.vy = ty - m.y;
    m.x = tx;
    m.y = ty;
    if (m.age > 36 && nearSegment(m.x, m.y, p.x, p.y - 57, p.x, p.y - 16, m.r + H.radius - 3))
      damage(s, m.kind === 'cookie' ? 'Пряник' : 'Ёлочный шар');
    if (m.x < -48 || m.x > 1008 || m.age > 850) m.active = false;
  }
}
function hazard(s, kind, x, y, vx, vy, r, life = 210) {
  insert(s, s.hazards, { kind, x, y, vx, vy, r, life });
}
function nextPattern(s) {
  const phase = R.phases[s.phase];
  s.pattern++;
  s.move = phase.sequence[s.pattern % phase.sequence.length];
  s.clock = 0;
  s.end = phase.period + (['fist', 'slam', 'dive'].includes(s.move) ? phase.rest : 0);
  const x = clamp(s.player.x, 62, 897);
  s.marks = [x];
  if (s.move === 'icicles' || s.move === 'spikes') {
    const sign = x < 480 ? 1 : -1;
    s.marks.push(clamp(x + sign * (177 + Math.floor(noise(s) * 42)), 48, 912));
  }
  s.diveStart = { x: s.head.x, y: s.head.y };
  if (s.pattern > 0 && s.pattern % phase.mobEvery === 1) spawnMob(s);
  event(s, s.move === 'icicles' || s.move === 'dive' ? 'above' : 'wind');
}
function boss(s) {
  if (s.intro) {
    s.intro--;
    s.weak = false;
    return;
  }
  if (s.pattern < 0 || s.clock >= s.end) nextPattern(s);
  s.phaseTick++;
  s.clock++;
  const k = s.clock,
    m = s.move,
    hit = R.tell,
    p = s.player;
  if (s.impact) s.impact--;
  if (s.bossFlash) s.bossFlash--;
  s.bodyX = R.bossX;
  s.weak = false;
  const oldX = s.head.x,
    oldY = s.head.y;
  if (s.phase === 0) {
    if (m === 'fist') {
      s.bodyPose = k < hit ? 5 : k < hit + 25 ? 7 : 8;
      s.weak = k >= hit + 22 && k < s.end - 8;
    } else {
      s.bodyPose =
        k < hit
          ? m === 'low'
            ? 3
            : 5
          : k < hit + 16
            ? m === 'low'
              ? 4
              : 6
            : 1 + (Math.floor(k / 19) % 2);
    }
    if (k === hit && m !== 'fist') {
      hazard(s, 'snow', s.bodyX - 52, m === 'low' ? G - 29 : G - 122, -5.7, 0, 14);
      event(s, 'throw');
    }
    if (k === hit && m === 'fist') {
      hazard(s, 'wave', s.bodyX - 60, G - 13, -4.7, 0, 12);
      s.impact = 12;
      event(s, 'slam');
    }
  } else if (s.phase === 1) {
    s.bodyPose = k < hit ? (m === 'icicles' ? 3 : m === 'slam' ? 5 : 2) : k < hit + 24 ? 4 : 1;
    if (m === 'slam' && k > hit + 20) {
      s.weak = true;
      s.bodyPose = 6;
    }
    if (k === hit) {
      if (m === 'spikes') for (const x of s.marks) hazard(s, 'spike', x, G, 0, 0, 19, 49);
      if (m === 'icicles') for (const x of s.marks) hazard(s, 'icicle', x, 48, 0, 5.8, 14, 90);
      if (m === 'slam') {
        hazard(s, 'wave', s.bodyX - 62, G - 13, -5, 0, 13);
        s.impact = 12;
      }
      event(s, m === 'icicles' ? 'fall' : 'slam');
    }
  } else {
    s.bodyPose = m === 'beat' ? (k < hit ? 6 : k < hit + 24 ? 7 : 5) : 5;
    s.headPose = 1 + (Math.floor(k / 12) % 2);
    if (m === 'dive') {
      const to = s.marks[0],
        start = s.diveStart;
      if (k < hit) {
        const t = k / hit;
        s.head.x = start.x + (to - start.x) * t * 0.25;
        s.head.y = start.y + (144 - start.y) * t;
        s.headPose = 2;
      } else if (k < hit + 58) {
        const t = (k - hit) / 58;
        const arc = divePoint(s, t);
        s.head.x = arc.x;
        s.head.y = arc.y;
        s.headPose = 3;
        if (nearSegment(s.head.x, s.head.y, p.x, p.y - 62, p.x, p.y - 16, 32))
          damage(s, 'Пике головы');
      } else if (k < hit + 131) {
        s.weak = true;
        s.headPose = 4;
      } else {
        s.head.x += (R.bossX - 65 - s.head.x) * 0.026;
        s.head.y += (170 - s.head.y) * 0.035;
      }
    } else {
      const t = k / 56;
      s.head.x = clamp(oldX + Math.cos(t) * 1.75, 90, 880);
      s.head.y = oldY + (179 + 29 * Math.sin(t) - oldY) * 0.045;
      if (k === hit || k === hit + 62) {
        hazard(s, 'wave', s.bodyX - 53, G - 12, -4.6, 0, 12);
        s.impact = 10;
        event(s, 'slam');
      }
    }
    s.head.vx = s.head.x - oldX;
    s.head.vy = s.head.y - oldY;
  }
}
export function divePoint(s, t) {
  const to = s.marks[0],
    x0 = s.diveStart.x + (to - s.diveStart.x) * 0.25;
  const x = x0 + (to - x0) * t + Math.sin(t * Math.PI) * 42;
  return { x, y: 144 + (G - 146) * Math.sin(t * Math.PI * 0.72) };
}
function updateHazards(s) {
  const p = s.player;
  for (const h of s.hazards) {
    if (!h.active) continue;
    h.age++;
    h.x += h.vx;
    h.y += h.vy;
    if (h.kind === 'splat') {
      if (h.age >= h.life) h.active = false;
      continue;
    }
    if (h.kind === 'egg') {
      h.vy += 0.19;
      const hit = nearSegment(h.x, h.y, p.x, p.y - 59, p.x, p.y - 15, h.r + H.radius);
      if (hit) damage(s, h.cause);
      if (hit || h.y >= G - 6)
        Object.assign(h, { kind: 'splat', y: hit ? p.y : G, vx: 0, vy: 0, age: 0, life: 17 });
      continue;
    }
    if (h.kind === 'icicle') h.vy += 0.12;
    const hy = h.kind === 'spike' ? G - Math.min(h.age * 4, 48) : h.y;
    if (nearSegment(h.x, hy, p.x, p.y - 59, p.x, p.y - 15, h.r + H.radius))
      damage(
        s,
        h.kind === 'street'
          ? h.cause
          : { icicle: 'Сосулька', wave: 'Ледяная волна', spike: 'Шип', snow: 'Снежок' }[h.kind]
      );
    if (h.age >= h.life || h.x < -60 || h.x > 1020 || h.y > G + 20) h.active = false;
  }
}
export function bossTarget(s) {
  if (s.road || s.intro || s.status !== 'fight') return null;
  if (s.chapter === 2 || s.chapter === 3) return s.target;
  if (
    (s.phase === 1 && !s.weak) ||
    (s.phase === 2 && s.move === 'dive' && s.clock >= R.tell && s.clock < R.tell + 58)
  )
    return null;
  if (s.phase === 0 && !s.weak && ['low', 'high', 'fist'].includes(s.move) && s.clock < R.tell)
    return null;
  if (s.phase === 2)
    return { id: -1, x: s.head.x, y: s.head.y, vx: s.head.vx, vy: s.head.vy, r: 34, weak: s.weak };
  return {
    id: -1,
    x: s.bodyX,
    y: G - (s.phase === 0 ? 78 : 85),
    vx: 0,
    vy: 0,
    r: s.weak ? 39 : 33,
    weak: s.weak,
  };
}
function choose(s) {
  s.stats.autoQueries++;
  const p = s.player,
    b = bossTarget(s);
  let target = null,
    best = Infinity;
  for (const m of s.mobs) {
    if (!m.active || m.dying || m.age < 12) continue;
    const d = Math.hypot(m.x - p.x, m.y - p.y + 52);
    const rank = (d < 232 ? 0 : 3000) + d - (s.lockTicks && s.aimLock === m.id ? 55 : 0);
    if (rank < best) {
      best = rank;
      target = m;
    }
  }
  if (b && (s.weak ? 900 : 1800) < best) target = b;
  if (target) {
    s.aimLock = target.id;
    s.lockTicks = 15;
  }
  return target;
}
function lead(p, target, projectileSpeed, gravity = 0) {
  let x = target.x,
    y = target.y,
    ray;
  for (let i = 0; i < 4; i++) {
    ray = manualRay(p, x, y, false);
    const dx = x - ray.origin.x,
      dy = y - ray.origin.y;
    ray.angle = flightAngle(dx, dy, projectileSpeed, gravity);
    const horizontal = projectileSpeed * Math.cos(ray.angle);
    const flight =
      Math.abs(horizontal) > 0.1 ? Math.abs(dx / horizontal) : Math.abs(dy) / projectileSpeed;
    x = clamp(target.x + target.vx * flight, 10, 950);
    y = clamp(target.y + target.vy * flight, 48, G);
  }
  return ray;
}

function launch(s, ray, volley, options = {}) {
  const h = heroFor(s.player.id),
    angle = ray.angle + (options.offset || 0);
  const speed = options.speed ?? h.speed;
  const origin = ray.origin;
  const shot = insert(s, s.shots, {
    x: origin.x,
    y: origin.y + (options.yOffset || 0),
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    angle,
    gravity: options.gravity || 0,
    art: options.art || h.art,
    kind: options.kind || 'bolt',
    volley,
    power: options.power ?? h.power,
    orb: volley.super,
    skip: 0,
    pierced: false,
    radius: options.radius ?? 5,
    life: options.life ?? 125,
    bounces: options.bounces || 0,
    back: false,
    hitBoss: false,
    hitMob: 0,
    otherMob: 0,
    delay: options.delay || 0,
  });
  return shot;
}

function attack(s, ray, melee, charge = 1) {
  const p = s.player,
    h = heroFor(p.id);
  const volley = { super: false, energy: h.energy * (melee ? 1.55 : 1) };
  p.angle = ray.angle;
  p.poseAngle = ray.poseAngle;
  p.cast = melee ? 18 : 13;
  p.melee = melee;
  s.stats.shots++;
  event(s, 'shot');
  if (melee) {
    s.stats.melee++;
    const angle = Math.atan2(Math.sin(ray.poseAngle), Math.cos(ray.poseAngle));
    for (let i = 0; i < (p.id === 7 ? 2 : 1); i++) {
      launch(s, { origin: { x: p.x, y: p.y - 50 }, angle }, volley, {
        kind: 'strike',
        art: 'magic16',
        speed: 0,
        life: 6,
        radius: h.melee,
        delay: i * 8,
        power: h.closePower * charge,
      });
    }
    return;
  }
  const opts = { power: h.power * charge, gravity: h.gravity || 0 };
  if (p.id === 2) {
    launch(s, ray, volley, { ...opts, yOffset: -5 });
    launch(s, ray, volley, { ...opts, yOffset: 5, delay: 3 });
  } else if (p.id === 4) {
    for (const offset of [-0.094, 0, 0.094]) launch(s, ray, volley, { ...opts, offset, radius: 8 });
  } else if (p.id === 5) launch(s, ray, volley, { ...opts, kind: 'return', life: 160, radius: 10 });
  else launch(s, ray, volley, opts);
}

function beginSuper(s, input) {
  const p = s.player;
  if (!input.super) return;
  // A second release is an ordinary recorded super edge. The first cast never waits for it.
  if (canChain(s)) {
    const wave = launch(s, { origin: { x: p.x, y: p.y - 48 }, angle: 0 }, s.orbit, {
      kind: 'ring',
      art: 'rift',
      speed: 0,
      power: 7,
      life: 45,
      radius: 0,
    });
    if (wave) {
      s.orbit.chained = true;
      s.stats.rifts++;
      p.inv = Math.max(p.inv, 24);
      event(s, 'rift');
    }
    return;
  }
  if (p.energy < H.energyMax || s.orbit) return;
  const manual = s.mode === 'hardcore',
    centered = p.id === 3 || p.id === 7;
  const target = manual || centered ? null : choose(s);
  if (!manual && !centered && !target) return;
  const a =
    manual && Number.isFinite(input.super.angle)
      ? input.super.angle
      : target
        ? lead(p, target, 13).angle
        : p.angle;
  p.angle = a;
  p.poseAngle = a;
  p.energy = 0;
  p.superPose = 36;
  s.stats.supers++;
  s.orbit = { age: 0, angle: a, manual, super: true, energy: 0, anchor: { x: p.x, y: p.y - 54 } };
  if (p.id === 7) {
    p.inv = Math.max(p.inv, 68);
    p.shieldUntil = s.tick + 68;
  }
  event(s, 'super');
}

function special(s) {
  const p = s.player,
    h = heroFor(p.id),
    o = s.orbit;
  const age = ++o.age;
  const release = (options = {}, angle = o.angle, origin = shotOrigin(p, angle)) =>
    launch(s, { angle, origin }, o, { power: h.superPower, speed: 14, radius: 12, ...options });
  const aim = (speed) => {
    if (o.manual) return o.angle;
    const target = p.id === 5 ? bossTarget(s) || choose(s) : choose(s);
    return target ? lead(p, target, speed).angle : o.angle;
  };
  switch (p.id) {
    case 1:
      if (age >= 15 && age <= 45 && (age - 15) % 6 === 0) {
        const angle = o.manual ? o.angle + ((age - 15) / 6 - 2.5) * 0.073 : aim(9);
        release({ speed: 9 }, angle);
      }
      break;
    case 2:
      if (age === 9) release({ kind: 'runner', art: 'magic13', speed: 21, radius: 33 }, aim(21));
      break;
    case 3:
    case 7:
      if (age === 6 || (p.id === 3 && (age === 18 || age === 30)))
        release(
          { kind: 'ring', speed: 0, art: p.id === 3 ? 'magic10' : 'magic11', life: 54, radius: 0 },
          0,
          { x: p.x, y: p.y - 52 }
        );
      break;
    case 4:
      if ([6, 15, 24].includes(age))
        release({ art: 'magic14', yOffset: (age - 15) * 4.6, radius: 22 }, aim(14));
      break;
    case 5:
      if (age === 7) release({ kind: 'bounce', speed: 18, bounces: 6, life: 235 }, aim(18));
      break;
    case 6:
      if (age >= 8 && age <= 68 && age % 5 === 3) {
        o.angle = aim(22);
        p.poseAngle = o.angle;
        release({ kind: 'foam', speed: 22, art: 'magic9', radius: 15 }, o.angle);
      }
      break;
    case 8:
      if (age >= 6 && age <= 48 && (age - 6) % 6 === 0) {
        const i = (age - 6) / 6;
        const center = o.anchor;
        const distance = (i + 1) * 107;
        const x = center.x + Math.cos(o.angle) * distance;
        const y = center.y + Math.sin(o.angle) * distance;
        const high = i === 7;
        let origin = { x, y: Math.min(G - 32, y) };
        if (!o.manual) {
          const t = bossTarget(s) || choose(s);
          if (t)
            origin = { x: center.x + ((t.x - center.x) * (i + 1)) / 8, y: high ? t.y : G - 51 };
        }
        release(
          { kind: 'column', art: 'magic12', speed: 0, radius: high ? 70 : 39, life: 15 },
          o.angle,
          origin
        );
      }
      break;
    case 9:
      if (age === 30)
        for (let i = 0; i < 8; i++) {
          const angle = aim(16) + (i - 3.5) * (o.manual ? 0.048 : 0.014);
          release({ speed: 16 }, angle);
        }
      break;
  }
  if (age >= (p.id === 6 ? 71 : 49)) s.orbit = null;
}
function weapons(s, input) {
  const p = s.player,
    h = heroFor(p.id);
  if (s.lockTicks) s.lockTicks--;
  if (s.mode === 'normal' && !p.fireCd) {
    if (s.road?.ready) {
      const ray = manualRay(p, balconyX(s.road), sill - 29);
      p.cast = 14;
      p.melee = false;
      p.angle = ray.angle;
      p.poseAngle = ray.poseAngle;
      if (launch(s, ray, { super: false, energy: 0 }, { speed: 20 })) {
        s.stats.shots++;
        event(s, 'shot');
        p.fireCd = 48;
      }
    } else {
      const t = choose(s);
      if (t) {
        const dist = Math.hypot(t.x - p.x, t.y - p.y + 50);
        p.close =
          !!h.melee &&
          !t.air &&
          t.kind !== 'bauble' &&
          !(t.id === -1 && s.phase >= 2) &&
          t.y >= (s.road ? p.y : G) - 100 &&
          dist < h.melee - (p.close ? 0 : 14);
        attack(s, lead(p, t, h.speed, h.gravity), p.close);
        p.fireCd = s.road ? Math.round(h.gap * 0.55) : h.gap;
      } else {
        p.fireCd = 5;
        p.close = false;
      }
    }
  }
  if (s.mode === 'hardcore' && input.fire) {
    const release = (f) =>
      attack(
        s,
        manualRay(p, f.x, f.y, s.version >= 4),
        closeGesture(p, f),
        1 + clamp((f.hold || 0) / H.chargeTicks, 0, 1.7)
      );
    release(input.fire);
    if (input.extraFire) for (const f of input.extraFire) release(f);
    p.fireCd = H.manualGap;
  }
  beginSuper(s, input);
  if (s.orbit) special(s);
}

function gain(s, n) {
  const p = s.player,
    was = p.energy;
  p.energy = Math.min(H.energyMax, p.energy + n);
  if (was < H.energyMax && p.energy === H.energyMax) event(s, 'ready');
}
function advance(s) {
  if (s.hp > 0) return;
  if (s.phase === (s.phaseHealth || R.phaseHealth).length - 1) {
    s.hp = 0;
    s.status = 'win';
    event(s, 'win');
    return;
  }
  s.phase++;
  s.bossStatus = {};
  s.stats.phases.push(s.phase + 1);
  s.hp = (s.phaseHealth || R.phaseHealth)[s.phase];
  s.intro = R.transition;
  if (s.chapter === 3) {
    s.target = null;
    s.coup = s.phase === 2;
    if (s.coup) {
      s.intro = s.coupTicks;
      Object.assign(s.player, { buffer: 0, dash: 0, cast: 0, superPose: 0 });
    }
  }
  s.phaseTick = 0;
  s.pattern = -1;
  s.clock = 0;
  s.bodyPose = s.phase === 2 ? 5 : 1;
  s.weak = false;
  s.head = { x: R.bossX, y: G - 160, vx: 0, vy: 0 };
  s.orbit = null;
  s.move = '';
  s.marks = [];
  for (const pool of [s.hazards, s.mobs, s.shots]) for (const a of pool) a.active = false;
  event(s, 'phase');
}
function moveShot(s, q) {
  const p = s.player;
  q.age++;
  if (q.kind === 'strike') {
    q.x = p.x;
    q.y = p.y - 50;
  } else if (q.kind === 'ring') {
    const rift = q.art === 'rift';
    q.radius = q.age * (rift ? 24 : 19);
    if (rift) {
      for (const h of s.hazards) {
        if (!h.active || h.kind === 'spike' || h.kind === 'splat') continue;
        if (Math.abs(Math.hypot(h.x - q.x, h.y - q.y) - q.radius) > h.r + 28) continue;
        h.active = false;
        effect(s, h.x, h.y, 6);
      }
    }
  } else if (q.kind === 'return') {
    if (!q.back && (q.age >= 52 || q.x < 5 || q.x > 955 || q.y < 18 || q.y > G)) {
      q.back = true;
      q.hitBoss = false;
      q.hitMob = 0;
      q.otherMob = 0;
    }
    if (q.back) {
      const dx = p.x - q.x,
        dy = p.y - 55 - q.y;
      if (Math.hypot(dx, dy) < 19) {
        q.active = false;
        return;
      }
      q.angle = Math.atan2(dy, dx);
      q.vx = Math.cos(q.angle) * 16;
      q.vy = Math.sin(q.angle) * 16;
    }
  } else if (q.kind === 'bounce') {
    const wall = q.x + q.vx < 8 || q.x + q.vx > 952,
      floor = q.y + q.vy < 14 || q.y + q.vy > G;
    if (wall || floor) {
      if (!q.bounces--) {
        q.active = false;
        return;
      }
      if (wall) q.vx *= -1;
      if (floor) q.vy *= -1;
      if (s.mode === 'normal') {
        const t = bossTarget(s) || choose(s);
        if (t) {
          const a = Math.atan2(t.y - q.y, t.x - q.x);
          q.vx = Math.cos(a) * 18;
          q.vy = Math.sin(a) * 18;
        }
      }
      q.hitBoss = false;
      q.hitMob = 0;
      q.otherMob = 0;
      s.stats.ricochets++;
    }
  }
  q.x += q.vx;
  q.y += q.vy + q.gravity * 0.5;
  q.vy += q.gravity;
  if (q.gravity) q.angle = Math.atan2(q.vy, q.vx);
}

function touches(q, t, x, y) {
  if (q.kind === 'strike') {
    const dx = t.x - q.x,
      dy = t.y - q.y;
    return (
      Math.hypot(dx, dy) <= q.radius + t.r * 0.45 &&
      dx * Math.cos(q.angle) + dy * Math.sin(q.angle) >= -4
    );
  }
  if (q.kind === 'ring') return Math.abs(Math.hypot(t.x - q.x, t.y - q.y) - q.radius) < t.r + 17;
  if (q.kind === 'column')
    return Math.abs(t.x - q.x) < t.r + 29 && t.y >= q.y - q.radius - t.r && t.y <= G;
  return nearSegment(t.x, t.y, x, y, q.x, q.y, t.r + q.radius);
}

function hit(s, q, t) {
  const boss = t.id === -1,
    p = s.player;
  const status = boss ? s.bossStatus : t;
  let points = q.power;
  if (p.id === 3) {
    if (q.orb && status.tagUntil > s.tick) points *= 1.8;
    if (!q.orb) {
      status.streak = status.lastHit >= s.tick - 84 ? (status.streak || 0) + 1 : 1;
      status.lastHit = s.tick;
      if (status.streak >= 3) status.tagUntil = s.tick + 180;
    }
  }
  if (p.id === 2 && !q.orb) {
    status.burn = 32;
    status.burnPower = q.power * 0.125;
  }
  s.stats.hits++;
  if (boss) {
    q.hitBoss = true;
    s.hp -= points * (s.weak ? 1.55 : 1);
    s.bossFlash = 5;
    if (s.chapter === 2 ? s.phase === 0 : !s.chapter && s.phase === 2) s.stats.airHits++;
  } else {
    q.otherMob = q.hitMob;
    q.hitMob = t.id;
    t.hp -= points;
    t.hit = 8;
    if (q.kind === 'foam') t.x = clamp(t.x + Math.sign(q.vx) * 19, 22, 938);
    if (t.hp <= 0) {
      t.dying = 14;
      knockout(s, t, effect);
    }
  }
  if (q.volley.energy > 0) {
    gain(s, q.volley.energy);
    q.volley.energy = 0;
  }
  effect(s, t.x, t.y, p.id === 1 ? 6 : 8, 8);
  event(s, 'hit');
  if (!boss && p.id === 1 && !q.orb && !q.pierced && s.stats.hits % 3 === 0) {
    q.pierced = true;
    q.skip = t.id;
    return;
  }
  if (!['strike', 'ring', 'runner', 'return', 'bounce', 'column', 'foam'].includes(q.kind))
    q.active = false;
}

function projectiles(s) {
  const b = bossTarget(s);
  if (s.bossStatus.burn > 0 && --s.bossStatus.burn % 16 === 0 && b) {
    s.hp -= s.bossStatus.burnPower;
    advance(s);
    if (s.intro || s.status !== 'fight') return;
  }
  for (const m of s.mobs) {
    if (m.active && !m.dying && m.burn > 0 && --m.burn % 16 === 0) {
      m.hp -= m.burnPower;
      if (m.hp <= 0) {
        m.dying = 14;
        knockout(s, m, effect);
      }
    }
  }
  for (const q of s.shots) {
    if (!q.active) continue;
    if (q.delay) {
      q.delay--;
      continue;
    }
    const x = q.x,
      y = q.y;
    moveShot(s, q);
    if (!q.active) continue;
    if (breakBalcony(s, q, x, y)) {
      q.active = false;
      continue;
    }
    for (const m of s.mobs) {
      if (!m.active || m.dying || m.id === q.hitMob || m.id === q.otherMob || !touches(q, m, x, y))
        continue;
      hit(s, q, m);
      if (!q.active) break;
    }
    if (!q.active) continue;
    if (b && !q.hitBoss && touches(q, b, x, y)) {
      hit(s, q, b);
      advance(s);
      if (s.intro || s.status !== 'fight') return;
    } else if (
      q.kind === 'bolt' &&
      !s.chapter &&
      !s.road &&
      !s.intro &&
      s.phase !== 2 &&
      nearSegment(s.bodyX, b ? G - 157 : G - 110, x, y, q.x, q.y, b ? 27 : 50)
    ) {
      q.active = false;
      effect(s, q.x, q.y, 8, 7);
    }
    if (q.age >= q.life || q.x < -40 || q.x > 1000 || q.y < -40 || q.y > G + 40) q.active = false;
  }
}

function snowmanStage(s) {
  if (s.road) streetStep(s, insert, damage);
  else {
    boss(s);
    mobs(s);
  }
  updateHazards(s);
}

const duelX = 206;
export function finishTreeStrike(s) {
  if (s.chapter !== 3 || !s.coup || s.phase !== 2 || s.intro <= 32) return;
  // Film and skip bypass the long walk back in the fallback scene. Start
  // the duel on the same mark, keeping earned energy and remaining hearts.
  s.intro = 32;
  Object.assign(s.player, {
    x: duelX, y: G, vx: 0, vy: 0, facing: 1, grounded: true, upper: false,
    inv: 0, dashCd: 0, fireCd: 0, hurt: 0, landing: 0, coyote: H.coyote,
  });
  for (const fx of s.fx) fx.active = false;
}

// Later chapters supply their own encounters. Reward replays need only the default stage.
export function step(s, input = {}, stage = snowmanStage) {
  s.events.length = 0;
  if (s.status !== 'fight') return;
  s.tick++;
  s.player.animationTick = s.tick;
  // Clear the stage for the interruption. Use regular locomotion and gravity,
  // even when the last hit landed mid-jump or on the upper route.
  const scene = s.chapter === 3 && s.coup && s.intro > 0;
  if (scene) {
    const p = s.player;
    movePlayer(s, { move: clamp((duelX - p.x) / H.speed, -1, 1), drop: true });
    if (!p.vx) p.facing = 1;
  } else movePlayer(s, input);
  stage(s, insert, damage, effect);
  if (!scene && s.status === 'fight') {
    weapons(s, input);
    projectiles(s);
  }
  for (const f of s.fx)
    if (f.active) {
      if (f.spark) {
        f.x += f.vx;
        f.y += f.vy;
        f.vy += 0.27;
      }
      if (++f.age >= f.life) f.active = false;
    }
}
