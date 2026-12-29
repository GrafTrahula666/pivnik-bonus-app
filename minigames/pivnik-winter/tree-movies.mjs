// One decoder, only for the next transition. Nothing is loaded on the poster or in chapters I–II.
const clips = [
  ['tree-wake', 'Пробуждение Ёлки'],
  ['tree-claws', 'Стальные ветви'],
  ['tree-storm', 'Третья форма Ёлки'],
  ['tree-strike', 'Один удар'],
];
export class TreeMovies {
  constructor(layer) {
    this.layer = layer;
  }
  prepare(phase) {
    if (this.phase === phase) return;
    this.clear();
    if (!clips[phase]) return;
    this.phase = phase;
    const video = document.createElement('video');
    if (!video.canPlayType('video/mp4')) return;
    this.video = video;
    video.playsInline = true;
    video.disablePictureInPicture = true;
    video.disableRemotePlayback = true;
    video.preload = 'auto';
    video.setAttribute('aria-label', clips[phase][1]);
    this.layer.prepend(video);
    video.src = './video/' + clips[phase][0] + '.mp4';
  }
  begin(phase, finish) {
    this.prepare(phase);
    const v = this.video;
    if (!v || v.error) {
      this.clear();
      return false;
    }
    this.finish = finish;
    return true;
  }
  // An old play() promise can settle after a pause, a skip, or even a new attempt.
  play(withSound, onAudio) {
    const v = this.video;
    const run = (this.run = new AbortController());
    const live = () => !run.signal.aborted;
    const on = (name, fn) => v.addEventListener(name, fn, { signal: run.signal });
    let cursor = -1;
    const fallback = () => {
      const shown = this.phase === 3 ? v.currentTime >= 3.32 : this.phase !== 2 && v.currentTime >= 2;
      this.end(shown);
    };
    const watch = () => {
      if (v.currentTime <= cursor) return;
      cursor = v.currentTime;
      clearTimeout(this.timer);
      this.timer = setTimeout(fallback, 2000);
    };
    on('error', fallback);
    on('ended', () => this.end(true, true));
    on('timeupdate', watch);
    on('playing', () => {
      this.layer.classList.add('showing');
      if (!v.muted) onAudio();
    });
    const attempt = async () => {
      try {
        await v.play();
      } catch {
        if (!live()) return;
        // Mobile webviews may allow only muted playback outside the start gesture.
        if (v.muted || v.error) return fallback();
        v.muted = true;
        try {
          await v.play();
        } catch {
          if (live()) fallback();
        }
      }
    };
    v.muted = !withSound;
    watch();
    void attempt();
  }
  pause() {
    this.run?.abort();
    this.run = null;
    clearTimeout(this.timer);
    this.video?.pause();
  }
  end(shown, ended = false) {
    const finish = this.finish;
    this.clear();
    finish?.(shown, ended);
  }
  clear() {
    this.phase = null;
    this.finish = null;
    if (!this.video) return;
    this.pause();
    this.layer.classList.remove('showing');
    this.video.removeAttribute('src');
    this.video.load();
    this.video.remove();
    this.video = null;
  }
}
