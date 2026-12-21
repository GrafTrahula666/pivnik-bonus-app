import {
  RULES as R,
  ground as G,
  shotOrigin,
  manualRay,
  aimPose,
  locomotionFrame,
} from './rules.mjs';
import { bindings } from './bindings.mjs';
import { closeGesture, heroFor } from './heroes.mjs';
import { divePoint } from './fight.mjs';

export function makeScene(app) {
  return class WinterScene extends Phaser.Scene {
    constructor() {
      super('courtyard');
      this.pictures = new Map();
      this.registered = new Set();
      this.reduced = false;
    }
    preload() {
      this.load.on('loaderror', (f) => app.failed('Не удалось загрузить ' + f.key + '.'));
      this.load.json('frames', 'art/frames.json');
      this.load.json('actors', 'art/actors.json');
      this.load.json('layers', 'art/layers.json');
      for (const k of [
        'yard',
        'facade',
        'floor',
        'rim',
        'magic',
        'boss-plain',
        'minions',
        'effects',
      ])
        this.load.image(k, 'art/' + k + '.webp');
    }
    register(page) {
      if (this.registered.has(page) || !this.textures.exists(page)) return;
      const texture = this.textures.get(page);
      for (const [id, f] of Object.entries(this.frames))
        if (f.page === page) texture.add(id, 0, ...f.rect);
      this.registered.add(page);
    }
    actorPages(id) {
      return id === 1 ? ['hero-r', 'hero-l', 'aim'] : ['actor' + id];
    }
    hasActor(id) {
      return this.actorPages(id).every((key) => this.registered.has(key));
    }
    async loadActor(id) {
      // Release the previous GPU texture and its pooled sprites before decoding the next fighter.
      if (this.actorId && this.actorId !== id) {
        for (const key of this.actorPages(this.actorId)) {
          for (const [name, item] of this.pictures) {
            if (item.texture.key === key) {
              item.destroy();
              this.pictures.delete(name);
            }
          }
          this.registered.delete(key);
          this.textures.remove(key);
        }
      }
      this.actorId = id;
      const pages = this.actorPages(id).filter((key) => !this.registered.has(key));
      const pending = pages.map(
        (key) =>
          new Promise((resolve) => {
            this.load.once('filecomplete-image-' + key, () => {
              this.register(key);
              resolve();
            });
            this.load.image(key, 'art/' + key + '.webp');
          })
      );
      if (!this.load.isLoading()) this.load.start();
      await Promise.all(pending);
    }
    create() {
      this.frames = this.cache.json.get('frames')?.frames;
      if (!this.frames || app.error) return;
      this.frames = { ...this.frames, ...this.cache.json.get('actors') };
      for (const value of Object.values(this.frames)) this.register(value.page);
      this.add.image(480, 270, 'yard').setDisplaySize(960, 540).setDepth(-10);
      const layers = this.cache.json.get('layers');
      for (const [k, [y, h]] of Object.entries(layers)) {
        const plane = this.add
          .image(480, y, k)
          .setOrigin(0.5, 0)
          .setDisplaySize(960, h)
          .setDepth(k === 'rim' ? 22 : k === 'floor' ? -5 : -8);
        if (k === 'facade') this.facade = plane;
        if (k === 'floor') this.floor = plane;
      }
      this.snow = this.add.graphics().setDepth(-3);
      this.shadow = this.add.graphics().setDepth(0);
      this.marks = this.add.graphics().setDepth(3);
      this.front = this.add.graphics().setDepth(19);
      this.lastTime = performance.now();
      app.ready(this);
      // Warm the next atlas while the poster and phase one are already usable.
      for (const k of ['boss-ice', 'boss-split']) {
        this.load.once('filecomplete-image-' + k, () => this.register(k));
        this.load.image(k, 'art/' + k + '.webp');
      }
      this.load.start();
    }
    sprite(key, id, x, y, depth = 8, scale = 1, angle = 0, alpha = 1, flip = false) {
      const f = this.frames[id];
      if (!f || !this.registered.has(f.page)) return;
      let item = this.pictures.get(key);
      if (!item) {
        item = this.add.image(0, 0, f.page, id);
        this.pictures.set(key, item);
      }
      if (item.frame.name !== id || item.texture.key !== f.page) item.setTexture(f.page, id);
      item
        .setVisible(true)
        .setOrigin(flip ? 1 - f.pivot[0] : f.pivot[0], f.pivot[1])
        .setDisplaySize(f.size[0] * scale, f.size[1] * scale)
        .setPosition(x, y)
        .setDepth(depth)
        .setRotation(angle)
        .setAlpha(alpha)
        .setFlipX(flip);
      item.used = this.serial;
      return item;
    }
    update() {
      if (!this.frames || !app.scene) return;
      const now = performance.now(),
        dt = Math.max(0, now - this.lastTime);
      this.lastTime = now;
      app.advance(dt);
      if (this.reduced !== app.simple) {
        this.reduced = app.simple;
        const zoom = this.reduced ? 0.8 : 1;
        this.game.scale.setGameSize(960 * zoom, 540 * zoom);
        this.cameras.main.setOrigin(0, 0).setZoom(zoom).setScroll(0, 0);
        this.facade.setVisible(!this.reduced);
        this.floor.setVisible(!this.reduced);
      }
      this.draw(app.fight, app.view);
    }
    draw(s, view) {
      this.serial = (this.serial || 0) + 1;
      this.snow.clear();
      this.front.clear();
      this.shadow.clear();
      this.marks.clear();
      const p = s.player,
        t = s.tick,
        idle = view === 'poster',
        tick = idle ? Math.floor(performance.now() / 17) : t;
      const gl = this.snow;
      gl.fillStyle(0xffedb5, 0.13);
      for (const [x, y] of [
        [74, 234],
        [542, 155],
        [301, 177],
      ])
        gl.fillCircle(x, y, 7 + Math.sin(tick / 22) * 2);
      gl.fillStyle(0xf4f5ff, 0.77);
      const flakes = app.simple ? 15 : 36;
      for (let i = 0; i < flakes; i++) {
        const x = (i * 173 + tick * 0.38 + Math.sin(tick / 53 + i) * 7) % 960,
          y = (i * 79 + tick * (0.38 + (i % 3) * 0.15)) % 527;
        gl.fillCircle(x, y, i % 4 === 0 ? 1.8 : 1);
      }
      const shadow = (x, y, w) => {
        this.shadow.fillStyle(0x293449, 0.25);
        this.shadow.fillEllipse(x, y, w, 10);
      };
      if (!idle) shadow(s.bodyX, G + 2, 134);
      if (!idle) shadow(p.x, G + 1, Math.max(21, 51 - (G - p.y) * 0.13));
      const page = s.phase === 0 ? 'boss-plain' : s.phase === 1 ? 'boss-ice' : 'boss-split';
      let body = s.bodyPose;
      if (s.intro)
        body = s.phase === 0 ? (s.intro > 60 ? 1 : 2) : s.phase === 1 ? (s.intro > 40 ? 1 : 2) : 5;
      const boss = !idle && this.sprite('boss', page + body, s.bodyX, G, 7);
      if (boss) {
        if (s.bossFlash && !app.settings.calm) boss.setTint(0xffe6d8);
        else boss.clearTint();
      }
      if (s.phase === 2) this.sprite('head', page + s.headPose, s.head.x, s.head.y, 10);
      if (!idle && !s.intro) this.telegraph(s);
      for (let i = 0; i < s.mobs.length; i++) {
        const m = s.mobs[i];
        if (!m.active) continue;
        const base = m.kind === 'cookie' ? 0 : 8,
          n = m.dying
            ? m.dying > 8
              ? 7
              : 8
            : m.hit
              ? 7
              : m.armed
                ? m.age % 225 < 116
                  ? 5
                  : 6
                : m.kind === 'cookie' && m.age % 144 > 71
                  ? m.age % 144 > 96
                    ? 6
                    : 5
                  : 1 + (Math.floor(m.age / 7) % 4);
        this.sprite(
          'mob' + i,
          'minions' + (base + n),
          m.x,
          m.y + (base ? 0 : 25),
          8,
          1,
          0,
          1,
          m.dir > 0
        );
        if (!base) shadow(m.x, G + 2, 44);
        if (m.armed && m.age % 225 < 116) this.marker(m.mark, G, 22, 'fall');
      }
      if (!idle) {
        this.hero(s, tick);
        const point = s.phase === 2 ? s.head : { x: s.bodyX, y: G - 96 };
        this.status('boss-mark', s.bossStatus, point.x, point.y, s.tick);
        for (const [i, m] of s.mobs.entries())
          if (m.active && !m.dying) this.status('mark-mob' + i, m, m.x, m.y, t);
        if (p.id === 7 && p.inv && s.tick < p.shieldUntil)
          this.sprite('shield', 'magic11', p.x, p.y - 52, 11, 1.14, t * 0.04, 0.75);
      }
      for (let i = 0; i < s.hazards.length; i++) {
        const h = s.hazards[i];
        if (!h.active) continue;
        if (h.kind === 'spike')
          this.sprite(
            'haz' + i,
            'effects2',
            h.x,
            G - Math.min(h.age * 3, 40) + 11,
            11,
            0.83,
            Math.PI
          );
        else
          this.sprite(
            'haz' + i,
            'effects' + { snow: 1, icicle: 2, wave: 3 }[h.kind],
            h.x,
            h.y - (h.kind === 'wave' ? 5 : 0),
            11,
            1,
            h.kind === 'snow' ? -h.age * 0.09 : 0
          );
      }
      for (let i = 0; i < s.shots.length; i++) {
        const q = s.shots[i];
        if (q.active && q.age && !q.delay) this.projectile(q, i);
      }
      for (let i = 0; i < s.fx.length; i++) {
        const f = s.fx[i];
        if (f.active)
          this.sprite(
            'fx' + i,
            'effects' + f.art,
            f.x,
            f.y,
            15,
            0.55 + f.age * 0.04,
            0,
            1 - f.age / f.life
          );
      }
      if (p.id === 9 && s.orbit && s.orbit.age < 30) {
        this.sprite('lotus', 'magic15', p.x, p.y - 13, 8, 1, 0, 0.84);
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4 + s.orbit.age * 0.17;
          this.sprite(
            'orbit' + i,
            'magic8',
            p.x + Math.cos(a) * 57,
            p.y - 54 + Math.sin(a) * 31,
            Math.sin(a) < 0 ? 8 : 12,
            1,
            a + Math.PI / 2
          );
        }
      }
      if (p.id === 1 && s.orbit && s.orbit.age < 16)
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3 + s.orbit.age * 0.145;
          this.sprite(
            'orbit' + i,
            'effects5',
            p.x + Math.cos(a) * 43,
            p.y - 57 + Math.sin(a) * 31,
            12,
            0.8,
            a
          );
        }
      if (
        view === 'fight' &&
        s.mode === 'hardcore' &&
        p.energy >= R.hero.energyMax &&
        !app.controls?.preview &&
        p.id !== 7 &&
        p.id !== 3
      ) {
        const x = p.x,
          y = p.y - 51,
          dx = Math.cos(p.angle),
          dy = Math.sin(p.angle);
        const g = this.front;
        g.lineStyle(4, 0x231e21, 0.9);
        g.lineBetween(x + 48 * dx, y + 48 * dy, x + 66 * dx, y + 66 * dy);
        g.lineStyle(2, 0xffdb8a, 1);
        g.lineBetween(x + 48 * dx, y + 48 * dy, x + 66 * dx, y + 66 * dy);
        g.fillStyle(0xffdb8a);
        g.fillCircle(x + 66 * dx, y + 66 * dy, 3);
      }
      if (app.controls?.preview && view === 'fight') {
        const h = app.controls.preview,
          ray = h.role === 'aim' ? manualRay(p, h.target.x, h.target.y) : null;
        if (ray) {
          h.angle = ray.angle;
          h.poseAngle = ray.poseAngle;
        }
        const m = ray?.origin || shotOrigin(p, h.angle),
          c = h.cancel ? 0xed786d : 0xffe4a0;
        const g = this.front;
        const len = h.role === 'super' ? 113 : 81,
          cs = Math.cos(h.angle),
          sn = Math.sin(h.angle);
        const hDef = heroFor(p.id);
        const guide = () => {
          if (ray && closeGesture(p, h.target)) {
            g.beginPath();
            g.arc(p.x, p.y - 50, hDef.melee, ray.poseAngle - 0.82, ray.poseAngle + 0.82);
            g.strokePath();
          } else if (ray && hDef.gravity) {
            g.beginPath();
            g.moveTo(m.x, m.y);
            for (let t = 1; t <= 14; t++)
              g.lineTo(
                m.x + hDef.speed * t * cs,
                m.y + hDef.speed * t * sn + 0.5 * hDef.gravity * t * t
              );
            g.strokePath();
          } else g.lineBetween(m.x, m.y, m.x + len * cs, m.y + len * sn);
        };
        g.lineStyle(3, 0x302a37, 0.9);
        guide();
        g.lineStyle(1.5, c, 1);
        const charge = Math.min(1, (s.tick - (h.start ?? s.tick)) / R.hero.chargeTicks);
        if (h.role === 'aim' && charge > 0) {
          g.beginPath();
          g.arc(m.x, m.y, 8, -Math.PI / 2, -Math.PI / 2 + charge * Math.PI * 2);
          g.strokePath();
        }
        guide();
        if (h.role === 'aim') {
          g.strokeCircle(h.target.x, h.target.y, 7);
          g.lineBetween(h.target.x - 11, h.target.y, h.target.x + 11, h.target.y);
          g.lineBetween(h.target.x, h.target.y - 11, h.target.x, h.target.y + 11);
        }
      }
      for (const im of this.pictures.values()) if (im.used !== this.serial) im.setVisible(false);
      if (this.facade) this.facade.x = 480 + (idle ? 0 : (p.x - 184) * 0.0014);
      if (!app.settings.calm && s.impact === 10 && this.lastShake !== t) {
        this.lastShake = t;
        this.cameras.main.shake(100, 0.0025);
      }
    }
    status(key, status, x, y, tick) {
      if (status.burn > 0) this.sprite(key, 'magic1', x, y - 32, 14, 1.1, -Math.PI / 2);
      else if (status.tagUntil > tick) this.sprite(key, 'magic2', x, y - 32, 14, 1.2);
    }
    projectile(q, i) {
      const key = 'shot' + i;
      if (q.kind === 'ring') {
        const d = q.radius * 2;
        this.sprite(
          key,
          q.art,
          q.x,
          q.y,
          12,
          1,
          0,
          Math.max(0.14, 0.68 - d / 3200)
        )?.setDisplaySize(d, d);
      } else if (q.kind === 'column') {
        const height = (G - q.y + q.radius) * Math.min(1, q.age / 3);
        this.sprite(
          key,
          q.art,
          q.x,
          G - height / 2,
          11,
          1,
          0,
          Math.min(1, (16 - q.age) / 4)
        )?.setDisplaySize(78, height);
      } else if (q.kind === 'runner') {
        const flip = q.vx < 0;
        this.sprite(key, q.art, q.x - q.vx * 2, q.y, 12, 2.1, q.angle, 0.85);
        this.sprite('runner' + i, 'h2-E6', q.x, q.y + 52, 13, 1, 0, 0.87, flip)?.setTint(0xffbe48);
      } else if (q.kind === 'strike') {
        const reach = q.radius * (0.55 + q.age * 0.055);
        this.sprite(
          key,
          q.art,
          q.x + reach * Math.cos(q.angle),
          q.y + reach * Math.sin(q.angle),
          13,
          1,
          q.angle,
          0.96 - q.age * 0.085
        );
      } else {
        const spin = q.kind === 'bounce' || q.kind === 'return';
        this.sprite(
          key,
          q.art,
          q.x,
          q.y,
          13,
          q.orb ? 1.55 : 1 + Math.min(0.5, (q.power - 1) * 0.2),
          spin ? q.age * 0.28 : q.angle
        );
      }
    }
    marker(x, y, r, kind) {
      const g = this.marks;
      g.lineStyle(5, 0x292734, 0.88);
      g.strokeEllipse(x, y, r * 2, 13);
      g.lineStyle(2, 0xffcf82, 1);
      g.strokeEllipse(x, y, r * 2, 13);
      if (kind === 'fall') {
        g.lineBetween(x, y - 39, x, y - 14);
        g.lineBetween(x - 5, y - 20, x, y - 13);
        g.lineBetween(x + 5, y - 20, x, y - 13);
      } else {
        g.lineBetween(x - 8, y - 5, x, y - 17);
        g.lineBetween(x, y - 17, x + 8, y - 5);
      }
    }
    telegraph(s) {
      const k = s.clock;
      if (k < R.tell) {
        if (['spikes', 'icicles', 'dive'].includes(s.move))
          for (const x of s.marks) this.marker(x, G, 25, s.move === 'icicles' ? 'fall' : 'rise');
        if (s.move === 'spikes')
          for (let i = 0; i < s.marks.length; i++)
            this.sprite('mark' + i, 'effects4', s.marks[i], G, 4, 0.7 + Math.sin(k / 4) * 0.06);
        if (s.move === 'dive') {
          for (let i = 0; i <= 12; i++) {
            const v = divePoint(s, i / 12);
            this.marks.fillStyle(0x282736, 0.9);
            this.marks.fillCircle(v.x, v.y, 3.8);
            this.marks.fillStyle(0xffd98e, 1);
            this.marks.fillCircle(v.x, v.y, 2);
          }
        } else if (['high', 'low'].includes(s.move)) {
          const y = G - (s.move === 'high' ? 122 : 29);
          this.sprite('wind-ball', 'effects1', s.bodyX - 80, y, 10, 0.64);
          this.marks.lineStyle(2, 0xffe3a8, 1);
          for (let i = 0; i < 3; i++) {
            const x = s.bodyX - 107 - i * 12;
            this.marks.lineBetween(x + 6, y - 4, x, y);
            this.marks.lineBetween(x, y, x + 6, y + 4);
          }
        }
      }
      if (s.weak && s.phase !== 2) {
        const g = this.front,
          y = G - (s.phase === 1 ? 85 : 78);
        g.lineStyle(2, 0xa7fbf3, 0.85);
        g.strokeCircle(s.bodyX, y, 18 + Math.sin(k / 8) * 3);
      }
    }
    hero(s, t) {
      const p = s.player,
        preview = app.controls?.preview,
        a =
          preview?.poseAngle ??
          preview?.angle ??
          (p.superPose ? p.angle : (p.poseAngle ?? p.angle));
      const side = p.facing < 0 ? 'l' : 'r',
        aimSide = Math.cos(a) < 0 ? 'l' : 'r';
      let id;
      if (s.status === 'loss') id = 'D' + Math.min(8, 5 + Math.floor(app.endTime / 122));
      else if (p.hurt) id = 'A' + (p.hurt > 10 ? 7 : 8);
      else if (p.dash) id = 'C' + (5 + Math.min(3, Math.floor((9 - p.dash) / 2)));
      else id = locomotionFrame(p, t);
      const alpha = p.inv && !app.settings.calm && Math.floor(t / 5) % 2 ? 0.68 : 1;
      const x = p.x,
        y = p.y;
      const active = !p.hurt && !p.dash && s.status === 'fight';
      if (p.id > 1) {
        const base = 'h' + p.id + '-';
        const stationary = p.grounded && !p.landing && Math.abs(p.vx) < 0.12;
        let flip = side === 'l';
        if (active && p.superPose && stationary && !preview) {
          id = 'E' + Math.min(8, 1 + Math.floor((36 - p.superPose) / 4.5));
          flip = aimSide === 'l';
        } else if (active && p.cast && p.melee && !preview && stationary) {
          const elapsed = 18 - p.cast;
          const n = elapsed < 2 ? 1 : elapsed < 8 ? 2 : elapsed < 14 ? 3 : 4;
          id = p.id === 8 && (n === 2 || n === 3) ? 'E6' : 'D' + n;
          flip = aimSide === 'l';
        } else if (active && (p.cast || preview || p.superPose || (p.id === 6 && s.orbit))) {
          this.sprite('hero', base + id + '-legs', x, y, 9, 1, 0, alpha, flip);
          this.sprite(
            'torso',
            base + 'aim' + aimPose(a),
            x,
            y - bindings[p.id].waist[id],
            10,
            1,
            0,
            alpha
          );
          return;
        }
        this.sprite('hero', base + id, x, y, 10, 1, 0, alpha, flip);
        return;
      }
      if (active) {
        if (p.superPose && p.grounded && Math.abs(p.vx) < 0.1) {
          this.sprite(
            'hero',
            aimSide + 'E' + Math.min(8, 1 + Math.floor((36 - p.superPose) / 4.5)),
            x,
            y,
            10,
            1,
            0,
            alpha
          );
          return;
        }
        if (p.cast || preview || p.superPose) {
          const directional =
            preview || !p.grounded || Math.abs(p.vx) > 0.12 || Math.abs(Math.sin(a)) > 0.32;
          if (!directional) {
            this.sprite(
              'hero',
              aimSide + 'D' + Math.min(4, 2 + Math.floor((12 - p.cast) / 4)),
              x,
              y,
              10,
              1,
              0,
              alpha
            );
            return;
          }
          const legs = this.frames[side + id + '-legs'];
          if (legs) {
            this.sprite('hero', side + id + '-legs', x, y, 9, 1, 0, alpha);
            this.sprite(
              'torso',
              'aim' + aimPose(a),
              x,
              y - legs.pivot[1] * legs.size[1] + 4,
              10,
              1,
              0,
              alpha
            );
            return;
          }
        }
      }
      if (
        s.mode === 'normal' &&
        p.grounded &&
        !p.hurt &&
        !p.dash &&
        !p.vx &&
        s.status === 'fight' &&
        p.fireCd > 0 &&
        p.fireCd <= 3 &&
        s.aimLock
      ) {
        this.sprite('hero', aimSide + 'D1', x, y, 10, 1, 0, alpha);
        return;
      }
      this.sprite('hero', side + id, x, y, 10, 1, 0, alpha);
    }
  };
}
