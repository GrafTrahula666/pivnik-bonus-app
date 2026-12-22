const tones = {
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
    // Keep the gesture-authorized media element when the track changes on iOS.
    if (!this.player) {
      this.player = new Audio();
      if (this.ctx?.createMediaElementSource) {
        this.bus = this.ctx.createGain();
        this.ctx.createMediaElementSource(this.player).connect(this.bus);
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
    if (this.enabled && this.active) this.player?.play().catch(() => {});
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
    this.ctx?.suspend().catch(() => {});
  }
  destroy() {
    this.pause();
    this.player?.removeAttribute('src');
    this.player?.load();
    this.ctx?.close().catch(() => {});
  }
}
