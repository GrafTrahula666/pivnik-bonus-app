import { clamp, manualRay } from './rules.mjs';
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
    this.knob = document.querySelector('#knob');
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
  coords(x, y) {
    const r = this.world().getBoundingClientRect();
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
    for (const [id] of this.held) {
      if (this.field.hasPointerCapture(id)) this.field.releasePointerCapture(id);
    }
    this.held.clear();
    this.keys.clear();
    this.edges = {};
    this.stick = 0;
    this.lastKey = null;
    this.knob.style.transform = '';
  }
  sample() {
    const move =
      this.stick ||
      (this.keys.has('ArrowRight') || this.keys.has('KeyD') ? 1 : 0) -
        (this.keys.has('ArrowLeft') || this.keys.has('KeyA') ? 1 : 0);
    const input = { ...this.edges, move };
    this.edges = {};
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
  update(h, e) {
    const dx = e.clientX - h.sx,
      dy = e.clientY - h.sy;
    if (h.role === 'stick') {
      this.stick = Math.abs(dx) < 9 ? 0 : clamp(dx / 32, -1, 1);
      const zone = dx > 23 ? 1 : dx < -23 ? -1 : Math.abs(dx) < 9 ? 0 : h.zone;
      if (zone !== h.zone) {
        if (zone && h.zone === 0) {
          if (h.flick === zone && e.timeStamp - h.flickAt <= 250) {
            this.edges.dash = zone;
            h.flick = 0;
          } else {
            h.flick = zone;
            h.flickAt = e.timeStamp;
          }
        }
        h.zone = zone;
      }
      if (dy < -28 && dy < h.lastY - 1 && !h.up) {
        this.edges.rise = true;
        h.up = true;
      }
      if (dy > -10) h.up = false;
      if (dy > 28 && !h.down) {
        this.edges.drop = true;
        h.down = true;
      }
      if (dy < 10) h.down = false;
      h.lastY = dy;
      this.knob.style.transform =
        'translate(' + clamp(dx, -27, 27) + 'px,' + clamp(dy, -6, 6) + 'px)';
      return;
    }
    if (h.role === 'aim' || h.role === 'super') {
      const moved = Math.hypot(dx, dy);
      h.dragged ||= moved > 8;
      if (h.role === 'super' && h.dragged) {
        h.angle = Math.atan2(dy, dx);
        return;
      }
      if (h.role === 'aim') {
        const r = this.world().getBoundingClientRect();
        // Gain makes corners reachable with a thumb while starting taps remain exact world points.
        h.target = {
          x: clamp(h.base.x + ((dx * 960) / r.width) * 1.65, 0, 960),
          y: clamp(h.base.y + ((dy * 540) / r.height) * 1.65, 0, 540),
        };
        const ray = manualRay(this.getFight().player, h.target.x, h.target.y);
        h.angle = ray.angle;
        h.poseAngle = ray.poseAngle;
        const cancel = document.querySelector('#cancel').getBoundingClientRect();
        h.cancel =
          h.dragged &&
          e.clientX >= cancel.left &&
          e.clientX <= cancel.right &&
          e.clientY >= cancel.top &&
          e.clientY <= cancel.bottom;
      }
    }
  }
  pointer(e) {
    if (!this.enabled()) return;
    const type = e.type,
      id = e.pointerId;
    if (type === 'pointerdown') {
      if (e.button !== 0 || e.clientY >= innerHeight - 12 || this.held.has(id)) return;
      const button = e.target.closest('[data-role]');
      const role = button?.dataset.role || 'aim';
      if (role === 'pause' || (role === 'aim' && this.getFight().mode !== 'hardcore')) return;
      if ([...this.held.values()].some((h) => h.role === role)) return;
      const base = this.coords(e.clientX, e.clientY);
      const h = {
        role,
        sx: e.clientX,
        sy: e.clientY,
        base,
        target: base,
        angle: this.getFight().player.angle,
        start: this.getFight().tick,
        zone: 0,
        flick: 0,
        flickAt: 0,
        lastY: 0,
      };
      this.held.set(id, h);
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
      if (h.role === 'super') this.edges.super = { angle: h.angle };
    }
    if (h.role === 'stick') {
      this.stick = 0;
      this.knob.style.transform = '';
    }
    this.held.delete(id);
    if (this.field.hasPointerCapture(id)) this.field.releasePointerCapture(id);
  }
}
