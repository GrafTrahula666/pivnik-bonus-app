import { clamp, manualRay, shotOrigin } from './rules.mjs';

// Project a thumb direction into the same bounded coordinates as a direct tap.
// At the edge the hand may be off-screen. Use the shoulder ray there, as in manualRay.
export function directionPoint(player, angle) {
  const hand = shotOrigin(player, angle);
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const x = hand.x + 230 * c,
    y = hand.y + 230 * s;
  if (x > 0 && x < 960 && y > 0 && y < 540) return { x, y };
  const sx = player.x,
    sy = player.y - 60;
  const tx = c > 0 ? 960 : 0,
    ty = s > 0 ? 540 : 0;
  const dx = c ? (tx - sx) / c : Infinity;
  const dy = s ? (ty - sy) / s : Infinity;
  return dx <= dy
    ? { x: tx, y: clamp(sy + dx * s, 0, 540) }
    : { x: clamp(sx + dy * c, 0, 960), y: ty };
}

export class Controls {
  constructor(field, world, enabled, getFight, signal, onPause) {
    this.field = field;
    this.world = world;
    this.enabled = enabled;
    this.getFight = getFight;
    this.keys = new Set();
    this.held = new Map();
    this.edges = {};
    this.stick = 0;
    this.onPause = onPause;
    this.knob = field.querySelector('#knob');
    this.cancel = field.querySelector('#cancel');
    this.opts = { signal };
    for (const ev of [
      'pointerdown',
      'pointermove',
      'pointerup',
      'pointercancel',
      'lostpointercapture',
    ]) {
      field.addEventListener(ev, (e) => this.pointer(e), { signal, passive: false });
    }
    window.addEventListener('keydown', (e) => this.keyboard(e, true), this.opts);
    window.addEventListener('keyup', (e) => this.keyboard(e, false), this.opts);
    field.addEventListener('contextmenu', (e) => e.preventDefault(), this.opts);
  }
  coords(x, y, r = this.world().getBoundingClientRect()) {
    return {
      x: clamp(((x - r.left) * 960) / r.width, 0, 960),
      y: clamp(((y - r.top) * 540) / r.height, 0, 540),
    };
  }
  get preview() {
    for (const h of this.held.values()) if (h.role === 'aim' || h.role === 'super') return h;
    return null;
  }
  reset() {
    for (const [id, h] of this.held) {
      h.button?.classList.remove('pressed');
      if (this.field.hasPointerCapture(id)) this.field.releasePointerCapture(id);
    }
    this.held.clear();
    this.firePad = null;
    this.keys.clear();
    this.edges = {};
    this.stick = 0;
    this.queuedSuper = null;
    this.lastKey = null;
    this.knob.style.transform = '';
  }
  sample() {
    // Movement and jumping change the hand position under a held thumb.
    if (this.firePad) this.updateFirePad(this.firePad);
    const move =
      this.stick ||
      (this.keys.has('ArrowRight') || this.keys.has('KeyD') ? 1 : 0) -
        (this.keys.has('ArrowLeft') || this.keys.has('KeyA') ? 1 : 0);
    const input = { ...this.edges, move };
    this.edges = this.queuedSuper ? { super: this.queuedSuper } : {};
    this.queuedSuper = null;
    return input;
  }
  keyboard(e, down) {
    if (!this.enabled()) return;
    if (
      ![
        'KeyA',
        'KeyD',
        'ArrowLeft',
        'ArrowRight',
        'ArrowUp',
        'ArrowDown',
        'KeyS',
        'Space',
        'KeyW',
        'KeyX',
        'Escape',
        'KeyP',
      ].includes(e.code)
    )
      return;
    e.preventDefault();
    if (!down) {
      this.keys.delete(e.code);
      return;
    }
    if (e.repeat) return;
    this.keys.add(e.code);
    if (['ArrowUp', 'KeyW'].includes(e.code)) this.edges.rise = true;
    if (['ArrowDown', 'KeyS'].includes(e.code)) this.edges.drop = true;
    if (e.code === 'Space') this.edges.jump = true;
    if (e.code === 'Escape' || e.code === 'KeyP') {
      this.onPause();
      return;
    }
    if (e.code === 'KeyX') this.edges.super = { angle: this.getFight().player.angle };
    const dir = ['ArrowLeft', 'KeyA'].includes(e.code)
      ? -1
      : ['ArrowRight', 'KeyD'].includes(e.code)
        ? 1
        : 0;
    if (dir) {
      const now = performance.now();
      if (this.lastKey?.dir === dir && now - this.lastKey.time <= 250) this.edges.dash = dir;
      this.lastKey = { dir, time: now };
    }
  }
  updateStick(h, dx, dy, time) {
    const radius = h.radius;
    const distance = Math.hypot(dx, dy);
    const reach = radius * 0.63;
    const scale = distance > reach ? reach / distance : 1;
    this.knob.style.transform = 'translate3d(' + dx * scale + 'px,' + dy * scale + 'px,0)';

    // A diagonal still gives full running speed. The small central dead zone
    // isolates a vertical gesture from horizontal thumb jitter.
    const x = dx / Math.max(radius, distance);
    this.stick = Math.sign(x) * clamp((Math.abs(x) - 0.18) / 0.4, 0, 1);
    const zone = Math.abs(x) >= 0.45 ? Math.sign(x) : !this.stick ? 0 : h.zone;
    if (zone !== h.zone) {
      if (zone && !h.zone) {
        if (h.flick === zone && time - h.flickAt <= 250) {
          this.edges.dash = zone;
          h.flick = 0;
        } else {
          h.flick = zone;
          h.flickAt = time;
        }
      }
      h.zone = zone;
    }

    // One lane change per deflection, rearmed independently from horizontal movement.
    const vertical = dy / Math.max(radius, distance);
    if (Math.abs(vertical) < 0.2) h.vertical = 0;
    if (Math.abs(vertical) >= 0.49 && Math.sign(dy) !== h.vertical) {
      h.vertical = Math.sign(dy);
      if (dy < 0) this.edges.rise = true;
      else this.edges.drop = true;
    }
  }
  updateFirePad(h) {
    const p = this.getFight().player;
    const angle = h.dragged ? h.direction : p.facing < 0 ? Math.PI : 0;
    h.target = directionPoint(p, angle);
    const ray = manualRay(p, h.target.x, h.target.y);
    h.angle = ray.angle;
    h.poseAngle = ray.poseAngle;
  }
  update(h, e) {
    const dx = e.clientX - h.sx,
      dy = e.clientY - h.sy;
    if (h.role === 'stick') {
      this.updateStick(h, dx, dy, e.timeStamp);
      return;
    }
    if (h.role !== 'aim' && h.role !== 'super') return;
    const moved = Math.hypot(dx, dy);
    h.dragged ||= moved > 8;
    if (h.role === 'super') {
      if (h.dragged) h.angle = Math.atan2(dy, dx);
      return;
    }
    if (h.padAim) {
      if (moved > 8) h.direction = Math.atan2(dy, dx);
      this.updateFirePad(h);
    } else {
      // Direct taps stay exact. Gain makes the corners reachable with one thumb.
      h.target = {
        x: clamp(h.base.x + ((dx * 960) / h.worldWidth) * 1.65, 0, 960),
        y: clamp(h.base.y + ((dy * 540) / h.worldHeight) * 1.65, 0, 540),
      };
      const ray = manualRay(this.getFight().player, h.target.x, h.target.y);
      h.angle = ray.angle;
      h.poseAngle = ray.poseAngle;
    }
    if (h.dragged) {
      const cancel = this.cancel.getBoundingClientRect();
      h.cancel =
        e.clientX >= cancel.left &&
        e.clientX <= cancel.right &&
        e.clientY >= cancel.top &&
        e.clientY <= cancel.bottom;
    }
  }
  pointer(e) {
    if (!this.enabled()) return;
    const type = e.type,
      id = e.pointerId;
    if (type === 'pointerdown') {
      if (e.button !== 0 || e.clientY >= innerHeight - 12 || this.held.has(id)) return;
      const button = e.target.closest('[data-role]');
      const padAim = button?.dataset.role === 'fire';
      const role = padAim ? 'aim' : button?.dataset.role || 'aim';
      if (role === 'pause' || (role === 'aim' && this.getFight().mode !== 'hardcore')) return;
      if ([...this.held.values()].some((h) => h.role === role)) return;
      // Only the left stick measures from its fixed centre. The fire pad
      // starts at the thumb so even an off-centre tap fires straight ahead.
      const pad = role === 'stick' ? button.getBoundingClientRect() : null;
      const h = {
        role,
        button,
        padAim,
        sx: pad ? pad.left + pad.width / 2 : e.clientX,
        sy: pad ? pad.top + pad.height / 2 : e.clientY,
        radius: pad ? pad.width / 2 : 0,
        angle: this.getFight().player.angle,
        start: this.getFight().tick,
        zone: 0,
        flick: 0,
        flickAt: 0,
        vertical: 0,
      };
      if (padAim) this.firePad = h;
      else if (role === 'aim') {
        const r = this.world().getBoundingClientRect();
        h.worldWidth = r.width;
        h.worldHeight = r.height;
        h.base = this.coords(e.clientX, e.clientY, r);
      }
      this.held.set(id, h);
      button?.classList.add('pressed');
      this.field.setPointerCapture(id);
      if (role === 'jump') this.edges.jump = true;
      this.update(h, e);
      e.preventDefault();
      return;
    }
    const h = this.held.get(id);
    if (!h) return;
    e.preventDefault();
    if (type === 'pointermove') {
      this.update(h, e);
      return;
    }
    if (type === 'pointerup') {
      this.update(h, e);
      if (h.role === 'aim' && !h.cancel) {
        const release = { ...h.target, hold: Math.max(0, this.getFight().tick - h.start) };
        if (!this.edges.fire) this.edges.fire = release;
        else (this.edges.extraFire ??= []).push(release);
      }
      if (h.role === 'super') {
        // Preserve a second tap between two low-frequency render callbacks.
        if (this.edges.super) this.queuedSuper = { angle: h.angle };
        else this.edges.super = { angle: h.angle };
      }
    }
    if (h.role === 'stick') {
      this.stick = 0;
      this.knob.style.transform = '';
    }
    if (h.padAim) this.firePad = null;
    h.button?.classList.remove('pressed');
    this.held.delete(id);
    if (this.field.hasPointerCapture(id)) this.field.releasePointerCapture(id);
  }
}
