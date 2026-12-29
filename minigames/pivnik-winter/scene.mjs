import {
  RULES as R,
  ground as G,
  shotOrigin,
  manualRay,
  aimPose,
  locomotionFrame,
} from './rules.mjs';
import { upper, spikes, finishX, pan, balconyX, sill } from './street.mjs';
import { bindings } from './bindings.mjs';
import { closeGesture, heroFor } from './heroes.mjs';
import { scorchAlpha, blazeAlpha } from './shrimp-pub.mjs';
import { balconyFrames, upperBalcony, grannyPose } from './balcony.mjs';
import { preparePlane, prepareDetails } from './scenery.mjs';
import { divePoint } from './fight.mjs';
import {
  drawRoofs,
  drawFrost,
  roofHazard,
  rift,
  rooftopPages,
  registerFloors,
} from './roof-scene.mjs';

import {
  finalPages,
  finalFrames,
  drawFinal,
  makeFlats,
  flats,
  prepareFire,
  firePage,
} from './final-scene.mjs';
const streetPages = [
  'street-0',
  'street-1',
  'street-2',
  'street-3',
  'street-4',
  'shrimp-after',
  'street-5',
  'street-events',
  'granny-caricature',
];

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
      this.load.json('street', 'art/street.json');
      this.load.json('roofs', 'art/roofs.json');
      this.load.json('foes', 'art/final-foes.json');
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
      if (page === 'street-atlas') {
        const decor = prepareDetails(this.textures, this.frames);
        if (decor) this.registered.add(decor);
      } else if (
        page.startsWith('final-places-') ||
        page === 'final-square' ||
        page === 'final-engels' ||
        page === 'final-sosnovka' ||
        page === 'shrimp-after'
      ) {
        preparePlane(this.textures, page, this.frames);
      } else if ((page.startsWith('street-') || page.startsWith('roof-')) && this.frames[page]) {
        preparePlane(this.textures, page, this.frames);
        registerFloors(page, this.frames);
      }
      const texture = this.textures.get(page);
      for (const [id, f] of Object.entries(this.frames))
        if (f.page === page) texture.add(id, 0, ...f.rect);
      this.registered.add(page);
    }
    actorPages(id) {
      return id === 1 ? ['hero-r', 'hero-l', 'aim', 'scythe'] : ['actor' + id];
    }
    hasLevel(chapter, road) {
      return this.chapter === chapter && (!road || this.hasRoute());
    }
    hasRoute() {
      return this.registered.has(
        this.chapter === 3 ? 'final-arch' : this.chapter === 2 ? 'roof-yard2' : 'street-0'
      );
    }
    releasePage(key) {
      if (!this.registered.has(key)) return;
      for (const [name, item] of this.pictures) {
        if (item.texture.key === key) {
          item.destroy();
          this.pictures.delete(name);
        }
      }
      this.registered.delete(key);
      this.textures.remove(key);
    }
    hasActor(id) {
      return this.actorPages(id).every((key) => this.registered.has(key));
    }
    async loadActor(id, road = false, chapter = 1) {
      // Release the previous GPU texture and its pooled sprites before decoding the next fighter.
      if (this.actorId && this.actorId !== id) {
        for (const key of this.actorPages(this.actorId))
          if (chapter !== 3 || key !== 'actor8') this.releasePage(key);
      }
      this.actorId = id;
      const required = new Set(this.actorPages(id));
      if (chapter === 3) {
        prepareFire(this);
        if (road) makeFlats(this);
        for (const key of finalPages(road)) required.add(key);
      } else if (chapter === 2) {
        for (const key of rooftopPages(road)) required.add(key);
      } else if (road) {
        required.add('street-atlas');
        for (const key of streetPages) required.add(key);
      }
      if (chapter !== this.chapter) {
        const previous =
          this.chapter === 3
            ? [...finalPages(true), flats, firePage]
            : this.chapter === 2
              ? rooftopPages(true)
              : streetPages;
        for (const key of previous)
          if (!required.has(key) && key !== 'street-atlas') this.releasePage(key);
      }
      this.chapter = chapter;
      const pages = [...required].filter((key) => !this.registered.has(key));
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
      this.frames = {
        ...this.frames,
        ...this.cache.json.get('actors'),
        ...this.cache.json.get('street'),
        ...this.cache.json.get('roofs'),
        ...this.cache.json.get('foes'),
        ...finalFrames,
        ...balconyFrames,
        'shrimp-after': {
          page: 'shrimp-after',
          rect: [0, 0, 296, 390],
          size: [351, 465],
          pivot: [0, 0],
        },
        kirillScythe: {
          page: 'scythe',
          rect: [0, 0, 384, 576],
          size: [50, 85],
          pivot: [0.91, 0.85],
        },
      };
      for (const key of ['yard', 'facade', 'floor', 'rim']) preparePlane(this.textures, key);
      for (const value of Object.values(this.frames)) this.register(value.page);
      this.yard = this.add.image(480, 270, 'yard').setDisplaySize(960, 540).setDepth(-10);
      const layers = this.cache.json.get('layers');
      for (const [k, [y, h]] of Object.entries(layers)) {
        const plane = this.add
          .image(480, y, k)
          .setOrigin(0.5, 0)
          .setDisplaySize(960, h)
          .setDepth(k === 'rim' ? 22 : k === 'floor' ? -5 : -8);
        if (k === 'facade') this.facade = plane;
        if (k === 'floor') this.floor = plane;
        if (k === 'rim') this.rim = plane;
      }
      this.pavement = [0, 1].map(() =>
        this.add
          .image(0, 0, 'floor')
          .setOrigin(0, 0)
          .setDisplaySize(962, 180)
          .setDepth(-2.7)
          .setVisible(false)
      );
      this.cry = this.add
        .text(0, 0, 'А НУ, КЫШ!', {
          fontFamily: 'Arial',
          fontStyle: 'bold italic',
          fontSize: '19px',
          color: '#fff4c9',
          stroke: '#461c29',
          strokeThickness: 5,
        })
        .setOrigin(1, 0.5)
        .setDepth(16)
        .setVisible(false);
      this.snow = this.add.graphics().setDepth(-3);
      this.chains = this.add.graphics().setDepth(8);
      this.shadow = this.add.graphics().setDepth(0);
      this.marks = this.add.graphics().setDepth(3);
      this.front = this.add.graphics().setDepth(19);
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
      if (item.depth !== depth) item.setDepth(depth);
      item
        .setVisible(true)
        .setOrigin(flip ? 1 - f.pivot[0] : f.pivot[0], f.pivot[1])
        .setDisplaySize(f.size[0] * scale, f.size[1] * scale)
        .setPosition(x, y)
        .setRotation(angle)
        .setAlpha(alpha)
        .setFlipX(flip);
      item.used = this.serial;
      return item;
    }
    update(time, dt) {
      if (!this.frames || !app.scene) return;
      app.advance(dt);
      if (this.reduced !== app.simple) {
        this.reduced = app.simple;
        const zoom = this.reduced ? 0.8 : 1;
        this.game.scale.setGameSize(960 * zoom, 540 * zoom);
        this.cameras.main.setOrigin(0, 0).setZoom(zoom).setScroll(0, 0);
        this.facade.setVisible(!this.reduced);
        this.floor.setVisible(!this.reduced);
      }
      this.draw(app.view === 'fight' ? app.motion.sample(app.acc) : app.fight, app.view);
    }
    draw(s, view) {
      this.serial = (this.serial || 0) + 1;
      this.cry.setVisible(false);
      this.snow.clear();
      this.chains.clear();
      this.front.clear();
      this.shadow.clear();
      this.marks.clear();
      const p = s.player,
        t = s.tick,
        idle = view === 'poster',
        tick = idle ? Math.floor(performance.now() / 17) : t;
      const final = s.chapter === 3,
        second = s.chapter === 2 || final;
      const gl = this.snow;
      gl.fillStyle(0xffedb5, 0.13);
      for (const [x, y] of [
        [74, 234],
        [542, 155],
        [301, 177],
      ])
        gl.fillCircle(x, y, 7 + Math.sin(tick / 22) * 2);
      gl.fillStyle(0xf4f5ff, 0.55);
      const snowTime = view === 'fight' ? tick - 1 + (app.acc * R.hz) / 1000 : tick,
        flakes = s.chapter === 2 && s.road?.zone === 4 ? 0 : app.simple ? 15 : 36,
        scrollX = s.road && !second ? pan(s.road.camera) : 0;
      for (let i = 0; i < flakes; i++) {
        const x =
            (i * 173 +
              snowTime * 0.38 +
              Math.sin(snowTime / 53 + i) * 7 +
              19200 -
              (s.road?.camera || 0) * 0.62) %
            960,
          y = (i * 79 + snowTime * (0.38 + (i % 3) * 0.15)) % 527;
        if (x + scrollX < 4920 || x + scrollX > 6560) {
          if (i % 4 === 0) gl.fillCircle(x, y, 1.8);
          else gl.fillRect(x - 1, y - 1, 2, 2);
        }
      }
      const shadow = (x, y, w) => {
        this.shadow.fillStyle(0x293449, 0.25);
        this.shadow.fillEllipse(x, y, w, 10);
      };
      this.yard.setVisible(!s.road && !second);
      this.rim.setVisible(!s.road && !second);
      this.facade.setVisible(!s.road && !second && !app.simple);
      this.floor.setVisible(!s.road && !second && !app.simple);
      for (const path of this.pavement) path.setVisible(!!s.road && !second);
      if (final) drawFinal(this, s, snowTime, app.simple, app.settings.calm, app.endTime, app.firAwake);
      else if (second) {
        drawRoofs(this, s, snowTime, app.simple);
        if (!s.road) drawFrost(this, s, snowTime, app.simple, app.endTime);
      } else if (s.road) this.drawStreet(s);
      else if (!idle) shadow(s.bodyX, G + 2, 134);
      if (!idle) {
        const base = p.upper && p.y <= upper ? upper : G;
        shadow(p.x, base + 1, Math.max(21, 51 - (base - p.y) * 0.13));
      }
      const page = s.phase === 0 ? 'boss-plain' : s.phase === 1 ? 'boss-ice' : 'boss-split';
      let body = s.bodyPose;
      if (s.intro)
        body = s.phase === 0 ? (s.intro > 60 ? 1 : 2) : s.phase === 1 ? (s.intro > 40 ? 1 : 2) : 5;
      const boss = !second && !s.road && !idle && this.sprite('boss', page + body, s.bodyX, G, 7);
      if (boss) {
        if (s.bossFlash && !app.settings.calm) boss.setTint(0xffe6d8);
        else boss.clearTint();
      }
      if (!second && s.phase === 2) this.sprite('head', page + s.headPose, s.head.x, s.head.y, 10);
      if (!second && !s.road && !idle && !s.intro) this.telegraph(s);
      for (let i = 0; i < s.mobs.length; i++) {
        const m = s.mobs[i];
        if (!m.active) continue;
        if (s.road || second) {
          const n = m.dying ? (m.dying > 9 ? 7 : 8) : m.hit ? 7 : m.pose;
          const frame =
            m.kind === 'cookie'
              ? 'minions' + n
              : m.kind === 'bauble'
                ? 'minions' + (8 + n)
                : m.kind + n;
          this.sprite(
            'mob' + i,
            frame,
            m.x,
            m.y + m.offset,
            8,
            1,
            0,
            m.dying ? Math.min(1, m.dying / 6) : 1
          );
          if (!m.air) shadow(m.x, (s.road ? m.baseY + m.offset : G) + 2, 46);
          if (m.armed && !m.dying) {
            if (m.kind === 'cracker' || m.kind === 'candle') {
              this.front.lineStyle(5, 0x522139, 0.8);
              this.front.strokeCircle(m.mark, m.aimY, 14);
              this.front.lineStyle(2, 0xffdb72, 1);
              this.front.strokeCircle(m.mark, m.aimY, 14);
            }
            if (m.kind === 'witch') this.sprite('hex' + i, 'effects4', m.mark, G, 4, 0.72);
            const y = m.y - 50;
            this.front.lineStyle(6, 0x331523, 1);
            this.front.lineBetween(m.x, y - 12, m.x, y - 4);
            this.front.lineStyle(3, 0xffd770, 1);
            this.front.lineBetween(m.x, y - 12, m.x, y - 4);
            this.front.fillStyle(0xffdb72);
            this.front.fillCircle(m.x, y + 1, 2.4);
          }
          continue;
        }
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
        const point = final
          ? s.target || { x: s.bodyX, y: G - 125 }
          : s.phase === 2
            ? s.head
            : { x: s.bodyX, y: G - 96 };
        this.status('boss-mark', s.bossStatus, point.x, point.y, s.tick);
        for (const [i, m] of s.mobs.entries())
          if (m.active && !m.dying) this.status('mark-mob' + i, m, m.x, m.y, t);
        if (p.id === 7 && p.inv && s.tick < p.shieldUntil)
          this.sprite('shield', 'magic11', p.x, p.y - 52, 11, 1.14, t * 0.04, 0.75);
      }
      for (let i = 0; i < s.hazards.length; i++) {
        const h = s.hazards[i];
        if (!h.active) continue;
        if (h.kind === 'ember') {
          this.front.fillStyle(0xd82c18, 0.95);
          this.front.fillCircle(h.x, h.y, h.r + 2);
          this.front.fillStyle(0xffcc46, 1);
          this.front.fillCircle(h.x, h.y, h.r - 2);
          this.front.fillStyle(0xfffce4, 1);
          this.front.fillCircle(h.x - 2, h.y, 4);
        } else if (second && h.kind !== 'street') roofHazard(this, h, i);
        else if (h.kind === 'egg' || h.kind === 'splat')
          this.sprite(
            'haz' + i,
            h.kind === 'egg' ? 'granny15' : 'granny16',
            h.x,
            // Join the hand to the fixed simulation arc during the first few frames.
            h.kind === 'egg' && h.age < 8
              ? h.y + (this.balcony.rail - 10 - (sill - 38)) * (1 - h.age / 8)
              : h.y,
            12,
            1,
            h.kind === 'egg' ? h.age * 0.25 : 0
          );
        else if (h.kind === 'street')
          this.sprite('haz' + i, h.art, h.x, h.y, 12, 1.3, Math.atan2(h.vy, h.vx));
        else if (h.kind === 'spike')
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
            f.spark ? 'magic16' : 'effects' + f.art,
            f.x,
            f.y,
            15,
            f.spark ? 0.55 - f.age * 0.022 : 0.55 + f.age * 0.04,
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
        !(s.coup && s.intro) &&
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
      if (app.controls?.preview && view === 'fight' && !(s.coup && s.intro)) {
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
      if (!app.settings.calm && s.impact === 10 && this.lastShake !== t) {
        this.lastShake = t;
        this.cameras.main.shake(100, 0.0025);
      }
    }
    drawStreet(s) {
      const r = s.road,
        offset = r.camera,
        track = pan(offset);
      const indoor = 4920 - track;
      for (let i = 0; i < 6; i++) {
        const x = i * 1640 - track;
        // A tree straddles the join and stays visible before the next panel enters.
        if (i > 0 && x < 1170 && x > -210) this.sprite('seam' + i, 'tree', x, 431, -2, 2.1);
        if (x > 960 || x < -1642) continue;
        if (i === 5) {
          if (this.panelWidth !== innerWidth || this.panelHeight !== innerHeight) {
            this.panelWidth = innerWidth;
            this.panelHeight = innerHeight;
            this.balcony = upperBalcony(innerWidth, innerHeight);
          }
          this.sprite('pan5', 'street-5', x, this.balcony.top, -4)?.setDisplaySize(
            1642,
            this.balcony.panelHeight
          );
          continue;
        }
        const y = i < 2 ? -38 : 0;
        this.sprite('pan' + i, 'street-' + i, x, y, i === 3 ? -2.5 : -4)?.setDisplaySize(
          1642,
          i === 3 ? 540 : i < 2 ? 504 : 465
        );
      }
      const first = Math.floor(offset / 960);
      for (let i = 0; i < 2; i++) {
        const index = i + first;
        this.pavement[i]
          .setPosition(index * 960 - offset, 369 + Math.max(0, Math.min(43, (track - 2340) * 0.1)))
          .setFlipX(!!(index % 2));
      }
      // The room's floor renders above the street pavement.

      this.marks.fillStyle(0xa6c8e3, 0.07);
      this.marks.fillRect(0, 0, 960, 540);
      if (track < 2450)
        for (let i = Math.floor(offset / 498); i * 498 < offset + 1100; i++) {
          const obj = ['arrow', 'lamp', 'crates', 'tree', 'lamp'][i % 5];
          this.sprite(
            'decor' + (i % 4),
            obj,
            i * 498 + 96 - offset,
            G - 6,
            1,
            obj === 'tree' ? 0.89 : 1
          );
        }
      for (let i = Math.floor(offset / 200); i * 200 < offset + 970; i++) {
        const x = i * 200 - offset,
          style = ['iron', 'wood', 'stripe'][Math.floor(i / 11) % 3];
        this.sprite('walk' + (i % 7), style, x + 100, upper - 2, 5)?.setDisplaySize(206, 12);
      }
      for (let i = 0; i < spikes.length; i++) {
        const x = spikes[i] - offset;
        if (x < -80 || x > 1040) continue;
        this.sprite('frost' + i, 'magic12', x, G - 18, 6)?.setDisplaySize(94, 47);
      }
      this.venues(r, track);
      if (offset > finishX - 1520 && r.blast > 113)
        this.sprite('exit', 'arch', finishX - offset, G + 4, 4, 0.85);
      if (!this.reduced) {
        const x = offset * 1.08;
        for (let i = Math.max(0, Math.floor((x - 10) / 292)); i * 292 < x + 970; i++) {
          const pos = i * 292 + 146 - x;
          if (pos < indoor || pos > indoor + 1640)
            this.sprite('bank' + (i % 6), 'drift', pos, 548, 21, 1.04);
        }
      }
    }
    venues(r, track) {
      const flame = (key, x, y, t, k, alpha = 1) =>
        this.sprite(key, 'flames' + (1 + (Math.floor(t / 5) % 8)), x, y, 2, k, 0, alpha);
      const pubX = 6560 + 731 - track;
      const left = pubX - 105;
      const scorch = scorchAlpha(app.pubWasBurned, r.fire);
      if (scorch && left > -351 && left < 960)
        this.sprite('scorch', 'shrimp-after', left, 0, -3.8, 1, 0, scorch);
      const blaze = blazeAlpha(app.pubWasBurned, r.fire);
      if (blaze && pubX > -300) {
        for (let i = 0; i < 4; i++) {
          const elapsed = r.fire - 8 * i;
          if (elapsed > 0)
            flame(
              'pub' + i,
              pubX + 44 * i,
              190,
              elapsed,
              Math.min(elapsed / 15, 1) * (0.74 + 0.22 * (i % 2)),
              blaze
            );
        }
        if (r.fire > 20) flame('door', pubX + 76, 373, r.fire, 1.07, blaze);
      }
      const x = balconyX(r);
      if (x > 1050) return;
      const { rail, size, center } = this.balcony;
      const t = r.blast;
      if (!t) {
        const pose = grannyPose(r.grannyAge, r.ready);
        // Stop the waist at the handrail painted on the original building.
        const granny = this.sprite('granny', 'shout' + pose, x, rail + 6, 1, (size + 5) / 108);
        if (granny)
          granny.setCrop(0, 0, granny.width, Math.floor((granny.height * (size - 1)) / (size + 5)));
        if (!r.ready && r.grannyAge && r.grannyAge % 93 < 29)
          this.cry.setVisible(true).setPosition(x - 39, rail + 15);
        if (r.ready) {
          this.front.lineStyle(2, 0xffdb55, 1);
          this.front.strokeCircle(x, center, size / 2 + Math.sin(r.grannyAge * 0.3) * 2);
        }
        return;
      }
      this.shadow.fillStyle(0x301e25, 0.96);
      this.shadow.fillRoundedRect(x - 90, rail - size + 8, 180, size + 20, 6);
      for (let i = 0; i < 3; i++)
        flame('flat' + i, x - 56 + i * 56, rail + 14, t + 9 * i, 0.85 + 0.17 * (i % 2));
      if (t < 41)
        this.sprite('blast', 'flames' + (9 + Math.floor((t - 1) / 5)), x, rail - 27, 9, 1.6);
      const a = Math.min(t / 73, 1);
      this.sprite(
        'tumble',
        'granny' + (a < 1 ? 9 + (Math.floor(t / 6) % 4) : 13 + (Math.floor(t / 15) % 2)),
        x - 230 * a,
        rail + (G - rail) * a * a - 14 * Math.sin(Math.PI * a),
        9,
        1.08
      );
    }
    status(key, status, x, y, tick) {
      if (status.burn > 0) this.sprite(key, 'magic1', x, y - 32, 14, 1.1, -Math.PI / 2);
      else if (status.tagUntil > tick) this.sprite(key, 'magic2', x, y - 32, 14, 1.2);
    }
    projectile(q, i) {
      const key = 'shot' + i;
      if (q.art === 'rift') return rift(this, q, app.settings.calm, app.simple);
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
        preview = s.coup && s.intro ? null : app.controls?.preview,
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
      // Kirill's back attachment follows the torso, even when aiming against movement.
      const drawing =
        active &&
        (p.cast ||
          preview ||
          p.superPose ||
          (s.mode === 'normal' &&
            p.grounded &&
            !p.vx &&
            p.fireCd > 0 &&
            p.fireCd <= 3 &&
            s.aimLock));
      const left = (drawing ? aimSide : side) === 'l';
      const facing = left ? -1 : 1;
      const waistFrame = this.frames[side + id + '-legs'];
      const crouch = p.dash || s.status === 'loss';
      const belt = crouch
        ? this.frames[side + id].size[1] * 0.53
        : waistFrame
          ? waistFrame.size[1] * waistFrame.pivot[1]
          : 51;
      const sway = app.settings.calm
        ? 0
        : (p.vx ? 0.046 : 0.016) * Math.sin(t * (p.vx ? 0.27 : 0.074));
      this.sprite(
        'scythe',
        'kirillScythe',
        x - facing * (drawing ? 4 : 6),
        y - belt - 5,
        8.5,
        1,
        facing * (sway - (crouch ? 0.65 : !p.grounded ? 0.19 : p.vx ? 0.09 : 0)),
        alpha,
        left
      );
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
