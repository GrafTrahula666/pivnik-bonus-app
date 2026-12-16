// Full materialized client with fixture APIs; never sends production writes.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import QRCode from 'qrcode';
process.env.NODE_ENV = 'test';
process.env.PIVNIK_TEST_IMPORT = '1';
process.env.DATABASE_URL = 'postgres://fixture:fixture@127.0.0.1:1/fixture';
const { documentSecurityHeaders, renderAppIndex } = await import('../universal-server.js');

const root = process.cwd();
const output = path.join(root, 'artifacts/pivnik-lab-browser-smoke');
await fs.mkdir(output, { recursive: true });
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
const tgIndex = await renderAppIndex('telegram');
const qrImage = await QRCode.toDataURL('PVK-QA4242', { width: 256 });
const server = createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    const isVk = u.searchParams.get('bundle') === 'vk' || req.headers.referer?.includes('bundle=vk');
    const base = isVk ? path.join(root, 'vk-hosting-build') : root;
    let name = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
    if (name === 'run/') name += 'index.html';
    const file = path.resolve(base, isVk ? name : name.replace(/^run\//, 'minigames/pivnik-run/'));
    assert(file.startsWith(base + '/'));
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
    for (const width of [320, 360, 390, 414, 430, 1280]) {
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
          ready() {}, expand() {}, setHeaderColor(color) { window.fixtureHeaderColor = color; }, setBackgroundColor(color) { window.fixtureBackgroundColor = color; }, setBottomBarColor(color) { window.fixtureBottomBarColor = color; },
          isVersionAtLeast() { return true; },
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
          if (url.pathname === '/api/me/qr') body = { shortCode: 'QA4242', image: qrImage };
          if (url.pathname === '/api/wallet/config' && width === 320) body = { appleAvailable: true, googleAvailable: true };
          let status = 200;
          if (url.pathname === '/api/achievements') body = { achievements: [earned, locked], profileAchievements: [earned] };
          if (url.pathname === '/api/leaderboard/monthly') {
            status = leagueMode === 'error' ? 503 : 200;
            body = { month: 'ноябрь 2026 г.', leaders: leagueMode === 'full' ? [leader] : [] };
            if (width === 390 && leagueMode === 'error') await new Promise(resolve => setTimeout(resolve, 300));
          }
          if (url.pathname === '/api/leaderboard/seasons') body = { seasons: [{ month: 'октябрь 2026 г.', leaders: [leader] }] };
          if (url.pathname === '/api/run/leaderboard') body = { leaders: [], me: null, total: 0 };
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
      await page.goto(`${origin}/?bundle=${platform === 'vk' ? 'vk' : 'tg'}&winter=0&vk_app_id=54694987&vk_user_id=4242&vk_ts=123456&vk_platform=mobile_iphone&sign=fixture`, { waitUntil: 'domcontentloaded' });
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
      const dark = 'rgb(8, 11, 16)';
      const expectBackdrop = async (selector, pseudo = null) => {
        const backdrop = await page.locator(selector).evaluate((element, part) => getComputedStyle(element, part).backgroundColor, pseudo);
        assert.equal(backdrop, dark, `${name}: ${selector} must have an opaque backdrop`);
      };
      const expectTelegramChrome = async (expected) => {
        if (platform === 'telegram') {
          assert.deepEqual(await page.evaluate(() => [window.fixtureHeaderColor, window.fixtureBackgroundColor, window.fixtureBottomBarColor]), expected);
        }
      };
      const expectLabShell = async () => {
        const shell = await page.evaluate(() => {
          const shell = document.querySelector('#appShell');
          return {
            surfaces: [document.documentElement, document.body, shell, shell.querySelector('main')]
              .map(element => [getComputedStyle(element).backgroundColor, getComputedStyle(element).backgroundImage]),
            layers: ['::before', '::after'].map(part => getComputedStyle(shell, part).display)
          };
        });
        assert.deepEqual(shell.surfaces, Array(4).fill([dark, 'none']), `${name}: Lab surfaces`);
        assert.deepEqual(shell.layers, ['none', 'none'], `${name}: legacy cloud layers`);
        await expectTelegramChrome(Array(3).fill('#080b10'));
      };
      const screenshot = async (section) => page.screenshot({ path: path.join(output, `${name}-${section}.png`) });

      const guardExpected = platform === 'telegram' && Boolean(androidTier);
      const waitForTelegramSwipes = (enabled) => page.waitForFunction(
        expected => window.fixtureTelegramSwipesEnabled === expected, enabled
      );
      await waitForTelegramSwipes(!guardExpected);
      await page.locator('#heroQrButton').click();
      await page.waitForFunction(() => document.querySelector('#qrModal').classList.contains('open') && document.querySelector('#qrToken').textContent === 'QA4242');
      await waitForTelegramSwipes(true);
      await page.locator('#qrImage').evaluate(image => image.decode());
      const sheet = page.locator('#qrModal .qr-sheet');
      await sheet.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
      const sheetBounds = await sheet.boundingBox();
      const qrBounds = await page.locator('#qrImage').boundingBox();
      assert(Math.abs(qrBounds.width - qrBounds.height) < 1, `${name}: QR image must stay square`);
      assert(sheetBounds.y >= -1 && sheetBounds.y + sheetBounds.height <= 845, `${name}: QR sheet must fit the viewport: ${JSON.stringify(sheetBounds)}`);
      const art = await sheet.evaluate(async (element) => {
        const url = getComputedStyle(element).backgroundImage.match(/url\("([^"]+)"\)/)?.[1];
        const image = new Image();
        image.src = url || '';
        await image.decode();
        return new URL(image.src).pathname;
      });
      assert.equal(art, '/assets/home-mazut/qr-sheet-mazut.webp');
      assert(Math.abs(qrBounds.width - sheetBounds.width * 834 / 1092) < 1, `${name}: QR slot width`);
      assert(Math.abs(qrBounds.x - sheetBounds.x - sheetBounds.width * 129 / 1092) < 1, `${name}: QR slot x`);
      assert(Math.abs(qrBounds.y - sheetBounds.y - sheetBounds.width * 255 / 1092) < 1, `${name}: QR slot y`);
      await expectBackdrop('#qrModal');
      await expectTelegramChrome(Array(3).fill('#080b10'));
      if (width !== 320) {
        assert.equal(await sheet.evaluate(el => el.scrollHeight <= el.clientHeight + 1), true, `${name}: default QR controls must fit without scrolling`);
      }
      await screenshot('qr');
      if (width === 320) {
        await page.locator('#addAppleWallet').waitFor({ state: 'visible' });
        await page.locator('#addGoogleWallet').waitFor({ state: 'visible' });
        await page.setViewportSize({ width, height: 480 });
        await page.locator('#addGoogleWallet').scrollIntoViewIfNeeded();
        assert.equal(await sheet.evaluate(el => el.scrollTop > 0), true, `${name}: Wallet controls must scroll on short screens`);
        await page.setViewportSize({ width, height: 844 });
      }
      // Exercise the already-open QR sheet after a short WebView resize.
      // Keep the 320px Wallet scroll regression above; use normal fixture
      // profiles here to verify the primary actions without issuing writes.
      if (width === 360 || width === 414) {
        const shortHeight = 480;
        await page.setViewportSize({ width, height: shortHeight });
        try {
          await page.waitForFunction(height => window.innerHeight === height, shortHeight);
          const shortBounds = await sheet.boundingBox();
          assert(shortBounds && shortBounds.y >= -1 &&
            shortBounds.y + shortBounds.height <= shortHeight + 1,
          `${name}: short QR sheet must fit the viewport: ${JSON.stringify(shortBounds)}`);
          const shortQr = await page.locator('#qrImage').boundingBox();
          assert(shortQr && shortQr.width > 0 && Math.abs(shortQr.width - shortQr.height) < 1,
            `${name}: QR must remain square after resize`);
          assert.equal(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true,
            `${name}: short QR sheet must not scroll horizontally`);
          await screenshot('qr-short-top');
          for (const selector of ['#copyQrCode', '#saveQrCard', '#qrModal [data-close="qrModal"]']) {
            const action = page.locator(selector);
            await action.scrollIntoViewIfNeeded();
            await action.click({ trial: true });
            const bounds = await action.boundingBox();
            assert(bounds && bounds.x >= -1 && bounds.y >= -1 &&
              bounds.x + bounds.width <= width + 1 &&
              bounds.y + bounds.height <= shortHeight + 1,
            `${name}: short QR action outside viewport: ${selector}`);
          }
          assert.equal(await page.locator('#qrToken').textContent(), 'QA4242');
          await waitForTelegramSwipes(true);
          await screenshot('qr-short-close');
          console.log(`PASS ${name} QR resize ${width}x${shortHeight}`);
        } finally {
          await page.setViewportSize({ width, height: 844 });
        }
      }
      if (width === 390) {
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { async writeText(value) { window.fixtureCopiedQr = value; } }
          });
          Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
        });
        await page.locator('#copyQrCode').click();
        assert.equal(await page.evaluate(() => window.fixtureCopiedQr), 'QA4242');
        const download = page.waitForEvent('download');
        await page.locator('#saveQrCard').click();
        assert.equal((await download).suggestedFilename(), 'pivnik-card.png');
      }
      await page.locator('#qrModal [data-close="qrModal"]').click();
      await waitForTelegramSwipes(!guardExpected);
      // Simulate orientation changes in the browser fixture (not native SDK
      // orientation events). Exercise a real close in landscape, then reopen
      // in portrait without losing the authenticated client or QR payload.
      if (width === 414) {
        const portraitHeight = 844;
        const qrModal = page.locator('#qrModal');
        const closeQr = qrModal.locator('[data-close="qrModal"]');
        const waitQrOpen = () => page.waitForFunction(() =>
          document.querySelector('#qrModal').classList.contains('open') &&
          document.querySelector('#qrToken').textContent === 'QA4242');
        const countAuth = () => calls.filter(c => c.path === '/api/auth' || c.path === '/api/bootstrap').length;
        const authBefore = countAuth();
        await page.locator('#heroQrButton').click();
        await waitQrOpen();
        await waitForTelegramSwipes(true);
        await page.setViewportSize({ width: portraitHeight, height: width });
        try {
          await page.waitForFunction(({ w, h }) =>
            innerWidth === w && innerHeight === h && matchMedia('(orientation: landscape)').matches,
          { w: portraitHeight, h: width });
          await waitQrOpen();
          const rotatedQr = await page.locator('#qrImage').boundingBox();
          assert(rotatedQr && rotatedQr.width > 0 && Math.abs(rotatedQr.width - rotatedQr.height) < 1,
            `${name}: landscape QR must stay square`);
          assert.equal(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true,
            `${name}: landscape QR must not scroll horizontally`);
          await expectBackdrop('#qrModal');
          await waitForTelegramSwipes(true);
          await closeQr.scrollIntoViewIfNeeded();
          await screenshot('qr-landscape');
          await closeQr.click();
          await page.waitForFunction(() => !document.querySelector('#qrModal').classList.contains('open'));
          await waitForTelegramSwipes(!guardExpected);
        } finally {
          await page.setViewportSize({ width, height: portraitHeight });
        }
        await page.waitForFunction(({ w, h }) =>
          innerWidth === w && innerHeight === h && matchMedia('(orientation: portrait)').matches,
        { w: width, h: portraitHeight });
        await page.locator('#heroQrButton').click();
        await waitQrOpen();
        await waitForTelegramSwipes(true);
        await screenshot('qr-portrait-restored');
        await closeQr.click();
        await page.waitForFunction(() => !document.querySelector('#qrModal').classList.contains('open'));
        await waitForTelegramSwipes(!guardExpected);
        assert.equal(countAuth(), authBefore, `${name}: QR rotation must not restart auth`);
        console.log(`PASS ${name} QR rotation ${width}x${portraitHeight} -> ${portraitHeight}x${width} -> portrait`);
      }
      // Override the actual CSS env() values, not the application's padding.
      // This is a Chromium fixture for vertical system insets, not native SDK
      // safe-area events or a physical notch/keyboard acceptance test.
      if (width === 414) {
        const height = 480;
        const insets = { top: 47, bottom: 34, left: 0, right: 0 };
        const cdp = await context.newCDPSession(page);
        const readInsets = () => page.evaluate(() => {
          const probe = document.createElement('div');
          probe.style.position = 'absolute';
          probe.style.paddingTop = 'env(safe-area-inset-top)';
          probe.style.paddingBottom = 'env(safe-area-inset-bottom)';
          document.body.append(probe);
          try {
            const css = getComputedStyle(probe);
            return [parseFloat(css.paddingTop), parseFloat(css.paddingBottom)];
          } finally {
            probe.remove();
          }
        });
        try {
          assert.deepEqual(await readInsets(), [0, 0], `${name}: baseline safe-area`);
          await page.locator('#heroQrButton').click();
          await page.waitForFunction(() => document.querySelector('#qrModal').classList.contains('open') &&
            document.querySelector('#qrToken').textContent === 'QA4242');
          await page.setViewportSize({ width, height });
          await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
          assert.deepEqual(await readInsets(), [insets.top, insets.bottom],
            `${name}: actual CSS safe-area values must be nonzero`);
          await sheet.evaluate(el => { el.scrollTop = 0; });
          const bounds = await sheet.boundingBox();
          assert(bounds && bounds.y >= insets.top - 1 &&
            bounds.y + bounds.height <= height - insets.bottom + 1,
          `${name}: QR sheet outside safe area: ${JSON.stringify(bounds)}`);
          const image = await page.locator('#qrImage').boundingBox();
          assert(image && image.width > 0 && Math.abs(image.width - image.height) < 1,
            `${name}: safe-area QR must stay square`);
          assert.equal(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true,
            `${name}: safe-area QR must not scroll horizontally`);
          await expectBackdrop('#qrModal');
          await waitForTelegramSwipes(true);
          await screenshot('qr-safe-area-top');
          for (const selector of ['#copyQrCode', '#saveQrCard', '#qrModal [data-close="qrModal"]']) {
            const action = page.locator(selector);
            await action.scrollIntoViewIfNeeded();
            await action.click({ trial: true });
            const rect = await action.boundingBox();
            assert(rect && rect.x >= -1 && rect.x + rect.width <= width + 1 &&
              rect.y >= insets.top - 1 && rect.y + rect.height <= height - insets.bottom + 1,
            `${name}: QR action outside safe area: ${selector} ${JSON.stringify(rect)}`);
          }
          assert.equal(await page.locator('#qrToken').textContent(), 'QA4242');
          await screenshot('qr-safe-area-close');
          await page.locator('#qrModal [data-close="qrModal"]').click();
          await page.waitForFunction(() => !document.querySelector('#qrModal').classList.contains('open'));
          await waitForTelegramSwipes(!guardExpected);
        } finally {
          try {
            await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: 0, left: 0, right: 0 } });
            assert.deepEqual(await readInsets(), [0, 0], `${name}: safe-area reset`);
          } finally {
            await cdp.detach();
            await page.setViewportSize({ width, height: 844 });
          }
        }
        console.log(`PASS ${name} QR vertical safe-area ${width}x${height} top=${insets.top} bottom=${insets.bottom}`);
      }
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
        const cdp = await context.newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
        for (const offset of [24, 62, 110]) {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...start, y: start.y + offset }] });
        }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach();
        assert.deepEqual(await page.evaluate(() => window.fixtureMazutTouch),
          { startedOnGesture: true, moved: true, cancelled: false }, `${name}: vertical touch must reach Mazut from its top`);
      }

      await page.locator('.mazut-lab').click();
      await screen('spaceverse-lab');
      await waitForTelegramSwipes(true);
      assert.equal(await page.locator('.lab-projector:visible').count(), 5);
      await page.locator('#labGuide').click();
      await expectBackdrop('dialog.lab-dialog[open]', '::backdrop');
      await page.locator('#labWelcomeContinue').click();
      await page.locator('#labPlayground').click();
      await expectBackdrop('#labPlaygroundDialog', '::backdrop');
      await page.locator('#labWheel').click();
      await waitFor('#wheelDisk');
      await expectLabShell();
      await screenshot('wheel');
      await textIs('#wheelHistory', '20 бонусов');
      const disk = page.locator('#wheelDisk');
      await disk.evaluate(image => image.decode());
      assert.equal(await disk.getAttribute('src'), '/assets/spaceverse/lab-wheel-disc.webp');
      assert.equal(await disk.evaluate(image => image.naturalWidth === image.naturalHeight), true);
      assert.equal(await page.locator('.wheel-lab-prize').innerText(), 'Бесплатное пиво 0,5 л');
      assert.equal(await page.locator('.wheel-page-head h2').evaluate(title => title.scrollWidth <= title.clientWidth), true);
      await page.locator('#openWheelRulesButton').click();
      await waitFor('#wheelRulesModal.open');
      await expectBackdrop('#wheelRulesModal');
      if (platform === 'telegram') await page.evaluate(() => window.fixtureTelegramBack());
      else await page.keyboard.press('Escape');
      await page.locator('#wheelRulesModal.open').waitFor({ state: 'hidden' });
      if (width === 390) {
        await page.locator('#wheelSpinButton').click();
        await textIs('#wheelResultTitle', '20 бонусов');
        const rotation = await disk.evaluate(image => Number(image.style.transform.match(/rotate\((\d+)deg\)/)?.[1]));
        assert([92, 268].includes((360 - rotation % 360) % 360), 'The pointer must stop on a 20-bonus sector');
        assert.equal(await page.locator('#wheelSpinButton').isDisabled(), true);
        const spins = calls.filter(c => c.path === '/api/wheel/spin');
        assert.equal(spins.length, 1);
        assert.match(JSON.parse(spins[0].body).requestKey, /^[a-z0-9-]+$/i);
      }
      await page.locator('#wheelBackButton').click();
      await open('labPlaygroundDialog');
      if (width === 390) {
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
      await expectLabShell();
      await screenshot('league');
      await textIs('#leaderboardList', 'Лидер QA');
      await page.locator('#openLeagueSeasons').click();
      await textIs('#leagueSeasonsList', 'октябрь 2026 г.');
      await expectLabShell();
      await screenshot('seasons');
      await page.locator('#leagueSeasonsBackButton').click();
      await screen('league');
      await page.locator('#leagueBackButton').click();
      await screen('spaceverse-lab');

      await page.locator('#labPantheon').click();
      await page.locator('#labAchievements').click();
      await waitFor('#achievementCatalog .earned[data-achievement-code=first]');
      await expectBackdrop('#achievementsModal');
      await screenshot('achievements');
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
      await expectBackdrop('#labShopDialog', '::backdrop');
      await screenshot('shop');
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
      await expectLabShell();
      await screenshot('business');
      await waitFor('#spaceverseBusinessDetails');
      await page.locator('#spaceverseBusinessBack').click();
      await screen('spaceverse-lab');
      await page.locator('#labPartner').click();
      await expectLabShell();
      await screenshot('partner');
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
      assert.equal(await page.locator('html.lab-session').count(), 0);
      assert.equal(await page.locator('#appShell').evaluate(el => getComputedStyle(el).backgroundColor), expectedStone);
      await expectTelegramChrome(['#fbf6ef', '#efe7dc', '#f8f3eb']);
      assert.equal(authCalls(), initialAuthCalls, 'Lab navigation must keep the session');
      assert.equal(context.pages().length, 1, 'Lab navigation must stay in the current page');
      assert.equal(await page.locator('video[data-src*="lab"]').count(), 0);
      assert.deepEqual(errors, [], `${name}: browser exceptions`);
      assert(calls.some(c => c.path === '/api/me/qr' && c.method === 'POST'), 'Real QR action must be retained');
      assert(!calls.some(c => /staff\/transactions|shop\/purchase/.test(c.path)), 'Navigation must not move money');
      results.push({ name, passed: true, checks: 'QR, five projectors, nested Back, wheel, League archive, achievements, Business/Partner, Shop, repeat entry; extended games and errors at 390 px' });
      if (platform === 'telegram' && width === 320) {
        await page.setViewportSize({ width, height: 568 });
        await page.goto(`${origin}/?winter=1`);
        await page.getByRole('button', { name: /Путь Пивника.*2 из 3/ }).click();
        await page.getByText('Ещё 1 визит', { exact: true }).waitFor();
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
        await page.locator('.winter-lab-entry').click();
        await screen('spaceverse-lab');
        await page.evaluate(() => window.fixtureTelegramBack());
        await screen('client');
        assert.deepEqual(errors, [], 'winter Telegram: browser exceptions');
        results.push({ name: 'telegram-winter-320', passed: true, checks: 'visits, Lab and Telegram Back' });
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
