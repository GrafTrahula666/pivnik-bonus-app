// Full materialized client with fixture APIs; never sends production writes.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
process.env.NODE_ENV = 'test';
process.env.PIVNIK_TEST_IMPORT = '1';
process.env.DATABASE_URL = 'postgres://fixture:fixture@127.0.0.1:1/fixture';
const { documentSecurityHeaders, renderAppIndex } = await import('../universal-server.js');

const root = process.cwd();
const output = path.join(root, 'artifacts/pivnik-lab-browser-smoke');
await fs.mkdir(output, { recursive: true });
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.m4a': 'audio/mp4', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const tgIndex = await renderAppIndex('telegram');
let servingPlatform;
const server = createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    const isVk = servingPlatform === 'vk';
    const base = isVk ? path.join(root, 'vk-hosting-build') : root;
    let name = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
    if (name === 'run/' || name === 'winter-fight/') name += 'index.html';
    const file = path.resolve(base, isVk ? name : name.replace(/^run\//, 'minigames/pivnik-run/').replace(/^winter-fight\//, 'minigames/pivnik-winter/'));
    assert(file.startsWith(base + path.sep));
    const data = name === 'index.html' && !isVk ? tgIndex : await fs.readFile(file);
    res.writeHead(200, { ...(name === 'index.html' && !isVk ? documentSecurityHeaders('telegram') : {}), 'content-type': mime[path.extname(name)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}), args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const results = [];
const diagnostics = [];
let activePage;
try {
  for (const platform of ['telegram', 'vk']) {
    servingPlatform = platform;
    for (const width of [320, 390, 430, 1280]) {
      const name = `${platform}-${width}`;
      // The normal visual smoke uses reduced motion. Add actual moving-liquid
      // Android profiles for both runtimes, without touching real accounts.
      const androidTier = width === 320 ? 'low' : width === 390 ? 'high' : null;
      const androidUserAgent = androidTier === 'low'
        ? 'Mozilla/5.0 (Linux; Android 12; Redmi 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36'
        : 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
      const telegramClass = androidTier === 'low' ? 'LOW' : 'HIGH';
      const userAgent = platform === 'telegram'
        ? `${androidUserAgent} Telegram-Android/12.0 (Android fixture; Android 15; SDK 35; ${telegramClass})`
        : `${androidUserAgent} VKAndroidApp/9.0`;
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        reducedMotion: androidTier ? 'no-preference' : 'reduce',
        ...(androidTier ? { userAgent, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {})
      });
      if (androidTier) {
        await context.addInitScript((tier) => {
          Object.defineProperty(navigator, 'deviceMemory', { configurable: true, get: () => tier === 'low' ? 2 : 8 });
          Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, get: () => tier === 'low' ? 4 : 8 });
          if (tier === 'low') {
            // Simulate a real Android failure: context exists but fragment
            // shader compilation is rejected by its GPU/WebView driver.
            const originalShaderStatus = WebGLRenderingContext.prototype.getShaderParameter;
            WebGLRenderingContext.prototype.getShaderParameter = function(shader, param) {
              if (param === this.COMPILE_STATUS && this.canvas.closest('.mazut-fluid')) return false;
              return originalShaderStatus.call(this, shader, param);
            };
            // Older Android WebViews have MediaQueryList.addListener only.
            if (typeof MediaQueryList !== 'undefined') {
              MediaQueryList.prototype.addEventListener = undefined;
            }
          }
        }, androidTier);
      }
      const page = await context.newPage();
      activePage = page;
      const errors = [];
      const calls = [];
      let leagueMode = 'full';
      let chessAvailable = false;
      let inquirySaved = false;
      let visitCount = 2;
      const leader = { rank: 1, name: 'Лидер QA', spend: 1234, showAvatar: false };
      const wheelStatus = { freeAvailable: true, nextFreeAt: null };
      const spin = { kind: 'free', prize: { code: 'bonus-20' }, createdAt: '2026-11-01T10:00:00Z' };
      const earned = { code: 'first', rarity: 'common', title: 'Первая покупка', description: 'Условие первой покупки', earned: true, rewardBonus: 5 };
      const locked = { code: 'next', rarity: 'common', title: 'Следующая покупка', earned: false, progress: { percent: 25, current: 1, target: 4, label: '1 из 4' } };
      diagnostics.length = 0;
      page.on('pageerror', e => { errors.push(e.message); diagnostics.push(e.message); });
      page.on('console', msg => {
        if (msg.type() === 'error') diagnostics.push(msg.text());
      });
      const profile = { id: '4242', provider: platform, firstName: 'Lab', lastName: 'QA', role: 'user', balance: 321, termsAccepted: true, onboardingComplete: true, avatarSource: 'preset_male', profileFrame: 'none', totalLiters: 12.5, beerProgressLiters: 3, beerGiftLiters: 0, status: { name: 'Путник', bonusPercent: 5 }, privacy: {}, availableFrames: [{ code: 'visit-frost', title: 'Новогодняя шапочка' }] };
      const payload = { token: 'fixture-session', profile, statuses: [], design: null };
      await page.addInitScript(() => {
        window.fixtureTelegramSwipesEnabled = true;
        window.Telegram = { WebApp: {
          initData: 'fixture-init',
          ready() {}, expand() {}, setHeaderColor() {}, setBackgroundColor() {}, setBottomBarColor() {},
          isVersionAtLeast() { return true; },
          platform: 'android', isFullscreen: false,
          requestFullscreen() { this.isFullscreen = true; },
          exitFullscreen() { this.isFullscreen = false; },
          get isVerticalSwipesEnabled() { return window.fixtureTelegramSwipesEnabled; },
          disableVerticalSwipes() { window.fixtureTelegramSwipesEnabled = false; },
          enableVerticalSwipes() { window.fixtureTelegramSwipesEnabled = true; },
          BackButton: { onClick(handler) { window.fixtureTelegramBack = handler; }, show() {}, hide() {} }
        } };
      });
      await page.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.pathname.endsWith('/vendor/vk-bridge.js')) {
          return route.fulfill({ contentType: 'text/javascript', body: `window.vkBridge={send:async(method)=>method==='VKWebAppGetLaunchParams'?{vk_app_id:54694987,vk_user_id:4242,vk_ts:123456,vk_platform:'mobile_iphone',sign:'fixture'}:method==='VKWebAppGetUserInfo'?{id:4242,first_name:'Lab',last_name:'QA'}:{}};` });
        }
        if (url.pathname.startsWith('/api/')) {
          calls.push({ path: url.pathname, method: request.method(), body: request.postData(), auth: request.headers().authorization });
          let body = {};
          if (['/api/auth', '/api/bootstrap', '/api/me'].includes(url.pathname)) body = payload;
          if (url.pathname === '/api/me/visits') body = { visits: visitCount, markedToday: true, delivered: [] };
          if (url.pathname === '/api/visits/leaderboard') {
            body = { total: 2, nextOffset: null, entries: [{ rank: 1, name: 'Гость QA', visits: 12 }, { rank: 2, name: 'Вы', visits: 2 }] };
          }
          if (url.pathname === '/api/me/qr') body = { shortCode: 'QA4242', image: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>' };
          let status = 200;
          if (url.pathname === '/api/achievements') body = { achievements: [earned, locked], profileAchievements: [earned] };
          if (url.pathname === '/api/leaderboard/monthly') {
            status = leagueMode === 'error' ? 503 : 200;
            body = { month: 'ноябрь 2026 г.', leaders: leagueMode === 'full' ? [leader] : [] };
            if (width === 390 && leagueMode === 'error') await new Promise(resolve => setTimeout(resolve, 300));
          }
          if (url.pathname === '/api/leaderboard/seasons') body = { seasons: [{ month: 'октябрь 2026 г.', leaders: [leader] }] };
          if (url.pathname === '/api/run/leaderboard') body = { leaders: [], me: null, total: 0 };
          if (url.pathname === '/api/winter/start') body = { ticket: 'fixture-winter-ticket', seed: 12071 };
          if (url.pathname === '/api/winter/winners') {
            body = url.searchParams.get('offset') === '1'
              ? { total: 2, nextOffset: null, entries: [{ name: 'Скрытый гость' }] }
              : { total: 2, nextOffset: 1, entries: [{ name: 'Победитель QA' }] };
          }
          if (url.pathname === '/api/run/start') body = { ticket: 'fixture-run-ticket' };
          if (url.pathname === '/api/wheel/status') body = wheelStatus;
          if (url.pathname === '/api/wheel/history') body = { spins: [spin] };
          if (url.pathname === '/api/wheel/spin') body = { spin, status: { freeAvailable: false, canAffordPaid: false }, account: { balance: 341 } };
          if (url.pathname === '/api/lab/chess') {
            status = chessAvailable ? 200 : 503;
            body = chessAvailable ? { url: 'https://ruslanych-ai-production.up.railway.app/' } : { error: 'Недоступно' };
          }
          if (url.pathname === '/api/shop/catalog') body = { items: [
            { code: 'frame-lights', title: 'Огоньки', priceType: 'bonus', bonusPrice: 100, active: true }
          ] };
          if (url.pathname === '/api/me/profile' && request.method() === 'PUT') {
            profile.profileFrame = request.postDataJSON().profileFrame;
            body = { profile };
          }
          if (url.pathname === '/api/shop/buy') {
            profile.availableFrames.push({ code: 'lights', title: 'Огоньки' });
            profile.profileFrame = 'lights';
            profile.balance -= 100;
            body = { profile };
          }
          if (url.pathname === '/api/shop/inquiries') body = inquirySaved ? { ok: true, inquiry: { id: '72' } } : { ok: true, inquiry: { id: 'preview' } };
          return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        }
        if (url.origin === 'https://ruslanych-ai-production.up.railway.app') return route.fulfill({ contentType: 'text/html', body: '<title>Chess fixture</title><p>Chess fixture</p>' });
        if (url.origin === origin) return route.continue();
        return route.fulfill({ status: 204, body: '' });
      });
      const launch = `${origin}/?bundle=${platform === 'vk' ? 'vk' : 'tg'}&vk_app_id=54694987&vk_user_id=4242&vk_ts=123456&vk_platform=mobile_iphone&sign=fixture`;
      await page.goto(`${launch}&winter=0`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !document.querySelector('#appShell').classList.contains('hidden') && document.querySelector('.mazut-home'));
      await page.waitForFunction(() => document.querySelector('#clientBalance')?.textContent === '321', null, { timeout: 5000 });
      if (androidTier) {
        await page.waitForFunction(() => {
          const canvas = document.querySelector('.mazut-fluid canvas');
          return canvas?.width > 0 && canvas?.height > 0 && canvas.dataset.mazutQuality;
        });
        const probe = await page.evaluate(() => {
          const canvas = document.querySelector('.mazut-fluid canvas');
          const marker = document.createElement('div');
          marker.style.animationDuration = '2s';
          document.body.appendChild(marker);
          const computedDuration = getComputedStyle(marker).animationDuration;
          marker.remove();
          return {
            tier: document.documentElement.dataset.pivnikPerformance,
            renderer: canvas.dataset.mazutQuality,
            engine: canvas.dataset.mazutRenderer,
            inkVisible: (() => {
              if (canvas.dataset.mazutRenderer !== 'software') return null;
              const data = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
              if (!data) return false;
              for (let i = 3; i < data.length; i += 64 * 4) {
                if (data[i] > 30) return true;
              }
              return false;
            })(),
            pixels: canvas.width * canvas.height,
            android: document.documentElement.classList.contains('android-webview'),
            reduced: document.documentElement.classList.contains('reduce-effects'),
            motion: matchMedia('(prefers-reduced-motion: reduce)').matches,
            cssDuration: computedDuration,
            canvasBounds: canvas.getBoundingClientRect().toJSON()
          };
        });
        assert.equal(probe.android, true, `${name}: Android WebView class missing`);
        assert.equal(probe.tier, androidTier, `${name}: bootstrap performance tier mismatch`);
        assert.equal(probe.renderer, androidTier, `${name}: Mazut performance tier mismatch`);
        if (androidTier === 'low') {
          assert.equal(probe.engine, 'software', `${name}: failed Android WebGL shader did not switch to 2D`);
          assert.equal(probe.inkVisible, true, `${name}: fallback engine paints no visible Mazut`);
        } else {
          assert.equal(probe.engine, 'webgl', `${name}: powerful Android did not retain GPU Mazut`);
        }
        assert.equal(probe.reduced, androidTier === 'low', `${name}: motion fallback mismatch`);
        assert.equal(probe.motion, false, `${name}: simulated motion unexpectedly reduced`);
        assert(probe.pixels > 0 && probe.canvasBounds.width > 0, `${name}: fluid renderer has no canvas`);
        if (androidTier === 'high') {
          assert(Number.parseFloat(probe.cssDuration) > 1, `${name}: high-end CSS animation is suppressed`);
        } else {
          assert(Number.parseFloat(probe.cssDuration) < .001, `${name}: low-end CSS fallback absent`);
        }
        console.log(`PASS ${name} Android moving-fluid quality=${probe.renderer} pixels=${probe.pixels} CSS animation=${probe.cssDuration}`);
      }
      const homeLayout = await page.evaluate(() => {
        const qr = document.querySelector('#heroQrButton').getBoundingClientRect();
        const lab = document.querySelector('.mazut-lab').getBoundingClientRect();
        const hiddenLegacy = ['.spaceverse-business-card', '.home-league-card', '.home-wheel-card'];
        const leftover = hiddenLegacy.filter(selector => {
          const element = document.querySelector('.mazut-home > ' + selector);
          return element && getComputedStyle(element).display !== 'none';
        });
        return { qr: {width:qr.width,height:qr.height}, labWidth:lab.width, leftover };
      });
      assert.equal(homeLayout.leftover.length, 0, `${name}: legacy cards overlay the Mazut scene`);
      assert(homeLayout.qr.width >= 105, `${name}: QR retained old hero icon dimensions`);
      assert(Math.abs(homeLayout.qr.width - homeLayout.labWidth) <= 2,
        `${name}: the two Mazut dock actions are not equally wide`);
      assert(homeLayout.qr.height >= 70, `${name}: QR dock action is too short`);
      // V20.6 intentionally reinstated the old city image on the shell pseudo
      // layers. Neither the image nor a warm legacy tint may show around Mazut.
      const stone = await page.evaluate(() => {
        const shell = document.querySelector('#appShell');
        const root = document.documentElement;
        const bg = node => {
          const style = getComputedStyle(node);
          return { color: style.backgroundColor, image: style.backgroundImage };
        };
        return {
          html: bg(root),
          body: bg(document.body),
          shell: bg(shell),
          main: bg(shell.querySelector('main')),
          topbar: bg(shell.querySelector('.topbar')),
          home: bg(shell.querySelector('.mazut-home.active')),
          stage: bg(shell.querySelector('.mazut-stage')),
          before: getComputedStyle(shell, '::before').display,
          after: getComputedStyle(shell, '::after').display
        };
      });
      const expectedStone = 'rgb(218, 214, 206)';
      for (const [element, background] of Object.entries(stone)) {
        if (element === 'before' || element === 'after') {
          assert.equal(background, 'none', `${name}: old shell ${element} layer leaks through`);
          continue;
        }
        assert.equal(background.color, expectedStone, `${name}: ${element} has the wrong background color`);
        assert.equal(background.image, 'none', `${name}: old background image on ${element}`);
      }
      const guardExpected = platform === 'telegram' && Boolean(androidTier);
      const waitForTelegramSwipes = (enabled) => page.waitForFunction(
        expected => window.fixtureTelegramSwipesEnabled === expected, enabled
      );
      await waitForTelegramSwipes(!guardExpected);
      await page.locator('#heroQrButton').click();
      await page.waitForFunction(() => document.querySelector('#qrModal').classList.contains('open') && document.querySelector('#qrToken').textContent === 'QA4242');
      await waitForTelegramSwipes(true);
      await page.locator('#qrModal [data-close="qrModal"]').click();
      await waitForTelegramSwipes(!guardExpected);
      await page.screenshot({ path: path.join(output, `${name}-home.png`), fullPage: false });
      if (androidTier === 'high') {
        // Chrome's real WEBGL_lose_context extension is not guaranteed in CI;
        // dispatch the standard event to test recovery logic and navigation.
        await page.locator('.mazut-fluid canvas').evaluate(canvas => {
          canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
        });
        await page.waitForFunction(() => {
          const canvas = document.querySelector('.mazut-fluid canvas');
          return canvas?.dataset.mazutRenderer === 'software' && canvas.width > 0;
        });
        const recovered = await page.evaluate(() => {
          const canvas = document.querySelector('.mazut-fluid canvas');
          const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          for (let i = 3; i < rgba.length; i += 64 * 4) if (rgba[i] > 30) return true;
          return false;
        });
        assert.equal(recovered, true, `${name}: WebGL context loss left the liquid invisible`);
        await page.screenshot({ path: path.join(output, `${name}-context-loss-fallback.png`), fullPage: false });
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, `${name}: horizontal overflow`);
      const waitFor = (selector) => page.locator(selector).waitFor({ state: 'visible' });
      const open = (id) => waitFor(`#${id}[open]`);
      const close = (id) => page.locator(`#${id}[open] button[type=submit]`).click();
      const screen = (id) => waitFor(`[data-screen="${id}"].active`);
      const textIs = (selector, value) => page.waitForFunction(({selector, value}) => document.querySelector(selector)?.textContent.includes(value), {selector, value});
      const authCalls = () => calls.filter(c => c.path === '/api/auth' || c.path === '/api/bootstrap').length;
      const initialAuthCalls = authCalls();

      if (androidTier === 'low') {
        // Observe the actual software canvas move without any pointer input.
        const baseline = await page.locator('.mazut-fluid canvas').evaluate(canvas => {
          const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
          const alpha = [];
          for (let i = 3; i < data.length; i += 256) alpha.push(data[i]);
          return alpha;
        });
        await page.waitForFunction(alpha => {
          const canvas = document.querySelector('.mazut-fluid canvas');
          const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
          return alpha.filter((value, i) => Math.abs(value - data[3 + i * 256]) > 35).length > 12;
        }, baseline, { polling: 250, timeout: 5000 });
      }

      if (androidTier === 'high') {
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        const start = await page.locator('.mazut-gesture').evaluate(gesture => {
          const rect = gesture.getBoundingClientRect();
          const start = { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + 8) };
          const probe = window.fixtureMazutTouch = { moved: false, cancelled: false };
          const stage = gesture.closest('.mazut-stage');
          stage.addEventListener('pointerdown', event => {
            probe.startedOnGesture = event.target === gesture;
          }, { once: true });
          stage.addEventListener('pointermove', event => {
            if (event.pointerType === 'touch' && stage.hasPointerCapture(event.pointerId)) probe.moved = true;
          });
          stage.addEventListener('pointercancel', () => { probe.cancelled = true; }, { once: true });
          return start;
        });
        await page.waitForFunction(({ x, y }) => document.elementFromPoint(x, y)?.classList.contains('mazut-gesture'),
          start, { timeout: 3000 });
        const cdp = await context.newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
        for (const offset of [24, 62, 110]) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...start, y: start.y + offset }] });
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach();
        await page.waitForFunction(() => window.fixtureMazutTouch.moved, null, { timeout: 3000 });
        assert.deepEqual(await page.evaluate(() => window.fixtureMazutTouch),
          { startedOnGesture: true, moved: true, cancelled: false }, `${name}: vertical touch must reach Mazut from its top`);
      }

      await page.locator('.mazut-lab').click();
      await screen('spaceverse-lab');
      await waitForTelegramSwipes(true);
      assert.equal(await page.locator('.lab-projector:visible').count(), 5);
      await page.locator('#labGuide').click();
      await textIs('#labWelcome .lab-guide-list', 'Новогодний переполох');
      await page.locator('#labWelcomeContinue').click();
      await page.locator('#labPlayground').click();
      await page.locator('#labWheel').click();
      await waitFor('#wheelDisk');
      await textIs('#wheelHistory', '20 бонусов');
      await page.locator('#openWheelRulesButton').click();
      await waitFor('#wheelRulesModal.open');
      if (platform === 'telegram') await page.evaluate(() => window.fixtureTelegramBack());
      else await page.keyboard.press('Escape');
      await page.locator('#wheelRulesModal.open').waitFor({ state: 'hidden' });
      if (width === 390) {
        await page.locator('#wheelSpinButton').click();
        await textIs('#wheelResultTitle', '20 бонусов');
        assert.equal(await page.locator('#wheelSpinButton').isDisabled(), true);
        const spins = calls.filter(c => c.path === '/api/wheel/spin');
        assert.equal(spins.length, 1);
        assert.match(JSON.parse(spins[0].body).requestKey, /^[a-z0-9-]+$/i);
      }
      await page.locator('#wheelBackButton').click();
      await open('labPlaygroundDialog');
      assert.equal(await page.locator('#labWinterFight').isVisible(), true);
      if (width === 390) {
        await page.locator('#labWinterFight').click();
        const winter = page.frameLocator('#labGameDialog iframe');
        const winners = winter.locator('#boss-winners');
        await winners.getByText('Победитель QA', { exact: true }).waitFor();
        await winners.getByRole('button', { name: 'Показать ещё' }).click();
        await winners.getByText('Скрытый гость', { exact: true }).waitFor();
        assert(await winter.locator('#poster').evaluate(el => el.scrollTop > 0));
        assert(calls.some(c => c.path === '/api/winter/winners' && c.auth === 'Bearer fixture-session'));
        await winter.locator('#poster:visible [data-exit]').click();
        await page.locator('#labGameDialog iframe').waitFor({ state: 'detached' });
        await page.locator('#labChessLink').click();
        await textIs('#labGameStatus', 'Шахматы временно недоступны');
        await close('labGameDialog');
        chessAvailable = true;
        await page.locator('#labChessLink').click();
        await waitFor('#labGameDialog iframe');
        await page.frameLocator('#labGameDialog iframe').getByText('Chess fixture').waitFor({ state: 'attached' });
        await close('labGameDialog');
        await page.locator('#labRun').click();
        const run = page.frameLocator('#labGameDialog iframe');
        await run.locator('#play').waitFor();
        await run.locator('#exitApp').click();
        await page.locator('#labGameDialog[open]').waitFor({ state: 'hidden' });
        await open('labPlaygroundDialog');
        await page.locator('#labRun').click();
        await run.locator('#play').click();
        await run.locator('#hud').waitFor();
        const lane = await run.locator('#game').evaluate(() => window.__run.g.lane);
        await run.locator('#game').press('ArrowLeft');
        assert.equal(await run.locator('#game').evaluate(() => window.__run.g.lane), lane - 1);
        await run.locator('#game').press('ArrowUp');
        if (platform === 'telegram') {
          assert(calls.some(c => c.path === '/api/run/start' && c.auth === 'Bearer fixture-session'));
        }
        await close('labGameDialog');
        await page.locator('#labGameDialog iframe').waitFor({ state: 'detached' });
      }
      await close('labPlaygroundDialog');

      await page.locator('#labPantheon').click();
      if (width === 390) leagueMode = 'error';
      await page.locator('#labLeague').click();
      if (width === 390) {
        await waitFor('#leaderboardList[aria-busy=true]');
        await textIs('#leaderboardList', 'Не удалось загрузить рейтинг');
        leagueMode = 'empty';
        await page.locator('#retryLeaderboard').click();
        await textIs('#leaderboardList', 'Пока нет покупок');
        await page.locator('#leagueBackButton').click();
        await screen('spaceverse-lab');
        await page.locator('#labPantheon').click();
        leagueMode = 'full';
        await page.locator('#labLeague').click();
      }
      await textIs('#leaderboardList', 'Лидер QA');
      await page.locator('#openLeagueSeasons').click();
      await textIs('#leagueSeasonsList', 'октябрь 2026 г.');
      await page.locator('#leagueSeasonsBackButton').click();
      await screen('league');
      await page.locator('#leagueBackButton').click();
      await screen('spaceverse-lab');

      await page.locator('#labPantheon').click();
      await page.locator('#labAchievements').click();
      await waitFor('#achievementCatalog .earned[data-achievement-code=first]');
      await textIs('#achievementCatalog .locked[data-achievement-code=next]', '25%');
      await page.locator('[data-achievement-code=first] summary').click();
      await textIs('[data-achievement-code=first] details[open] p', 'Условие первой покупки');
      await page.locator('#achievementsModal [data-achievement-tab=rare]').click();
      await textIs('#achievementCatalog', 'пока нет доступных достижений');
      await page.keyboard.press('Escape');
      await page.locator('#achievementsModal.open').waitFor({ state: 'hidden' });

      await page.locator('#labShop').click();
      const frameStore = page.locator('#labShopDialog');
      const buy = frameStore.getByRole('button', { name: /Купить.*100 Б/ });
      await buy.waitFor();
      if (width === 390) {
        await frameStore.getByRole('button', { name: 'Мои рамки' }).click();
        await frameStore.getByRole('button', { name: 'Применить' }).click();
        await frameStore.getByRole('button', { name: 'На аватаре' }).waitFor();
        assert.equal(profile.profileFrame, 'visit-frost');
        await frameStore.getByRole('button', { name: 'За бонусы' }).click();
        page.once('dialog', dialog => dialog.accept());
        await buy.click();
        await frameStore.getByRole('button', { name: 'На аватаре' }).waitFor();
        assert.equal(profile.profileFrame, 'lights');
      }
      await page.goBack();
      await page.locator('#labShopDialog[open]').waitFor({ state: 'hidden' });
      await screen('spaceverse-lab');

      await page.locator('#labBusiness').click();
      await waitFor('#spaceverseBusinessDetails');
      await page.locator('#spaceverseBusinessBack').click();
      await screen('spaceverse-lab');
      await page.locator('#labPartner').click();
      await waitFor('#spaceversePartnerDetails');
      if (width === 390) {
        await page.locator('#spaceverseLeadSubmit').click();
        await textIs('#spaceverseLeadError:not([hidden])', 'Проверьте номер');
        assert.equal(calls.filter(c => c.path === '/api/shop/inquiries').length, 0);
        await page.locator('#spaceverseLeadPhone').fill('+7 999 123-45-67');
        await page.locator('#spaceverseLeadSubmit').click();
        await textIs('#spaceverseLeadError', 'Сервер не подтвердил');
        await page.locator('#spaceverseLeadSuccess').waitFor({ state: 'hidden' });
        inquirySaved = true;
        await page.locator('#spaceverseLeadSubmit').click();
        await waitFor('#spaceverseLeadSuccess:not(.hidden)');
      }
      await page.locator('#spaceverseBusinessBack').click();
      await screen('spaceverse-lab');
      await page.screenshot({ path: path.join(output, `${name}-lab.png`) });
      await page.locator('#labBack').click();
      await screen('client');
      await waitForTelegramSwipes(!guardExpected);
      await page.waitForFunction(() => !history.state?.pivnikLab);
      await page.locator('.mazut-lab').click();
      await screen('spaceverse-lab');
      if (platform === 'telegram') await page.evaluate(() => window.fixtureTelegramBack());
      else await page.goBack();
      await screen('client');
      assert.equal(authCalls(), initialAuthCalls, 'Lab navigation must keep the session');
      assert.equal(context.pages().length, 1, 'Lab navigation must stay in the current page');
      assert.equal(await page.locator('video[data-src*="lab"]').count(), 0);
      assert.deepEqual(errors, [], `${name}: browser exceptions`);
      assert(calls.some(c => c.path === '/api/me/qr' && c.method === 'POST'), 'Real QR action must be retained');
      assert(!calls.some(c => /staff\/transactions|shop\/purchase/.test(c.path)), 'Navigation must not move money');
      results.push({ name, passed: true, checks: 'QR, five projectors, nested Back, wheel, League archive, achievements, Business/Partner, Shop, repeat entry; extended games and errors at 390 px' });
      if (platform === 'vk') {
        // A regular signed VK entry must select the seasonal home without a preview flag.
        const start = calls.length;
        if (width === 320) await page.setViewportSize({ width, height: 568 });
        await page.clock.setFixedTime(new Date('2026-12-29T12:00:00+03:00'));
        await page.goto(launch);
        await page.evaluate(() => window.__PIVNIK_HOME_READY__);
        assert.equal(await page.evaluate(() => window.__PIVNIK_PLATFORM__), 'vk');
        assert.equal(await page.locator('#appShell.pivnik-winter .winter-home').count(), 1);
        assert.equal(await page.locator('.mazut-home').count(), 0);
        await waitFor('#appShell:not(.hidden) .winter-home');
        await textIs('.winter-wallet #clientBalance', String(profile.balance));
        await textIs('.winter-visit-entry', '2 из 3');
        const bootAuth = authCalls();
        await page.screenshot({ path: path.join(output, `${name}-winter.png`) });
        await page.locator('.winter-dock #heroQrButton').click();
        await textIs('#qrModal.open #qrToken', 'QA4242');
        await page.locator('#qrModal [data-close="qrModal"]').click();
        await page.locator('.winter-visit-entry').click();
        await textIs('.winter-visit-board', 'Гость QA');
        await page.goBack();
        await page.locator('.winter-visit-dialog').waitFor({ state: 'hidden' });
        await page.locator('.winter-lab-entry').click();
        await screen('spaceverse-lab');
        assert.equal(await page.locator('.winter-tree-art button:visible').count(), 5);
        await page.goBack();
        await screen('client');
        await page.locator('.winter-game-entry').click();
        const poster = page.frameLocator('#labGameDialog iframe').locator('#poster:visible');
        await poster.locator('[data-exit]').click();
        await page.locator('#labGameDialog iframe').waitFor({ state: 'detached' });
        await screen('client');
        const requests = calls.slice(start);
        for (const path of ['/api/me/visits', '/api/visits/leaderboard', '/api/me/qr']) {
          assert(requests.some(c => c.path === path && c.auth === 'Bearer fixture-session'), path);
        }
        assert(!requests.some(c => ['/api/winter/start', '/api/winter/claim', '/api/staff/visits'].includes(c.path)));
        assert.equal(authCalls(), bootAuth, 'winter navigation must keep the VK session');
        assert.deepEqual(errors, [], `${name}: winter browser exceptions`);
        results.push({ name: `${name}-winter`, passed: true, checks: 'VK seasonal entry, QR, visits, Lab, game and Back' });
      }
      if (platform === 'telegram' && width === 320) {
        await page.setViewportSize({ width, height: 568 });
        await page.goto(`${origin}/?winter=1`);
        await page.getByRole('button', { name: /Путь Пивника.*2 из 3/ }).click();
        await page.getByText('Ещё 1 визит', { exact: true }).waitFor();
        const visitBoard = page.locator('.winter-visit-board');
        await visitBoard.getByText('Участников: 2', { exact: true }).waitFor();
        const rankedGuest = visitBoard.getByRole('listitem').filter({ hasText: 'Гость QA' });
        assert.match(await rankedGuest.innerText(), /Рубеж · 10 визитов[\s\S]*12 визитов/);
        await page.locator('.winter-frame-details summary').first().click();
        await waitFor('.winter-frame-preview .reward-frame-hat svg');
        await page.locator('.winter-frame-details summary').last().click();
        await waitFor('.winter-frame-preview .avatar-frame-visit-aurora .creator-dragon-orbit');
        assert.equal(await page.locator('.winter-earth').evaluate(canvas => canvas.width), 72);
        assert.equal(await page.locator('.winter-visit-dialog').getByRole('button', { name: 'Применить', exact: true }).count(), 0);
        await page.evaluate(() => window.fixtureTelegramBack());
        await page.locator('.winter-visit-dialog').waitFor({ state: 'hidden' });
        visitCount = 25;
        profile.availableFrames.push({ code: 'visit-aurora', title: 'VIP' });
        await page.getByRole('button', { name: /Путь Пивника/ }).click();
        const vipReward = page.locator('.winter-visit-dialog li').filter({ hasText: 'Соратник Пивника' });
        await vipReward.getByRole('button', { name: 'Применить', exact: true }).click();
        await vipReward.getByRole('button', { name: 'На аватаре' }).waitFor();
        assert.equal(profile.profileFrame, 'visit-aurora');
        await page.evaluate(() => window.fixtureTelegramBack());
        await page.locator('.winter-visit-dialog').waitFor({ state: 'hidden' });
        const gift = page.locator('.winter-game-entry');
        const card = await gift.boundingBox();
        const scene = await page.locator('.winter-scene').boundingBox();
        assert(Math.abs(card.width - card.height) < 1 && card.x + card.width < scene.x + scene.width / 2);
        assert(card.y >= scene.y && card.y - scene.y < 20);
        assert(await gift.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
        const cta = gift.locator('.winter-game-cta');
        assert.match(await cta.innerText(), /ЖМИ\s*→/);
        assert((await cta.boundingBox()).y > card.y + card.height * .65);
        await cta.click();
        const winterFrame = page.frameLocator('#labGameDialog iframe');
        await winterFrame.locator('html.tg-fullscreen #poster:visible').waitFor();
        await page.setViewportSize({ width: 844, height: 390 });
        await winterFrame.locator('#start').click();
        await winterFrame.locator('#field:visible').waitFor();
        const canvas = await winterFrame.locator('#picture canvas').boundingBox();
        assert(Math.abs(canvas.x) < 1 && Math.abs(canvas.width - 844) < 1);
        assert(Math.abs(canvas.width / canvas.height - 16 / 9) < .01);
        await page.evaluate(() => window.fixtureTelegramBack());
        await page.locator('#labGameDialog iframe').waitFor({ state: 'detached' });
        assert.equal(await page.evaluate(() => window.Telegram.WebApp.isFullscreen), false);
        await page.setViewportSize({ width: 320, height: 568 });
        await screen('client');
        await page.locator('.winter-lab-entry').click();
        await screen('spaceverse-lab');
        await page.evaluate(() => window.fixtureTelegramBack());
        await screen('client');
        assert.deepEqual(errors, [], 'winter Telegram: browser exceptions');
        results.push({ name: 'telegram-winter-320', passed: true, checks: 'visits, winter game tile, Lab and Telegram Back' });
      }
      await context.close();
      activePage = null;
      console.log(`PASS ${name}`);
    }
  }
} catch (error) {
  if (activePage) {
    console.error(diagnostics);
    await activePage.screenshot({ path: path.join(output, 'failure.png') });
    console.error(await activePage.evaluate(() => ({ active: document.querySelector('.screen.active')?.dataset.screen, dialogs: [...document.querySelectorAll('dialog[open]')].map(e => e.id), buttons: ['heroQrButton', 'openSpaceverseLab'].map(id => { const e = document.getElementById(id); return { id, display: getComputedStyle(e).display, rect: e.getBoundingClientRect().toJSON() }; }) })));
  }
  throw error;
} finally {
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
