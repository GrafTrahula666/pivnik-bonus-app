import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const root = process.cwd();
const outDir = path.join(root, 'artifacts', 'global-white-gold-browser-smoke');
const port = 4193;
const mime = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.webp', 'image/webp'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.svg', 'image/svg+xml']
]);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function rgb(value) {
  const match = String(value || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  return match ? match.slice(1, 4).map(Number) : null;
}

function isLight(value) {
  const c = rgb(value);
  return c ? (c[0] + c[1] + c[2]) / 3 >= 180 : false;
}

function isDarkText(value) {
  const c = rgb(value);
  return c ? (c[0] + c[1] + c[2]) / 3 <= 130 : false;
}

// The Lab wheel has an explicit dark palette. Do not infer the theme from
// the observed text color: that would allow a broken legacy theme to pass.
function assertWheelPalette(evidence, caseName) {
  const { screen, nodes, wheelDesign } = evidence;
  assert(typeof wheelDesign?.brand === 'boolean' && wheelDesign.brand === wheelDesign.stylesheet,
    `${caseName}: incomplete Lab wheel design markers`);
  if (!wheelDesign.brand) {
    assert(isDarkText(evidence.nodes['.wheel-page-head h2'].color), `${caseName}: wheel title has weak contrast`);
    assert(evidence.nodes['.wheel-rim'].backgroundImage !== 'none' || isLight(evidence.nodes['.wheel-rim'].backgroundColor),
      `${caseName}: wheel rim retained a dark legacy surface`);
    assert(evidence.nodes['.wheel-spin-button'].backgroundImage !== 'none' || isLight(evidence.nodes['.wheel-spin-button'].backgroundColor),
      `${caseName}: wheel button retained a dark legacy surface`);
    assert(isDarkText(evidence.nodes['.wheel-spin-button'].color), `${caseName}: wheel button text has weak contrast`);
    return;
  }
  const title = nodes['.wheel-page-head h2'];
  const rim = nodes['.wheel-rim'];
  const button = nodes['.wheel-spin-button'];
  // Computed opaque CSS colors only. Alpha/unsupported formats fail closed.
  const luminance = (value) => {
    if (!/^rgb\(\d+,\s*\d+,\s*\d+\)$/.test(value || '')) return null;
    const channels = rgb(value);
    if (channels.some(c => c < 0 || c > 255)) return null;
    const linear = channels.map(c => {
      const x = c / 255;
      return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4;
    });
    return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
  };
  const contrast = (a, b) => {
    const x = luminance(a), y = luminance(b);
    return x === null || y === null ? 0 : (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
  };
  const topStop = screen.backgroundImage.match(/^linear-gradient\((?:180deg,\s*)?(rgb\(\d+,\s*\d+,\s*\d+\))\s+12%,/);
  const origin = screen.backgroundOrigin.split(',')[0].trim();
  const insetTop = origin === 'padding-box' ? screen.borderTop : 0;
  const insetBottom = origin === 'padding-box' ? screen.borderBottom : 0;
  const top = screen.top + insetTop;
  const height = screen.height - insetTop - insetBottom;
  assert(topStop && ['padding-box', 'border-box'].includes(origin)
    && ['auto', 'auto auto'].includes(screen.backgroundSize.split(',')[0].trim())
    && screen.backgroundPosition.split(',')[0].trim() === '0% 0%'
    && height > 0 && title.rect.top >= top && title.rect.bottom <= top + .12 * height,
    `${caseName}: wheel title is outside its opaque dark backing`);
  assert(isDarkText(screen.backgroundColor) && isDarkText(topStop[1]) && isLight(title.color)
    && contrast(title.color, topStop[1]) >= 4.5, `${caseName}: Lab wheel title has weak contrast`);
  assert(rim.backgroundImage === 'none' && isDarkText(rim.backgroundColor),
    `${caseName}: Lab wheel rim lost its dark surface`);
  const stops = button.backgroundImage.match(/rgba?\([^)]*\)/g) || [];
  assert(button.backgroundImage.startsWith('linear-gradient(') && stops.length === 3
    && isLight(button.color) && stops.every(stop => contrast(button.color, stop) >= 4.5),
    `${caseName}: Lab wheel button has weak contrast`);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    const clean = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    if (clean.includes('..')) throw new Error('invalid path');
    const filePath = path.join(root, clean);
    const data = await fs.readFile(filePath);
    res.writeHead(200, {
      'content-type': mime.get(path.extname(filePath).toLowerCase()) || 'application/octet-stream',
      'cache-control': 'no-store'
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
  }
});

await fs.rm(outDir, { recursive: true, force: true });
await fs.mkdir(outDir, { recursive: true });
await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

const browser = await chromium.launch({ headless: true });
const results = {};

async function openPage({ platform, android = false, viewport = { width: 390, height: 844 } }) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const pageErrors = [];
  const failedLocal = [];
  page.on('pageerror', (error) => pageErrors.push(String(error?.message || error)));
  page.on('requestfailed', (request) => {
    if (new URL(request.url()).hostname === '127.0.0.1') {
      failedLocal.push({ url: request.url(), error: request.failure()?.errorText || 'failed' });
    }
  });

  await page.route('**/*', async (route) => {
    const requestUrl = new URL(route.request().url());
    if (requestUrl.hostname === '127.0.0.1') {
      if (requestUrl.pathname.endsWith('.js')) {
        await route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: '' });
        return;
      }
      await route.continue();
      return;
    }
    await route.fulfill({ status: 204, contentType: 'text/plain', body: '' });
  });

  const response = await page.goto(
    `http://127.0.0.1:${port}/index.html?global-smoke=${platform}${android ? '-android' : ''}&mazut=0`,
    { waitUntil: 'networkidle' }
  );
  assert(response?.status() === 200, `${platform}: index returned ${response?.status()}`);

  const boot = await page.evaluate(() => {
    const bootScreen = document.querySelector('#bootScreen');
    const scene = document.querySelector('.boot-scene');
    const image = document.querySelector('.boot-image');
    const text = document.querySelector('#bootText');
    const style = bootScreen ? getComputedStyle(bootScreen) : null;
    const sceneRect = scene?.getBoundingClientRect();
    const imageRect = image?.getBoundingClientRect();
    return {
      display: style?.display || null,
      visibility: style?.visibility || null,
      scene: sceneRect ? { width: sceneRect.width, height: sceneRect.height } : null,
      image: imageRect ? { width: imageRect.width, height: imageRect.height } : null,
      text: text?.textContent?.trim() || ''
    };
  });
  assert(boot.display !== 'none' && boot.visibility !== 'hidden', `${platform}: loader is hidden before boot completes`);
  assert(boot.scene?.width > 250 && boot.scene?.height > 400, `${platform}: loader scene collapsed: ${JSON.stringify(boot)}`);
  assert(boot.image?.width > 250 && boot.image?.height > 400, `${platform}: loader image collapsed: ${JSON.stringify(boot)}`);
  assert(boot.text.length > 0, `${platform}: loader status text missing`);

  await page.evaluate(({ platformName, androidWebView }) => {
    const html = document.documentElement;
    html.classList.remove('platform-vk', 'platform-telegram', 'android-webview', 'lite-mode', 'reduce-effects');
    html.classList.add(`platform-${platformName}`);
    if (androidWebView) html.classList.add('android-webview');

    document.querySelector('#bootScreen')?.classList.add('hidden');
    document.querySelector('#appShell')?.classList.remove('hidden', 'service-mode', 'wheel-mode');
  }, { platformName: platform, androidWebView: android });

  return { context, page, pageErrors, failedLocal, boot };
}

async function inspectScreen(caseName, config, screenName) {
  const { context, page, pageErrors, failedLocal, boot } = await openPage(config);
  try {
    await page.evaluate((target) => {
      document.querySelectorAll('.screen').forEach((screen) => {
        screen.classList.toggle('active', screen.dataset.screen === target);
      });
      const shell = document.querySelector('#appShell');
      shell?.classList.toggle('wheel-mode', target === 'wheel');

      if (target === 'league') {
        const list = document.querySelector('#leaderboardList');
        if (list) {
          list.className = 'leaderboard-list';
          list.innerHTML = '<div class="leaderboard-row"><span>4</span><span class="leader-avatar">К</span><div><b>Клиент</b><small>@client</small></div><strong>12 500 ₽</strong></div>';
        }
      }
    }, screenName);

    const selectors = screenName === 'wheel'
      ? ['.wheel-page-head h2', '.wheel-rim', '.wheel-spin-button', '.wheel-control-card p', '.wheel-rules-link']
      : ['.client-page-title h2', '.league-summary', '.league-summary > strong', '.leaderboard-row'];

    const evidence = await page.evaluate(({ target, selectorsToRead }) => {
      const readStyle = (selector) => {
        const node = document.querySelector(selector);
        if (!node) return null;
        const style = getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        return {
          display: style.display,
          visibility: style.visibility,
          pointerEvents: style.pointerEvents,
          backgroundColor: style.backgroundColor,
          backgroundImage: style.backgroundImage,
          color: style.color,
          borderColor: style.borderColor,
          rect: { width: rect.width, height: rect.height, top: rect.top, bottom: rect.bottom }
        };
      };
      const screen = document.querySelector(`.screen[data-screen="${target}"]`);
      const screenRect = screen?.getBoundingClientRect();
      return {
        wheelDesign: target === 'wheel' ? {
          brand: Boolean(screen?.querySelector('.wheel-lab-brand')),
          stylesheet: Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
            .some(link => new URL(link.href).pathname === '/assets/spaceverse/wheel.css')
        } : null,
        screen: screen ? {
          display: getComputedStyle(screen).display,
          visibility: getComputedStyle(screen).visibility,
          pointerEvents: getComputedStyle(screen).pointerEvents,
          width: screenRect.width,
          height: screenRect.height,
          top: screenRect.top,
          backgroundColor: getComputedStyle(screen).backgroundColor,
          backgroundImage: getComputedStyle(screen).backgroundImage,
          backgroundOrigin: getComputedStyle(screen).backgroundOrigin,
          backgroundSize: getComputedStyle(screen).backgroundSize,
          backgroundPosition: getComputedStyle(screen).backgroundPosition,
          borderTop: parseFloat(getComputedStyle(screen).borderTopWidth),
          borderBottom: parseFloat(getComputedStyle(screen).borderBottomWidth),
          scrollHeight: screen.scrollHeight,
          clientHeight: screen.clientHeight
        } : null,
        nodes: Object.fromEntries(selectorsToRead.map((selector) => [selector, readStyle(selector)]))
      };
    }, { target: screenName, selectorsToRead: selectors });

    assert(evidence.screen, `${caseName}/${screenName}: screen missing`);
    assert(evidence.screen.display !== 'none' && evidence.screen.visibility !== 'hidden', `${caseName}/${screenName}: screen hidden`);
    assert(evidence.screen.pointerEvents !== 'none', `${caseName}/${screenName}: pointer events disabled`);
    assert(evidence.screen.width >= config.viewport.width - 40, `${caseName}/${screenName}: screen unexpectedly narrow: ${evidence.screen.width}`);

    for (const [selector, node] of Object.entries(evidence.nodes)) {
      assert(node, `${caseName}/${screenName}: missing ${selector}`);
      assert(node.display !== 'none' && node.visibility !== 'hidden', `${caseName}/${screenName}: ${selector} hidden`);
      assert(node.pointerEvents !== 'none', `${caseName}/${screenName}: ${selector} blocks pointer events`);
    }

    if (screenName === 'wheel') {
      assertWheelPalette(evidence, caseName);
      await page.locator('#wheelBackButton').click({ trial: true });
      await page.locator('#wheelSpinButton').click({ trial: true });
    } else {
      assert(isLight(evidence.nodes['.league-summary'].backgroundColor), `${caseName}: league summary is not light`);
      assert(isDarkText(evidence.nodes['.league-summary > strong'].color), `${caseName}: league summary value has weak contrast`);
      assert(isLight(evidence.nodes['.leaderboard-row'].backgroundColor), `${caseName}: league row is not light`);
      await page.locator('.bottom-nav [data-target="client"]').click({ trial: true });
    }

    assert(pageErrors.length === 0, `${caseName}/${screenName}: page errors: ${pageErrors.join(' | ')}`);
    assert(failedLocal.length === 0, `${caseName}/${screenName}: failed local requests: ${JSON.stringify(failedLocal)}`);

    await page.screenshot({ path: path.join(outDir, `${caseName}-${screenName}.png`), fullPage: true });
    return { boot, evidence };
  } finally {
    await context.close();
  }
}

async function inspectModal(caseName, config, modalId, setup) {
  const { context, page, pageErrors, failedLocal } = await openPage(config);
  try {
    await page.evaluate(({ id, setupName }) => {
      document.querySelectorAll('.screen').forEach((screen) => {
        screen.classList.toggle('active', screen.dataset.screen === 'profile');
      });

      if (setupName === 'status') {
        const list = document.querySelector('#statusLevelsList');
        if (list) {
          list.innerHTML = '<div class="status-level current"><span class="status-rank">5</span><div class="status-level-copy"><div class="status-level-head"><b>Свой</b><span>текущий</span></div><small>5% бонусов</small><p>Тестовый уровень</p></div><strong class="status-level-mark">✓</strong></div>';
        }
      }

      const modal = document.querySelector(`#${id}`);
      modal?.classList.add('open');
      modal?.setAttribute('aria-hidden', 'false');
    }, { id: modalId, setupName: setup });

    const selectors = modalId === 'qrModal'
      ? ['#qrModal .modal-sheet', '#qrModal .token', '#qrModal .close']
      : modalId === 'statusesModal'
        ? ['#statusesModal .modal-sheet', '#statusesModal .status-level', '#statusesModal .status-rank', '#statusesModal .close']
        : ['#helpModal .modal-sheet', '#helpModal .help-section', '#helpModal .help-text p', '#helpModal .close'];

    const evidence = await page.evaluate(({ id, selectorsToRead }) => {
      const readStyle = (selector) => {
        const node = document.querySelector(selector);
        if (!node) return null;
        const style = getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        return {
          display: style.display,
          visibility: style.visibility,
          pointerEvents: style.pointerEvents,
          backgroundColor: style.backgroundColor,
          backgroundImage: style.backgroundImage,
          color: style.color,
          zIndex: style.zIndex,
          rect: { width: rect.width, height: rect.height, top: rect.top, bottom: rect.bottom }
        };
      };
      const modal = document.querySelector(`#${id}`);
      const style = modal ? getComputedStyle(modal) : null;
      return {
        modal: modal ? {
          display: style.display,
          visibility: style.visibility,
          pointerEvents: style.pointerEvents,
          zIndex: style.zIndex
        } : null,
        nodes: Object.fromEntries(selectorsToRead.map((selector) => [selector, readStyle(selector)]))
      };
    }, { id: modalId, selectorsToRead: selectors });

    assert(evidence.modal, `${caseName}/${modalId}: modal missing`);
    assert(evidence.modal.display !== 'none' && evidence.modal.visibility !== 'hidden', `${caseName}/${modalId}: modal hidden`);
    assert(evidence.modal.pointerEvents !== 'none', `${caseName}/${modalId}: modal blocks pointer events`);

    for (const [selector, node] of Object.entries(evidence.nodes)) {
      assert(node, `${caseName}/${modalId}: missing ${selector}`);
      assert(node.display !== 'none' && node.visibility !== 'hidden', `${caseName}/${modalId}: ${selector} hidden`);
      assert(node.pointerEvents !== 'none', `${caseName}/${modalId}: ${selector} blocks pointer events`);
    }

    const sheetSelector = `#${modalId} .modal-sheet`;
    assert(isLight(evidence.nodes[sheetSelector].backgroundColor), `${caseName}/${modalId}: modal sheet is not light`);

    if (modalId === 'qrModal') {
      assert(isDarkText(evidence.nodes['#qrModal .token'].color), `${caseName}: QR token has weak contrast`);
    }
    if (modalId === 'statusesModal') {
      assert(
        evidence.nodes['#statusesModal .status-level'].backgroundImage !== 'none'
          || isLight(evidence.nodes['#statusesModal .status-level'].backgroundColor),
        `${caseName}: status card retained dark legacy surface`
      );
      assert(
        evidence.nodes['#statusesModal .status-rank'].backgroundImage !== 'none'
          || isLight(evidence.nodes['#statusesModal .status-rank'].backgroundColor),
        `${caseName}: status rank retained dark legacy surface`
      );
    }
    if (modalId === 'helpModal') {
      assert(isLight(evidence.nodes['#helpModal .help-section'].backgroundColor), `${caseName}: help card retained dark legacy surface`);
      assert(isDarkText(evidence.nodes['#helpModal .help-text p'].color), `${caseName}: help copy has weak contrast`);
    }

    await page.locator(`#${modalId} .close`).click({ trial: true });
    assert(pageErrors.length === 0, `${caseName}/${modalId}: page errors: ${pageErrors.join(' | ')}`);
    assert(failedLocal.length === 0, `${caseName}/${modalId}: failed local requests: ${JSON.stringify(failedLocal)}`);

    await page.screenshot({ path: path.join(outDir, `${caseName}-${modalId}.png`), fullPage: true });
    return evidence;
  } finally {
    await context.close();
  }
}

async function inspectRewardFrames(caseName, config) {
  const { context, page, pageErrors, failedLocal } = await openPage(config);
  const loaded = new Set();
  page.on('response', (response) => {
    if (response.status() === 200 && response.url().includes('/assets/frames/')) loaded.add(response.url().split('/').pop());
  });
  try {
    const source = await fs.readFile(path.join(root, 'app.js'), 'utf8');
    const renderer = source.slice(source.indexOf('function avatarAssetUrl'), source.indexOf('function profileDraftFromCurrent'));
    await page.addScriptTag({ content: `const escapeHtml = value => String(value).replace(/[&<>"']/g, '');\n${renderer}` });
    await page.evaluate(() => {
      document.querySelectorAll('.screen').forEach((el) => el.classList.toggle('active', el.classList.contains('client-home')));
      const hero = document.querySelector('.spaceverse-home-hero');
      const parent = hero.parentElement;
      parent.replaceChildren(hero);
      document.querySelector('#clientName').textContent = 'CREATOR';
      renderAvatarInto(document.querySelector('#profileAvatar'), { profileFrame: 'creator-violet', avatarSource: 'preset_male' });
      const gallery = document.createElement('div');
      gallery.id = 'rewardFramesAcceptance';
      gallery.style.cssText = 'display:grid;justify-items:center;gap:100px;padding:100px 0;color:#aa78e5;background:#10101a;';
      const codes = ['halloween-pumpkin', 'infernal-warden', 'frost-tyrant', 'eclipse-sovereign', 'creator-violet'];
      for (const code of codes) {
        const item = document.createElement('div');
        item.style.cssText = 'text-align:center;width:150px;';
        item.innerHTML = `<div id="accept-${code}" style="position:relative;width:150px;height:150px;margin:0 0 65px;"></div><b>${code}</b>`;
        gallery.append(item);
        renderAvatarInto(item.firstElementChild, { profileFrame: code, avatarSource: 'preset_male' });
      }
      parent.append(gallery);
    });
    await page.waitForFunction(() => Array.from(document.images).every((image) => image.complete));
    await page.waitForLoadState('networkidle');
    await page.locator('#accept-creator-violet').scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('#accept-creator-violet .creator-dragon-ready'));
    const snapshot = (time) => page.evaluate((at) => {
      // Do not rewind the screen entrance animation along with the frame.
      document.getAnimations().filter((animation) => animation.effect?.target?.closest?.('#rewardFramesAcceptance'))
        .forEach((animation) => { animation.pause(); animation.currentTime = at; });
      const host = document.querySelector('#accept-creator-violet');
      const base = host.querySelector('.reward-frame-base');
      const dragon = host.querySelector('.creator-dragon-orbit');
      const origin = host.getBoundingClientRect();
      const round = (n) => Math.round(n * 100) / 100;
      const rect = (el) => { const r = el.getBoundingClientRect(); return { x: round(r.x - origin.x), y: round(r.y - origin.y), width: round(r.width), height: round(r.height) }; };
      const canvas = dragon.querySelector('canvas');
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      let edgeAlpha = 0;
      for (let i = 0; i < canvas.width; i++) for (const index of [i, (canvas.height - 1) * canvas.width + i, i * canvas.width, i * canvas.width + canvas.width - 1]) {
        edgeAlpha = Math.max(edgeAlpha, pixels[index * 4 + 3]);
      }
      let hash = 0;
      for (const byte of pixels) hash = (Math.imul(hash, 31) + byte) >>> 0;
      return { base: rect(base), portrait: rect(host.querySelector('img')), orbit: rect(dragon), dragon: hash,
        edgeAlpha, baseZ: Number(getComputedStyle(base).zIndex), dragonZ: Number(getComputedStyle(dragon).zIndex),
        width: innerWidth, scrollWidth: document.documentElement.scrollWidth };
    }, time);
    const before = await snapshot(0);
    await page.waitForTimeout(450); // Observe real canvas output across multiple RAF frames.
    const after = await snapshot(4500);
    await fs.writeFile(path.join(outDir, `${caseName}-reward-frame-geometry.json`), JSON.stringify({ before, after }, null, 2));
    await page.screenshot({ path: path.join(outDir, `${caseName}-reward-frames-inspection.png`), fullPage: true });
    assert(JSON.stringify(before.base) === JSON.stringify(after.base), `${caseName}: CREATOR plaque moved`);
    assert(JSON.stringify(before.portrait) === JSON.stringify(after.portrait), `${caseName}: portrait moved`);
    assert(before.dragon !== after.dragon, `${caseName}: diamond dragon does not orbit`);
    assert(before.edgeAlpha === 0 && after.edgeAlpha === 0, `${caseName}: dragon clipped at canvas edge`);
    assert(after.dragonZ > after.baseZ, `${caseName}: dragon must fly above the glass frame`);
    assert(after.orbit.width > after.base.width * 1.3, `${caseName}: orbit must leave visible space outside the rim`);
    assert(after.scrollWidth <= after.width, `${caseName}: frames cause horizontal overflow`);
    assert(loaded.size >= 6, `${caseName}: frame artwork not loaded: ${JSON.stringify([...loaded])}`);
    for (const time of [1500, 6000]) {
      await snapshot(time);
      await page.screenshot({ path: path.join(outDir, `${caseName}-reward-frames-${time}.png`), fullPage: true });
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const reduced = await page.locator('#accept-creator-violet .creator-dragon-orbit').evaluate((el) => getComputedStyle(el).animationName);
    assert(reduced === 'none', `${caseName}: reduced motion still animates the dragon`);
    await page.waitForFunction(() => startCreatorDragonAnimation.runtime.raf === 0
      && getComputedStyle(document.querySelector('#accept-creator-violet canvas')).opacity === '0');
    assert(await page.locator('#accept-creator-violet canvas').evaluate(el => getComputedStyle(el).opacity) === '0', `${caseName}: reduced motion canvas remains visible`);
    assert(pageErrors.length === 0, `${caseName}: reward page errors: ${pageErrors.join(' | ')}`);
    assert(failedLocal.length === 0, `${caseName}: reward asset requests failed`);
    return { before, after, reduced, loaded: [...loaded] };
  } finally { await context.close(); }
}

try {
  const cases = [
    { name: 'vk-ios', platform: 'vk', android: false, viewport: { width: 390, height: 844 } },
    { name: 'telegram-ios', platform: 'telegram', android: false, viewport: { width: 390, height: 844 } },
    { name: 'telegram-android', platform: 'telegram', android: true, viewport: { width: 360, height: 800 } }
  ];

  for (const config of cases) {
    results[`${config.name}-reward-frames`] = await inspectRewardFrames(config.name, config);
    results[`${config.name}-league`] = await inspectScreen(config.name, config, 'league');
    results[`${config.name}-wheel`] = await inspectScreen(config.name, config, 'wheel');
    results[`${config.name}-qr`] = await inspectModal(config.name, config, 'qrModal', 'qr');
    results[`${config.name}-statuses`] = await inspectModal(config.name, config, 'statusesModal', 'status');
    results[`${config.name}-help`] = await inspectModal(config.name, config, 'helpModal', 'help');
  }

  await fs.writeFile(path.join(outDir, 'evidence.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ ok: true, cases: Object.keys(results), outDir: path.relative(root, outDir) }, null, 2));
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
