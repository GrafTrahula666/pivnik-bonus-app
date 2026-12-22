import { RULES } from './rules.mjs';

export const tickMs = 1000 / RULES.hz;

// Keep the fractional remainder between display callbacks. Discarding it can
// turn a slightly early 60 Hz frame into a 33 ms gap.
export class FramePacer {
  rate = 0;
  next = 0;
  elapsed = 0;

  advance(time, dt, rate) {
    this.elapsed += dt;
    if (rate !== this.rate || !rate) {
      this.rate = rate;
      this.next = time;
    }
    if (time + 1 < this.next) return null;
    if (rate) {
      const interval = 1000 / rate;
      this.next += interval * (1 + Math.floor((time + 1 - this.next) / interval));
    }
    const elapsed = this.elapsed;
    this.elapsed = 0;
    return elapsed;
  }
}

const pools = ['mobs', 'hazards', 'shots', 'fx'];
const mix = (a, b, t) => a + (b - a) * t;

function snapshot(view, source) {
  view.prevX = source.x;
  view.prevY = source.y;
  view.prevId = source.id;
}

function position(view, source, t) {
  const follow = view.prevId === source.id &&
    Math.abs(view.prevX - source.x) < 60 && Math.abs(view.prevY - source.y) < 60;
  view.x = follow ? mix(view.prevX, source.x, t) : source.x;
  view.y = follow ? mix(view.prevY, source.y, t) : source.y;
}

// Positions alone belong to the renderer. Input, collisions and the server
// replay always see the unmodified, fixed-step simulation.
export class Motion {
  constructor(state) {
    this.state = state;
    const view = this.view = Object.create(state);
    view.player = Object.create(state.player);
    if (state.road) view.road = Object.create(state.road);
    for (const key of pools) view[key] = state[key].map(slot => Object.create(slot));
  }

  capture() {
    const { state, view } = this;
    this.phase = state.phase;
    this.road = state.road;
    this.camera = state.road?.camera;
    this.bodyX = state.bodyX;
    if (this.head !== state.head) {
      this.head = state.head;
      view.head = Object.create(state.head);
    }
    snapshot(view.head, state.head);
    snapshot(view.player, state.player);
    for (const key of pools) {
      const slots = state[key];
      for (let i = 0; i < slots.length; i++) {
        if (slots[i].active) snapshot(view[key][i], slots[i]);
      }
    }
  }

  sample(remainder) {
    const { state, view } = this;
    if (this.road !== state.road || this.phase !== state.phase || this.head !== state.head)
      return state;
    const t = Math.max(0, Math.min(1, remainder / tickMs));
    view.road = state.road ? view.road : null;
    if (state.road) view.road.camera = mix(this.camera, state.road.camera, t);
    view.bodyX = mix(this.bodyX, state.bodyX, t);
    position(view.head, state.head, t);
    position(view.player, state.player, t);
    for (const key of pools) {
      const slots = state[key];
      for (let i = 0; i < slots.length; i++) {
        if (slots[i].active) position(view[key][i], slots[i], t);
      }
    }
    return view;
  }
}
