import { carX } from './final-streets.mjs';

const tones = {
  rift: [1040, 40, 0.52, 'triangle'],
  bells: [1244, 1175, 0.23, 'sine'],
  shout: [620, 310, 0.32, 'sawtooth'],
  blast: [138, 29, 0.57, 'sawtooth'],
  burst: [124, 39, 0.18, 'triangle'],
  shot: [225, 105, 0.07, 'sine'],
  jump: [330, 540, 0.09, 'triangle'],
  dash: [410, 110, 0.12, 'sawtooth'],
  wind: [164, 210, 0.28, 'triangle'],
  above: [820, 490, 0.36, 'sine'],
  fall: [730, 191, 0.32, 'triangle'],
  throw: [280, 90, 0.16, 'triangle'],
  slam: [91, 37, 0.28, 'triangle'],
  hurt: [190, 55, 0.33, 'sawtooth'],
  hit: [300, 185, 0.07, 'sine'],
  ready: [590, 950, 0.32, 'sine'],
  phase: [211, 420, 0.45, 'triangle'],
  super: [131, 640, 0.4, 'sawtooth'],
  loss: [247, 98, 0.64, 'triangle'],
  mob: [435, 360, 0.15, 'sine'],
};
export class Sound {
  constructor() {
    this.enabled = true;
    this.active = false;
    this.voices = new Set();
    this.track = '';
    this.carOffset = 0;
    this.carMix = 0;
  }
  unlock() {
    if (!this.ctx) {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (AudioCtor) this.ctx = new AudioCtor();
    }
    this.active = true;
    if (this.enabled) this.ctx?.resume().catch(() => {});
  }
  music(name, restart = false) {
    if (name !== 'chase' || restart) this.resetCar();
    // Keep the gesture-authorized media element when the track changes on iOS.
    if (!this.player) {
      this.player = new Audio();
      if (this.ctx?.createMediaElementSource) {
        this.bus = this.ctx.createGain();
        // Both music layers share the volume and sound-effect ducking below.
        this.theme = this.ctx.createGain();
        this.ctx.createMediaElementSource(this.player).connect(this.theme);
        this.theme.connect(this.bus);
        this.bus.connect(this.ctx.destination);
      }
    }
    if (name !== this.track) {
      this.track = name;
      this.player.src = './audio/' + name + (name === 'street' ? '.mp3' : '.m4a');
      this.player.loop = name !== 'curtain-call';
    } else if (restart) this.player.currentTime = 0;
    this.level = name === 'street' ? 0.45 : 0.34;
    if (this.bus) {
      this.bus.gain.cancelScheduledValues(this.ctx.currentTime);
      this.bus.gain.value = this.level;
    } else this.player.volume = this.level;
    if (this.enabled && this.active) {
      if (this.carMix) this.startCar();
      this.player.play().catch(() => {});
    }
  }
  async loadCar() {
    // Load only on the approach to the bar. A failed or delayed download must
    // never interrupt the chase theme or start audio over a pause/menu.
    if (!this.bus) {
      // Some WebViews expose HTML audio but no Web Audio context. Wait for
      // actual playback before ducking the theme in case autoplay is blocked.
      const clip = (this.carAudio = new Audio('./audio/bmw.m4a'));
      clip.loop = true;
      clip.volume = this.level;
      clip.onplaying = () => this.mixCarAudio();
      clip.onerror = () => this.stopCar();
      return;
    }
    const request = (this.carRequest = new AbortController());
    try {
      const response = await fetch('./audio/bmw.m4a', { signal: request.signal });
      if (!response.ok) return;
      const buffer = await this.ctx.decodeAudioData(await response.arrayBuffer());
      if (!request.signal.aborted) this.carBuffer = buffer;
    } catch {
      // Offline/unsupported AAC: keep the original theme for this run.
    }
  }
  mixCarAudio() {
    if (!this.carAudio || this.carAudio.paused) return;
    this.carAudio.volume = this.level * this.carMix;
    this.player.volume = this.level * (1 - this.carMix);
  }
  startCar() {
    if (this.carAudio) {
      this.carAudio.play().catch(() => {});
      return;
    }
    if (!this.carBuffer || this.carSource) return;
    // Avoid a second autoplay request on mobile. Reuse the unlocked context
    // and leave the theme advancing underneath so its rhythm never restarts.
    const source = this.ctx.createBufferSource();
    source.buffer = this.carBuffer;
    source.loop = true;
    this.carGain = this.ctx.createGain();
    this.carGain.gain.value = this.carMix;
    this.carGain.connect(this.bus);
    source.connect(this.carGain);
    source.start(0, this.carOffset);
    this.carSource = source;
    this.carStarted = this.ctx.currentTime;
    this.theme.gain.setTargetAtTime(1 - this.carMix, this.carStarted, 0.018);
  }
  stopCar() {
    if (this.carAudio) {
      this.carAudio.pause();
      this.player.volume = this.level;
    }
    if (!this.carSource) return;
    const now = this.ctx.currentTime;
    this.carOffset = (this.carOffset + now - this.carStarted) % this.carBuffer.duration;
    this.carSource.stop();
    this.carSource.disconnect();
    this.carGain.disconnect();
    this.carSource = this.carGain = null;
    this.theme.gain.cancelScheduledValues(now);
    this.theme.gain.setValueAtTime(1, now);
  }
  resetCar() {
    this.stopCar();
    if (this.carAudio) {
      this.carAudio.onplaying = this.carAudio.onerror = null;
      this.carAudio.removeAttribute('src');
      this.carAudio.load();
      this.carAudio = null;
    }
    this.carRequest?.abort();
    this.carRequest = this.carBuffer = null;
    this.carOffset = this.carMix = 0;
  }
  updateCar(s) {
    if (!this.active || !this.player) return;
    if (
      !this.enabled ||
      s.chapter !== 3 ||
      !s.road ||
      s.status !== 'fight' ||
      this.track !== 'chase'
    ) {
      if (this.carRequest || this.carAudio) this.resetCar();
      return;
    }
    const camera = s.road.camera;
    const x = carX(camera);
    if (x === null && carX(camera + 1900) === null) {
      if (this.carRequest || this.carAudio) this.resetCar();
      return;
    }
    if (!this.carRequest && !this.carAudio) void this.loadCar();
    if (x === null || !(this.carBuffer || this.carAudio)) return;
    // Fade back over the last 0.6 seconds of normal running. Use the actual
    // camera distance so a dash, slower phone or pause cannot move the cue.
    const mix = Math.min(1, (x + 155) / 38);
    if (mix === this.carMix) return;
    const entering = !this.carMix;
    this.carMix = mix;
    if (entering) return this.startCar();
    if (this.carAudio) return this.mixCarAudio();
    const now = this.ctx.currentTime;
    this.carGain.gain.setTargetAtTime(mix, now, 0.012);
    this.theme.gain.setTargetAtTime(1 - mix, now, 0.012);
  }
  play(key) {
    const t = tones[key],
      c = this.ctx;
    if (!t || !this.enabled || !this.active || !c || this.voices.size >= 9) return;
    const osc = c.createOscillator(),
      gain = c.createGain(),
      now = c.currentTime;
    if (this.bus && ['shout', 'above', 'wind', 'blast', 'hurt'].includes(key)) {
      const level = this.bus.gain;
      level.cancelScheduledValues(now);
      level.setTargetAtTime(this.level * 0.55, now, 0.014);
      level.setTargetAtTime(this.level, now + 0.15, 0.085);
    }
    osc.type = t[3];
    osc.frequency.setValueAtTime(t[0], now);
    osc.frequency.exponentialRampToValueAtTime(t[1], now + t[2]);
    if (key === 'bells') {
      osc.frequency.setValueAtTime(1760, now + 0.09);
      osc.frequency.setValueAtTime(2349, now + 0.16);
    }
    if (key === 'shout') {
      osc.frequency.setValueAtTime(440, now + 0.11);
      osc.frequency.linearRampToValueAtTime(760, now + 0.18);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(key === 'shot' ? 0.026 : 0.072, now + 0.009);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + t[2]);
    osc.connect(gain);
    gain.connect(c.destination);
    this.voices.add(osc);
    osc.onended = () => {
      this.voices.delete(osc);
      osc.disconnect();
      gain.disconnect();
    };
    osc.start();
    osc.stop(now + t[2] + 0.01);
  }
  pause() {
    this.active = false;
    this.player?.pause();
    this.stopCar();
    this.ctx?.suspend().catch(() => {});
  }
  destroy() {
    this.pause();
    this.resetCar();
    this.player?.removeAttribute('src');
    this.player?.load();
    this.ctx?.close().catch(() => {});
  }
}
