import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = process.env.PIVNIK_STARTUP_SOURCE_ROOT || fileURLToPath(new URL('../', import.meta.url));
const source = await fs.readFile(path.join(root, 'app.js'), 'utf8');
const bootSource = source.slice(source.indexOf('async function boot()'), source.indexOf('async function acceptTerms()'));

function bootHarness({ api, token = 'valid-session', vk = true } = {}) {
  const storage = new Map([['pivnik_session', token]]);
  const events = [];
  const state = { token, profile: null };
  const context = vm.createContext({
    state, delay: async () => {}, IS_VK: vk, PLATFORM_NAME: vk ? 'VK' : 'Telegram',
    window: {}, api, console: { warn() {}, error() {} },
    safeStorage: { remove: (key) => storage.delete(key) },
    $: () => ({ textContent: '', disabled: false }),
    clearBootError() {}, refreshTelegramBridge() {}, renderCoreProfile() {},
    closeModal() {}, schedulePostBootHydration() {},
    applyProfilePayload(data) { state.profile = data.profile; },
    authenticate: async () => { events.push('auth'); throw Object.assign(new Error('expired launch'), { status: 401 }); },
    finishBoot: async () => { events.push('complete'); },
    showBootActions: (message) => events.push(message)
  });
  vm.runInContext('let bootInFlight = null; let bootCompleted = false;\n' + bootSource, context);
  return { context, storage, state, events, boot: () => vm.runInContext('boot()', context) };
}

for (const vk of [true, false]) test(`${vk ? 'VK' : 'Telegram'} keeps the original startup error visible through both watchdog timers`, () => {
  const timers = [];
  const text = { textContent: 'Missing launch data • fixture' };
  const screen = { classList: { contains: value => value === 'error' } };
  const watchdog = source.slice(source.indexOf("setTimeout(() => {\n  const bootScreen = $('#bootScreen');"), source.indexOf('function updateNetworkBadge()'));
  vm.runInNewContext(watchdog, {
    IS_VK: vk, PLATFORM_NAME: vk ? 'VK' : 'Telegram', BOOT_FAILSAFE_MS: 10000, window: {}, state: {},
    $: id => id === '#bootText' ? text : screen,
    setTimeout: fn => timers.push(fn),
    showBootActions: message => { text.textContent = message; }
  });
  assert.equal(timers.length, 2);
  for (const tick of timers) {
    tick();
    assert.equal(text.textContent, 'Missing launch data • fixture');
  }
});

const apiSource = source.slice(source.indexOf('async function api(path, options = {})'), source.indexOf('function openModal('));

for (const failure of [502, 503, 504, 'TIMEOUT', 'NETWORK', 429, 403, 401]) {
  test(`VK warm boot retries transient failures only, initial result ${failure}`, async () => {
    const h = bootHarness();
    const calls = [];
    let wait = 0;
    Object.assign(h.context, {
      APP_VERSION: 'fixture',
      delay: async ms => { wait += ms; },
      async fetchWithTimeout(path, options, timeoutMs) {
        calls.push({ path, token: options.headers.authorization, timeoutMs });
        if (calls.length === 1) {
          if (failure === 'NETWORK') throw new TypeError('Failed to fetch');
          if (failure === 'TIMEOUT') throw Object.assign(new Error('timeout'), { code: 'TIMEOUT' });
          return { response: { ok: false, status: failure }, data: {} };
        }
        return { response: { ok: true }, data: { profile: { id: 'existing-user' } } };
      }
    });
    vm.runInContext(apiSource, h.context);
    await h.boot();
    const transient = ![401, 403, 429].includes(failure);
    assert.equal(calls.length, transient ? 2 : 1);
    assert.ok(calls.every(call => call.path === '/api/bootstrap' && call.token === 'Bearer valid-session'));
    assert.equal(h.events.includes('auth'), failure === 401);
    assert.equal(h.storage.get('pivnik_session'), failure === 401 ? undefined : 'valid-session');
    if (transient) {
      assert.ok(wait > 0 && wait + calls[0].timeoutMs + calls[1].timeoutMs < 10000);
      assert.equal(h.state.profile.id, 'existing-user');
      assert.deepEqual(h.events, ['complete']);
    } else {
      assert.equal(wait, 0);
      assert.equal(h.events.includes('complete'), false);
    }
  });
}

for (const failure of [503, 502, 429, 'TIMEOUT', 'NETWORK']) {
  test(`VK preserves a valid session after bootstrap ${failure}; retry recovers without expired launch auth`, async () => {
    let offline = true;
    let requests = 0;
    const h = bootHarness({ api: async () => {
      requests++;
      if (offline) throw Object.assign(new Error('temporary failure'),
        typeof failure === 'number' ? { status: failure } : { code: failure });
      return { profile: { id: 'existing-user' } };
    } });
    await h.boot();
    assert.equal(h.state.token, 'valid-session');
    assert.equal(h.storage.get('pivnik_session'), 'valid-session');
    assert.equal(h.events.includes('auth'), false);
    assert.equal(requests, [503, 502, 'TIMEOUT'].includes(failure) ? 2 : 1);
    assert.equal(h.state.profile, null);
    offline = false;
    await h.boot();
    assert.equal(h.state.profile.id, 'existing-user');
    assert.equal(h.events.filter((event) => event === 'complete').length, 1);
  });
}

test('VK retries only a server-rejected session through signed auth', async () => {
  const h = bootHarness({ api: async () => { throw Object.assign(new Error('invalid session'), { status: 401 }); } });
  await h.boot();
  assert.equal(h.state.token, '');
  assert.equal(h.storage.has('pivnik_session'), false);
  assert.equal(h.events.filter((event) => event === 'auth').length, 1);
});

test('Concurrent VK boot calls share one profile request and one completion', async () => {
  let requests = 0;
  let release;
  const response = new Promise((resolve) => { release = resolve; });
  const h = bootHarness({ api: () => { requests++; return response; } });
  const first = h.boot(); const second = h.boot();
  const callsBeforeResponse = requests;
  release({ profile: { id: 'existing-user' } });
  await Promise.all([first, second]);
  assert.equal(callsBeforeResponse, 1);
  assert.equal(h.events.filter((event) => event === 'complete').length, 1);
});

for (const failure of [502, 503, 504, 429, 403, 'TIMEOUT', 'NETWORK']) {
  test(`Telegram keeps the stored session on ${failure} and can retry with expired launch data`, async () => {
    const requests = [];
    const transient = ![429, 403].includes(failure);
    let restored = false;
    const h = bootHarness({ vk: false, api: async path => {
      requests.push(path);
      if (!restored) {
        if (failure === 'NETWORK') throw new TypeError('Failed to fetch');
        throw Object.assign(new Error('temporary failure'),
          typeof failure === 'number' ? { status: failure } : { code: failure });
      }
      return { profile: { id: 'tg-user', balance: 321 } };
    } });
    await h.boot();
    assert.equal(h.state.token, 'valid-session');
    assert.equal(h.storage.get('pivnik_session'), 'valid-session');
    assert.equal(h.state.profile, null);
    assert.equal(requests.length, transient ? 2 : 1);
    assert.equal(h.events.includes('complete'), false);
    restored = true;
    await h.boot();
    assert.equal(requests.length, transient ? 3 : 2);
    assert.ok(requests.every(path => path === '/api/bootstrap'));
    assert.equal(h.events.includes('auth'), false);
    assert.equal(h.events.filter(event => event === 'complete').length, 1);
    assert.equal(h.state.profile.balance, 321);
  });
}

test('Telegram recovers after one lost read without a new login or a button press', async () => {
  let reads = 0;
  let budget = 0;
  const h = bootHarness({ vk: false, api: async (path, options) => {
    assert.equal(path, '/api/bootstrap');
    assert.equal(options.retries, 0);
    budget += options.timeoutMs;
    if (++reads === 1) throw new TypeError('Failed to fetch');
    return { profile: { id: 'tg-user', balance: 321 } };
  } });
  h.context.delay = async ms => { budget += ms; };
  await h.boot();
  assert.equal(reads, 2);
  assert.ok(budget > 6000 && budget < 10000);
  assert.deepEqual(h.events, ['complete']);
  assert.equal(h.storage.get('pivnik_session'), 'valid-session');
  assert.equal(h.state.profile.balance, 321);
});

test('Telegram discards a rejected session on 401 and authenticates exactly once', async () => {
  const h = bootHarness({ vk: false, api: async () => {
    throw Object.assign(new Error('session expired'), { status: 401 });
  } });
  await h.boot();
  assert.equal(h.storage.has('pivnik_session'), false);
  assert.equal(h.state.token, '');
  assert.equal(h.events.filter(event => event === 'auth').length, 1);
  assert.equal(h.events.includes('complete'), false);
});

test('Telegram returning-session boot still completes without calling social auth', async () => {
  const h = bootHarness({ vk: false, api: async () => ({ profile: { id: 'tg-user' } }) });
  await h.boot();
  assert.equal(h.state.profile.id, 'tg-user');
  assert.deepEqual(h.events, ['complete']);
});

async function vkHarness({ search = '', hash = '', send, fetch: nativeFetch,
  storage = new Map([['pivnik_tg_session', 'telegram-session']]) } = {}) {
  const calls = [];
  const timers = new Map();
  let timerId = 0;
  const location = { search, hash, href: `https://pivnik.example/vk${search}${hash}` };
  const window = {
    location, vkBridge: send ? { send } : undefined,
    fetch: async (input, init) => { calls.push({ input, init }); return nativeFetch
      ? nativeFetch(input, init) : new Response('{}', { status: 200 }); },
    addEventListener() {}, dispatchEvent() {},
    setTimeout(callback, ms) { const id = ++timerId; timers.set(id, { callback, ms }); return id; },
    clearTimeout(id) { timers.delete(id); }
  };
  const context = vm.createContext({
    window, location, URL, URLSearchParams, Headers, Response, Request,
    AbortController, CustomEvent, DOMException, Promise,
    console: { warn() {}, info() {} },
    document: { documentElement: { classList: { add() {} } }, addEventListener() {} },
    MutationObserver: class {},
    localStorage: { getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, String(value)), removeItem: (key) => storage.delete(key) }
  });
  vm.runInContext(await fs.readFile(path.join(root, 'vk-platform.js'), 'utf8'), context);
  return { window, calls, storage, timers,
    auth: (init = {}) => window.fetch('/api/auth', { method: 'POST', body: '{}', ...init }) };
}

test('A failed Bridge launch-params request is retried on the next boot', async () => {
  let launchCalls = 0;
  const h = await vkHarness({ send(method) {
    if (method === 'VKWebAppGetLaunchParams') {
      if (++launchCalls <= 2) return Promise.reject(new Error('bridge temporarily unavailable'));
      return Promise.resolve({ vk_app_id: 54694987, vk_user_id: 888, vk_ts: 123456, sign: 'fresh-test-sign' });
    }
    return method === 'VKWebAppInit' ? Promise.resolve({}) : new Promise(() => {});
  } });
  await assert.rejects(h.auth(), { code: 'BRIDGE_FAILURE' });
  assert.equal(h.calls.length, 0);
  assert.equal(launchCalls, 2);
  await h.auth();
  assert.equal(launchCalls, 3);
  assert.match(JSON.parse(h.calls.at(-1).init.body).launchParams, /vk_user_id=888/);
});

test('Bridge-only identity selects its own storage namespace after successful auth', async () => {
  const h = await vkHarness({ send(method) {
    if (method === 'VKWebAppGetLaunchParams') return Promise.resolve({ vk_app_id: 54694987, vk_user_id: 888, vk_ts: 123456, sign: 'test-sign' });
    return new Promise(() => {});
  } });
  await h.auth();
  assert.equal(h.window.__PIVNIK_STORAGE_PREFIX__, 'pivnik_vk_888_');
  assert.equal(h.window.__PIVNIK_VK_USER_ID__, '888');
  assert.equal(h.storage.get('pivnik_tg_session'), 'telegram-session');
});

const signed = (user = 888, sign = 'test-sign') =>
  `?vk_app_id=54694987&vk_user_id=${user}&vk_ts=123456&sign=${sign}`;

test('VK authenticates from URL when Bridge is unavailable', async () => {
  const h = await vkHarness({ search: signed() });
  assert.equal((await h.auth()).status, 200);
  assert.equal(JSON.parse(h.calls[0].init.body).user, null);
  assert.match(JSON.parse(h.calls[0].init.body).launchParams, /vk_user_id=888/);
});

test('Delayed Bridge launch params and delayed auth preserve ordering until a response arrives', async () => {
  let releaseParams; let releaseAuth;
  const params = new Promise((resolve) => { releaseParams = resolve; });
  const response = new Promise((resolve) => { releaseAuth = resolve; });
  const h = await vkHarness({
    send: (method) => method === 'VKWebAppGetLaunchParams' ? params : new Promise(() => {}),
    fetch: () => response
  });
  let settled = false;
  const auth = h.auth().then(() => { settled = true; });
  await new Promise(setImmediate);
  assert.equal(h.calls.length, 0);
  releaseParams(Object.fromEntries(new URLSearchParams(signed().slice(1))));
  await new Promise(setImmediate);
  assert.equal(h.calls.length, 1);
  assert.equal(settled, false);
  releaseAuth(new Response('{}', { status: 200 }));
  await auth;
  assert.equal(h.window.__PIVNIK_STORAGE_PREFIX__, 'pivnik_vk_888_');
});

test('A hanging Bridge launch and init time out before one fresh read and a single signed POST', async () => {
  let requests = 0;
  const h = await vkHarness({ send(method) {
    if (method === 'VKWebAppGetLaunchParams' && ++requests > 1) {
      return Promise.resolve(Object.fromEntries(new URLSearchParams(signed().slice(1))));
    }
    return new Promise(() => {});
  }, fetch: () => new Response('{}', { status: 401 }) });
  const first = h.auth();
  for (const [id, timer] of h.timers) {
    if (timer.ms === 1600 || timer.ms === 2200) { h.timers.delete(id); timer.callback(); }
  }
  assert.equal((await first).status, 401);
  assert.equal(h.calls.length, 1);
  assert.equal(requests, 2);
  assert.match(JSON.parse(h.calls.at(-1).init.body).launchParams, /vk_user_id=888/);
});

test('401 refreshes launch params once, switches identity, and preserves both accounts and Telegram storage', async () => {
  let requests = 0;
  const storage = new Map([
    ['pivnik_vk_111_session', 'old-account-session'],
    ['pivnik_vk_888_session', 'other-account-session'],
    ['pivnik_tg_session', 'telegram-session']
  ]);
  const h = await vkHarness({ search: signed(111, 'old'), storage,
    send(method) {
      if (method === 'VKWebAppGetLaunchParams') return Promise.resolve(Object.fromEntries(new URLSearchParams(signed(888, 'fresh').slice(1))));
      if (method === 'VKWebAppGetUserInfo') return Promise.resolve({ id: 111, first_name: 'Fixture' });
      return Promise.resolve({});
    },
    fetch: () => new Response('{}', { status: ++requests === 1 ? 401 : 200 })
  });
  await new Promise(setImmediate);
  await h.auth();
  assert.equal(requests, 2);
  const refreshed = JSON.parse(h.calls[1].init.body);
  assert.match(refreshed.launchParams, /vk_user_id=888/);
  assert.equal(refreshed.user, null, 'a profile from the old Bridge identity must not accompany the new signature');
  assert.equal(h.window.__PIVNIK_STORAGE_PREFIX__, 'pivnik_vk_888_');
  assert.deepEqual([...storage.values()], ['old-account-session', 'other-account-session', 'telegram-session']);
});

test('401 with unchanged launch params does not create an auth retry loop', async () => {
  let refreshes = 0;
  const h = await vkHarness({ search: signed(), send(method) {
    if (method === 'VKWebAppGetLaunchParams') {
      refreshes++;
      return Promise.resolve(Object.fromEntries(new URLSearchParams(signed().slice(1))));
    }
    return new Promise(() => {});
  }, fetch: () => new Response('{}', { status: 401 }) });
  assert.equal((await h.auth()).status, 401);
  assert.equal(h.calls.length, 1);
  assert.equal(refreshes, 1);
});

test('Missing URL identity discards only unknown VK sessions, leaving scoped sessions intact', async () => {
  const storage = new Map([
    ['pivnik_vk_unknown_session', 'stale'], ['pivnik_vk_unknown_staff_session', 'stale-staff'],
    ['pivnik_vk_888_session', 'valid'], ['pivnik_tg_session', 'telegram']
  ]);
  await vkHarness({ storage });
  assert.deepEqual([...storage.keys()], ['pivnik_vk_888_session', 'pivnik_tg_session']);
});

test('Ten returning-session boot attempts finish with one request per attempt', async () => {
  let requests = 0;
  const h = bootHarness({ api: async () => { requests++; return { profile: { id: 'existing-user' } }; } });
  for (let i = 0; i < 10; i++) await h.boot();
  assert.equal(requests, 10);
  assert.equal(h.events.filter((event) => event === 'complete').length, 10);
  assert.equal(h.storage.get('pivnik_session'), 'valid-session');
});

test('Bridge-only launch waits for initialization after an early empty response, without unsigned auth', async () => {
  let ready = false;
  let finishInit;
  let reads = 0;
  const init = new Promise(resolve => { finishInit = resolve; });
  const h = await vkHarness({
    send(method) {
      if (method === 'VKWebAppInit') return init;
      if (method === 'VKWebAppGetLaunchParams') {
        reads++;
        return Promise.resolve(ready ? Object.fromEntries(new URLSearchParams(signed())) : {});
      }
      return new Promise(() => {});
    },
    fetch: (_, options) => new Response('{}', {
      status: JSON.parse(options.body).launchParams.includes('sign=test-sign') ? 200 : 401
    })
  });
  const pending = h.auth();
  await new Promise(setImmediate);
  const sentBeforeReady = h.calls.length;
  ready = true;
  finishInit({});
  assert.equal((await pending).status, 200);
  assert.equal(sentBeforeReady, 0);
  assert.equal(reads, 2);
  assert.equal(h.calls.length, 1);
  assert.match(JSON.parse(h.calls[0].init.body).launchParams, /sign=test-sign/);
  assert.equal(h.window.__PIVNIK_STORAGE_PREFIX__, 'pivnik_vk_888_');
});

test('Missing VK launch data never sends an unsigned login or consumes a saved session', async () => {
  const h = await vkHarness({ send: async () => ({}) });
  await assert.rejects(h.auth(), { code: 'BRIDGE_FAILURE' });
  assert.equal(h.calls.length, 0);
  assert.equal(h.window.__PIVNIK_STORAGE_PREFIX__, 'pivnik_vk_unknown_');
  assert.equal(h.storage.get('pivnik_tg_session'), 'telegram-session');
});

test('VK abort while waiting for initialization prevents late login and extra Bridge requests', async () => {
  const abort = new AbortController();
  let finishInit;
  const init = new Promise(resolve => { finishInit = resolve; });
  let reads = 0;
  const h = await vkHarness({ send(method) {
    if (method === 'VKWebAppInit') return init;
    if (method === 'VKWebAppGetLaunchParams') reads++;
    return Promise.resolve({});
  } });
  const pending = h.auth({ signal: abort.signal });
  await new Promise(setImmediate);
  abort.abort();
  finishInit({});
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(reads, 1);
  assert.equal(h.calls.length, 0);
});
