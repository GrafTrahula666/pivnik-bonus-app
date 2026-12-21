import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), '..');
const outDir = path.join(root, 'vk-hosting-build');

function normalizeApiBase(value) {
  const text = String(value || '').trim().replace(/\/+$/, '');
  if (!text) throw new Error('PIVNIK_VK_API_BASE is required for VK Hosting build.');
  const url = new URL(text);
  if (url.protocol !== 'https:') throw new Error('PIVNIK_VK_API_BASE must use HTTPS.');
  const host = url.hostname.toLowerCase();
  if (host === 'vercel.app' || host.endsWith('.vercel.app')) {
    throw new Error('VK Hosting gateway must not use vercel.app.');
  }
  if (host === 'up.railway.app' || host.endsWith('.up.railway.app')) {
    throw new Error('VK Hosting gateway must not expose Railway directly.');
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}

const apiBase = normalizeApiBase(process.env.PIVNIK_VK_API_BASE);

function assertVkClientSurface(html) {
  const requiredFragments = [
    'id="openWheelButton"',
    'data-screen="wheel"',
    'id="wheelSpinButton"',
    'id="openAchievementsButton"',
    'data-screen="actions"',
    'data-screen="league"',
    'data-screen="profile"'
  ];
  const missing = requiredFragments.filter((fragment) => !html.includes(fragment));
  if (missing.length) {
    throw new Error(`VK Hosting build is missing client surface: ${missing.join(', ')}`);
  }
  if (/telegram\.org\/js\/telegram-web-app\.js/i.test(html)) {
    throw new Error('VK Hosting build still contains Telegram WebApp runtime.');
  }
}

async function copyIfExists(relativePath) {
  const clean = relativePath.replace(/^\/+/, '');
  if (!clean || clean.includes('..')) return;
  const source = path.join(root, clean);
  const target = path.join(outDir, clean);
  try {
    const stat = await fs.stat(source);
    await fs.mkdir(path.dirname(target), { recursive: true });
    if (stat.isDirectory()) await fs.cp(source, target, { recursive: true });
    else await fs.copyFile(source, target);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
}

function renderVkIndex(source) {
  let html = source
    .replace(/<script defer src="https:\/\/telegram\.org\/js\/telegram-web-app\.js[^>]*><\/script>\s*/i, '')
    .replace(/<script defer src="\/vendor\/vk-bridge\.js[^>]*><\/script>\s*/gi, '')
    .replace(/<script defer src="\/vk-platform\.js[^>]*><\/script>\s*/gi, '');

  // Match renderAppIndex(): loader overrides follow the main stylesheet.
  const mainStylePattern = /<link rel="stylesheet" href="\/?styles\.css[^"]*"\s*\/>/i;
  if (!mainStylePattern.test(html)) throw new Error('index.html main stylesheet not found.');
  html = html.replace(mainStylePattern,
    '$&\n  <link rel="stylesheet" href="/loader-fix.css?v=2.3.0" />');

  if (!html.includes('account-link.js')) {
    html = html.replace(
      /<script defer src="app\.js([^\"]*)"><\/script>/i,
      '<script defer src="/account-link.js?v=2.3.0"></script>\n  <script defer src="app.js$1"></script>'
    );
  }

  html = html.replace(
    /<script defer src="\/account-link\.js([^\"]*)"><\/script>/i,
    '<script defer src="/vendor/vk-bridge.js?v=2.15.11"></script>\n  <script defer src="/vk-platform.js?v=3.2.2-main-parity"></script>\n  <script defer src="/account-link.js$1"></script>'
  );

  const runtimeConfig = `<script>window.__PIVNIK_VK_API_BASE__=${JSON.stringify(apiBase)};</script>`;
  if (!html.includes('</head>')) throw new Error('index.html has no </head>.');
  html = html.replace('</head>', `  ${runtimeConfig}\n</head>`);
  assertVkClientSurface(html);
  return html;
}

function patchVkRuntime(source) {
  const marker = "  const originalFetch = window.fetch.bind(window);";
  if (!source.includes(marker)) throw new Error('vk-platform.js originalFetch marker not found.');

  const helper = `${marker}\n  const configuredApiBase = String(window.__PIVNIK_VK_API_BASE__ || '').trim().replace(/\\/+$/, '');\n\n  function resolveGatewayInput(input) {\n    if (!configuredApiBase) return input;\n    try {\n      const requestUrl = typeof input === 'string' ? input : input?.url || '';\n      const parsed = new URL(requestUrl, window.location.href);\n      const isApi = parsed.pathname === '/api' || parsed.pathname.startsWith('/api/');\n      const isRelativeApi = typeof input === 'string' && /^\\/api(?:\\/|$)/.test(requestUrl);\n      const isSameOriginApi = parsed.origin === window.location.origin && isApi;\n      if (!isRelativeApi && !isSameOriginApi) return input;\n      const target = configuredApiBase + parsed.pathname + parsed.search;\n      if (typeof Request !== 'undefined' && input instanceof Request) return new Request(target, input);\n      return target;\n    } catch (_) {\n      return input;\n    }\n  }`;

  let patched = source.replace(marker, helper);

  const bridgeLaunchFunction = `  function getBridgeLaunchParams() {`;
  if (!patched.includes(bridgeLaunchFunction)) {
    throw new Error('VK runtime launch params refresh function not found.');
  }
  patched = patched.replace(bridgeLaunchFunction, `  async function getBridgeLaunchParams() {`);

  const bridgeLaunchReturn = `    return bridgeLaunchParamsPromise;\n  }\n\n  async function resolveLaunchParams(preferBridge = false) {`;
  if (!patched.includes(bridgeLaunchReturn)) {
    throw new Error('VK runtime launch params promise return not found.');
  }
  patched = patched.replace(
    bridgeLaunchReturn,
    `    const resolvedLaunchParams = await bridgeLaunchParamsPromise;\n    if (!resolvedLaunchParams) bridgeLaunchParamsPromise = null;\n    return resolvedLaunchParams;\n  }\n\n  async function resolveLaunchParams(preferBridge = false) {`
  );

  const inputCalls = patched.match(/originalFetch\(input/g) || [];
  if (inputCalls.length !== 2) {
    throw new Error(`Expected exactly 2 originalFetch(input calls, found ${inputCalls.length}.`);
  }
  patched = patched.replace(/originalFetch\(input/g, 'originalFetch(resolveGatewayInput(input)');

  patched = patched.replace(
    /originalFetch\((['"])(\/api[^'"]*)\1/g,
    (_match, quote, apiPath) => `originalFetch(resolveGatewayInput(${quote}${apiPath}${quote})`
  );

  if (/originalFetch\(input/.test(patched)) {
    throw new Error('VK runtime still contains an un-routed dynamic API fetch.');
  }
  if (/originalFetch\((['"])\/api(?:\/|\1)/.test(patched)) {
    throw new Error('VK runtime still contains an un-routed literal API fetch.');
  }

  const authSingleFlight = `\n\n;(() => {\n  const vkPlatformFetch = window.fetch.bind(window);\n  let authInFlight = null;\n\n  window.fetch = (input, init = {}) => {\n    const requestUrl = typeof input === 'string' ? input : input?.url || '';\n    let pathname = requestUrl;\n    try { pathname = new URL(requestUrl, window.location.href).pathname; } catch (_) {}\n    if (pathname !== '/api/auth') return vkPlatformFetch(input, init);\n\n    if (!authInFlight) {\n      authInFlight = Promise.resolve(vkPlatformFetch(input, init))\n        .finally(() => {\n          queueMicrotask(() => { authInFlight = null; });\n        });\n    }\n    return authInFlight.then((response) => response.clone());\n  };\n})();\n`;
  if (!patched.includes('const vkPlatformFetch = window.fetch.bind(window);')) {
    patched += authSingleFlight;
  }
  return patched;
}

function patchVkAppRuntime(source) {
  const recoveryStateMarker = `let bootCompleted = false;`;
  if (!source.includes(recoveryStateMarker)) throw new Error('app.js boot state marker not found.');
  let patched = source.replace(
    recoveryStateMarker,
    `${recoveryStateMarker}\nlet vkSessionRecoveryPromise = null;`
  );

  const apiStateMarker = `  let lastError;\n  for (let attempt = 0; attempt < attempts; attempt += 1) {`;
  if (!patched.includes(apiStateMarker)) throw new Error('app.js API attempt marker not found.');
  patched = patched.replace(
    apiStateMarker,
    `  let lastError;\n  let vkSessionRecoveryUsed = false;\n  for (let attempt = 0; attempt < attempts; attempt += 1) {\n    const vkRequestToken = state.token;`
  );

  const catchMarker = `    } catch (error) {\n      lastError = error;\n      const retryable = !error.status || error.status >= 500 || error.code === 'TIMEOUT';`;
  if (!patched.includes(catchMarker)) throw new Error('app.js API catch marker not found.');
  patched = patched.replace(
    catchMarker,
    `    } catch (error) {\n      lastError = error;\n      const canRecoverVkSession = IS_VK\n        && method === 'GET'\n        && String(path) !== '/api/auth'\n        && String(path) !== '/api/bootstrap'\n        && error?.status === 401\n        && !vkSessionRecoveryUsed;\n      if (canRecoverVkSession) {\n        vkSessionRecoveryUsed = true;\n        if (vkRequestToken && state.token && state.token !== vkRequestToken) {\n          attempt -= 1;\n          continue;\n        }\n        if (!vkSessionRecoveryPromise) {\n          vkSessionRecoveryPromise = (async () => {\n            state.token = '';\n            safeStorage.remove('pivnik_session');\n            await authenticate();\n          })().finally(() => {\n            vkSessionRecoveryPromise = null;\n          });\n        }\n        await vkSessionRecoveryPromise;\n        attempt -= 1;\n        continue;\n      }\n      const retryable = !error.status || error.status >= 500 || error.code === 'TIMEOUT';`
  );

  const modalCloseFallback = `\n\n;(() => {\n  document.addEventListener('click', (event) => {\n    const target = event.target?.closest?.('[data-close]');\n    const modalId = target?.dataset?.close;\n    if (!modalId) return;\n    queueMicrotask(() => {\n      const modal = document.getElementById(modalId);\n      if (!modal?.classList.contains('open')) return;\n      modal.classList.remove('open');\n      modal.setAttribute('aria-hidden', 'true');\n      if (!document.querySelector('.modal.open')) document.body.classList.remove('modal-open');\n    });\n  }, true);\n})();\n`;
  if (!patched.includes("target?.closest?.('[data-close]')")) patched += modalCloseFallback;

  return patched;
}

function patchVkAccountLinkRuntime(source) {
  const legacyConsentReload = "      if (accepted) {\n        window.setTimeout(() => window.location.reload(), 650);\n      }";
  const safeConsentReload = "      if (accepted && platform !== 'vk') {\n        window.setTimeout(() => window.location.reload(), 650);\n      }";
  if (source.includes(legacyConsentReload)) return source.replace(legacyConsentReload, safeConsentReload);
  if (source.includes(safeConsentReload)) return source;
  throw new Error('account-link.js VK consent reload marker not found.');
}

await fs.rm(outDir, { recursive: true, force: true });
await fs.mkdir(outDir, { recursive: true });

const sourceHtml = await fs.readFile(path.join(root, 'index.html'), 'utf8');
const bootImage = sourceHtml.match(/<img class="boot-image" src="\/(assets\/boot\/[\w.-]+\.webp)"/i)?.[1];
if (!bootImage) throw new Error('index.html must reference a local boot image.');
const renderedHtml = renderVkIndex(sourceHtml);
await fs.writeFile(path.join(outDir, 'index.html'), renderedHtml);

for (const directory of ['assets', 'vendor']) await copyIfExists(directory);

// Keep the existing Run navigation usable in the static VK bundle as well.
// The standalone game already supports anonymous play; no session/leaderboard policy changes.
await fs.cp(path.join(root, 'minigames/pivnik-run'), path.join(outDir, 'run'), { recursive: true });
// VK Hosting accepts static web assets. Keep the game iframe local and serve
// only its public soundtrack from the existing game host. No API credentials.
async function buildWinterGame() {
  const src = path.join(root, 'minigames/pivnik-winter');
  const dst = path.join(outDir, 'winter-fight');
  const read = (file) => fs.readFile(path.join(src, file), 'utf8');
  const write = (file, data) => fs.writeFile(path.join(dst, file), data);
  await fs.mkdir(path.join(dst, 'vendor'), { recursive: true });
  await fs.mkdir(path.join(dst, 'art'), { recursive: true });
  const html = await read('index.html');
  if (!html.includes('src="main.mjs"')) throw new Error('Missing winter module entry');
  await write('index.html', html.replace('src="main.mjs"', 'src="main.js"'));
  await fs.copyFile(path.join(src, 'winter.css'), path.join(dst, 'winter.css'));
  const phaser = 'vendor/phaser-3.90.0.min.js';
  const notice = await read('vendor/PHASER-LICENSE.txt');
  await write(phaser, '/*!\n' + notice + '\n*/\n' + await read(phaser));

  const atlases = new Map();
  for (const name of await fs.readdir(path.join(src, 'art'))) {
    const file = 'art/' + name;
    if (name.endsWith('.json')) atlases.set(file, JSON.parse(await read(file)));
    else if (name.endsWith('.webp')) await fs.copyFile(path.join(src, file), path.join(dst, file));
    else throw new Error('Unexpected winter asset: ' + file);
  }
  for (const name of await fs.readdir(src)) {
    if (!name.endsWith('.mjs')) continue;
    let code = (await read(name)).replace(/\.mjs(?=['"])/g, '.js');
    if (name === 'scene.mjs') {
      // Supply the small atlas maps directly to Phaser's scene cache.
      code = code.replace(/this\.load\.json\('(\w+)', '(art\/[\w-]+\.json)'\);/g, (_, key, file) => {
        if (!atlases.has(file)) throw new Error('Missing winter atlas: ' + file);
        const data = atlases.get(file);
        atlases.delete(file);
        return 'this.cache.json.add(' + JSON.stringify(key) + ', ' + JSON.stringify(data) + ');';
      });
      if (atlases.size || code.includes('this.load.json(')) throw new Error('Unmapped winter atlas');
    }
    if (name === 'sound.mjs') {
      // A cross-origin media element without CORS must play directly, outside Web Audio.
      const audio = 'https://pivnik-bonus-app-production-df60.up.railway.app/winter-fight/audio/';
      code = code.replace("'./audio/'", JSON.stringify(audio))
        .replace(/      if \(this\.ctx\?\.createMediaElementSource\) \{[^{}]*\}\r?\n/, '');
      if (!code.includes(audio) || code.includes('createMediaElementSource')) {
        throw new Error('Unexpected winter soundtrack setup');
      }
    }
    await write(name.replace(/\.mjs$/, '.js'), code);
  }
}
await buildWinterGame();
const runIndex = path.join(outDir, 'run/index.html');
await fs.writeFile(runIndex, (await fs.readFile(runIndex, 'utf8'))
  .replace(/<script src="https:\/\/telegram\.org\/js\/telegram-web-app\.js"><\/script>/i, ''));


const references = new Set();
for (const match of renderedHtml.matchAll(/(?:src|href)="([^\"]+)"/g)) {
  const raw = String(match[1] || '');
  if (!raw || /^(?:https?:|data:|#)/i.test(raw)) continue;
  references.add(raw.replace(/^\/+/, '').split(/[?#]/)[0]);
}
for (const file of references) await copyIfExists(file);

const vkBridgeSource = path.join(
  root,
  'node_modules',
  '@vkontakte',
  'vk-bridge',
  'dist',
  'browser.min.js'
);
const vkBridgeTarget = path.join(outDir, 'vendor', 'vk-bridge.js');
await fs.mkdir(path.dirname(vkBridgeTarget), { recursive: true });
await fs.copyFile(vkBridgeSource, vkBridgeTarget);

const vkRuntimePath = path.join(outDir, 'vk-platform.js');
const vkRuntime = await fs.readFile(vkRuntimePath, 'utf8');
await fs.writeFile(vkRuntimePath, patchVkRuntime(vkRuntime));

const vkAppPath = path.join(outDir, 'app.js');
const vkAppRuntime = await fs.readFile(vkAppPath, 'utf8');
await fs.writeFile(vkAppPath, patchVkAppRuntime(vkAppRuntime));

const vkAccountLinkPath = path.join(outDir, 'account-link.js');
const vkAccountLinkRuntime = await fs.readFile(vkAccountLinkPath, 'utf8');
await fs.writeFile(vkAccountLinkPath, patchVkAccountLinkRuntime(vkAccountLinkRuntime));

const requiredFiles = [
  'index.html',
  'app.js',
  'vk-platform.js',
  'account-link.js',
  'vendor/vk-bridge.js',
  'styles.css',
  'loader-fix.css',
  bootImage
];
for (const relativePath of requiredFiles) {
  await fs.access(path.join(outDir, relativePath));
}

console.log(JSON.stringify({
  ok: true,
  output: path.relative(root, outDir),
  appId: 54694987,
  apiBase,
  requiredFiles
}, null, 2));
