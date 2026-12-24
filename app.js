let tg = window.Telegram?.WebApp ?? null;
const APP_VERSION = '20.0-spaceverse-purple-home';
const IS_VK = window.__PIVNIK_PLATFORM__ === 'vk';
const PLATFORM_NAME = IS_VK ? 'VK' : 'Telegram';
const TELEGRAM_HEADER_COLOR = '#0b0e13';
const isAndroid = /Android/i.test(navigator.userAgent || '');
const isLiteRequested = new URLSearchParams(location.search).get('lite') === '1';

// Android is not one performance tier. Prefer Telegram's explicit device
// class, then use conservative browser hints. Unknown phones stay balanced.
function getPivnikPerformanceTier() {
  if (!isAndroid) return 'high';
  const uaClass = /Telegram-Android\/[^()]+\([^)]*;\s*(LOW|AVERAGE|HIGH)\s*\)/i.exec(navigator.userAgent || '')?.[1]?.toLowerCase();
  if (uaClass) return uaClass === 'average' ? 'balanced' : uaClass;
  const memory = Number(navigator.deviceMemory);
  const cores = Number(navigator.hardwareConcurrency);
  if ((memory > 0 && memory <= 3) || (cores > 0 && cores <= 4)) return 'low';
  if (memory >= 6 && cores >= 6) return 'high';
  return 'balanced';
}

const pivnikPerformanceTier = getPivnikPerformanceTier();
const telegramInitDataFromUrl = readTelegramLaunchData();
let telegramBridgeInitialized = false;
document.documentElement.dataset.pivnikPerformance = pivnikPerformanceTier;
document.documentElement.classList.toggle('android-webview', isAndroid);
document.documentElement.classList.toggle('lite-mode', isLiteRequested);
document.documentElement.classList.toggle('reduce-effects', isLiteRequested || (isAndroid && pivnikPerformanceTier === 'low'));
document.documentElement.classList.toggle('platform-vk', IS_VK);
document.documentElement.classList.toggle('platform-telegram', !IS_VK);

function readTelegramLaunchData() {
  for (const rawParams of [location.hash.slice(1), location.search.slice(1)]) {
    if (!rawParams) continue;
    try {
      const initData = new URLSearchParams(rawParams).get('tgWebAppData');
      if (initData) return initData;
    } catch (_) {}
  }
  return '';
}

function refreshTelegramBridge() {
  tg = window.Telegram?.WebApp ?? tg ?? null;
  if (!tg) return null;
  if (telegramBridgeInitialized) return tg;
  telegramBridgeInitialized = true;
  try { tg.ready(); } catch (_) {}
  try { tg.expand(); } catch (_) {}
  try {
    tg.setHeaderColor(TELEGRAM_HEADER_COLOR);
    tg.setBackgroundColor('#0e0c0a');
    tg.setBottomBarColor('#120e0b');
  } catch (_) {}
  return tg;
}
refreshTelegramBridge();

function localStorageKey(key) {
  const prefix = String(window.__PIVNIK_STORAGE_PREFIX__ || 'pivnik_tg_');
  return `${prefix}${String(key).replace(/^pivnik_/, '')}`;
}

const safeStorage = {
  get(key) { try { return localStorage.getItem(localStorageKey(key)) || ''; } catch (_) { return ''; } },
  set(key, value) { try { localStorage.setItem(localStorageKey(key), value); } catch (_) {} },
  remove(key) { try { localStorage.removeItem(localStorageKey(key)); } catch (_) {} }
};
const deepClone = (value) => {
  try { return globalThis.structuredClone ? globalThis.structuredClone(value) : JSON.parse(JSON.stringify(value)); }
  catch (_) { return JSON.parse(JSON.stringify(value)); }
};

const BOOT_MIN_MS = isAndroid ? 450 : 900;
const BOOT_FAILSAFE_MS = 10000;
const API_TIMEOUT_MS = 9000;
const bootStartedAt = performance.now();
let bootCompleted = false;
let bootInFlight = null;

const state = {
  token: safeStorage.get('pivnik_session'),
  profile: null,
  statuses: [],
  design: null,
  adminSettings: null,
  mode: 'accrue',
  qr: null,
  resolvedClient: null,
  saleBusy: false,
  selectedGiftLiters: 0.5,
  operationResultTimer: null,
  currentShift: null,
  shiftStaff: [],
  staffSession: safeStorage.get('pivnik_staff_session'),
  activeStaff: null,
  staffAvailable: [],
  catalog: [],
  promotions: [],
  adminContent: { promotions: [], shopItems: [] },
  editingContent: null,
  selectedShopItem: 'frame-beer-mugs',
  leaderboard: null,
  leagueSeasons: null,
  leagueSeasonsLoading: false,
  leagueSeasonsError: '',
  staffRecent: [],
  profileDraft: null,
  profileSetupStep: 1,
  beerVolumeConfirmed: false,
  homeShopCarouselIndex: 0,
  homeShopCarouselTimer: null,
  adminUsers: [],
  adminUsersDirectory: { page: 1, limit: 25, total: 0, pages: 1, busy: false },
  adminUsersFilterTimer: 0,
  adminUsersRequestSeq: 0,
  adminTransactions: [],
  adminInquiries: [],
  shopContact: null,
  walletConfig: null,
  inquiryItem: null,
  achievements: [],
  achievementsLoaded: false,
  achievementTab: 'common',
  achievementQueue: [],
  transactions: [],
  historyTab: 'purchases',
  bootSecondaryStarted: false,
  wheel: {
    status: null,
    busy: false,
    rotation: 0,
    countdownTimer: 0,
    artworkReady: false,
    refreshPending: false
  }
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const fmt = (number) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(Number(number || 0));
const fmtLiters = (number) => new Intl.NumberFormat('ru-RU', { minimumFractionDigits: Number(number) % 1 ? 1 : 0, maximumFractionDigits: 2 }).format(Number(number || 0));
const compactBonus = (number) => {
  const value = Number(number || 0);
  if (value >= 1_000_000_000) return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(value / 1_000_000_000)} млрд`;
  if (value >= 1_000_000) return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(value / 1_000_000)} млн`;
  if (value >= 100_000) return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(value / 1_000)} тыс.`;
  return fmt(value);
};
const roleCanStaff = (role) => ['staff', 'admin'].includes(role);
const roleCanAdmin = (role) => ['viewer', 'admin'].includes(role);
const roleCanWrite = (role) => role === 'admin';
const publicReleaseLabel = (value) => String(value ?? '')
  .replaceAll('Легендарное достижение «Пионер Пивника»', 'Легендарное достижение «Пионер Пивника»')
  .replaceAll('закрытого бета-теста', 'первых участников')
  .replaceAll('закрытой беты', 'программы лояльности');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#039;');

const AVATAR_OPTIONS = [
  ['01-panda', 'Панда'], ['02-cat', 'Кот'], ['03-dog', 'Пёс'], ['04-fox', 'Лиса'], ['05-bear', 'Медведь'],
  ['06-rabbit', 'Кролик'], ['07-owl', 'Сова'], ['08-raccoon', 'Енот'], ['09-wolf', 'Волк'], ['10-deer', 'Олень'],
  ['11-koala', 'Коала'], ['12-tiger', 'Тигр'], ['13-red-panda', 'Красная панда'], ['14-penguin', 'Пингвин'],
  ['15-mouse', 'Мышонок'], ['16-dragon', 'Дракон'], ['17-unicorn', 'Единорог'], ['18-griffin', 'Грифон'], ['19-fire-imp', 'Огонёк']
].map(([key, name]) => ({ key, name }));
const AGE_OPTIONS = ['', '18-24', '25-34', '35-44', '45-54', '55+'];

function avatarAssetUrl(entity = {}) {
  const source = entity.avatarSource || 'preset_male';
  if (source === 'telegram' && entity.photoUrl) return entity.photoUrl;
  if (source === 'preset_female') return '/assets/avatars/preset-female.webp?v=12.2';
  if (source === 'animal' && entity.avatarKey) return `/assets/avatars/${encodeURIComponent(entity.avatarKey)}.webp?v=12.2`;
  return '/assets/avatars/preset-male.webp?v=12.2';
}

function avatarFallback(entity = {}) {
  return String(entity.firstName || entity.name || 'П').trim().slice(0, 1).toUpperCase() || 'П';
}

// PIVNIK_ICECREAM69A_FRAME_20260909
function avatarFrameClass(entity = {}) {
  if (Object.hasOwn(STORE_FRAME_SYMBOLS, entity.profileFrame)) {
    return `avatar-frame avatar-frame-reward avatar-frame-store avatar-frame-${entity.profileFrame}`;
  }
  if (rewardFrameDefinition(entity.profileFrame)) return `avatar-frame avatar-frame-reward avatar-frame-${entity.profileFrame}`;
  if (entity.profileFrame === 'gold-bars') return 'avatar-frame avatar-frame-gold-bars';
  if (entity.profileFrame === 'money') return 'avatar-frame avatar-frame-money';
  if (entity.profileFrame === 'fire') return 'avatar-frame avatar-frame-fire';
  if (entity.profileFrame === 'diamond') return 'avatar-frame avatar-frame-diamond';
  if (entity.profileFrame === 'anna') return 'avatar-frame avatar-frame-anna';
  if (entity.profileFrame === 'olesya') return 'avatar-frame avatar-frame-olesya';
  if (entity.profileFrame === 'vladislav') return 'avatar-frame avatar-frame-vladislav';
  if (entity.profileFrame === 'icecream69a') return 'avatar-frame avatar-frame-icecream69a';
  return '';
}

const STORE_FRAME_SYMBOLS = Object.freeze({
  'beer-mugs': ['🍺'],
  'beer-bottles': ['🍾'],
  lights: ['✦', '·', '✧', '·'],
  'premium-smiling-fuck': ['🙂', '✧', '🖕', '✧'],
  'middle-finger': ['🙂', '✧', '🖕', '✧']
});

function rewardFrameDefinition(code) {
  const frames = {
    'halloween-pumpkin': 'pumpkin',
    'infernal-warden': 'ember',
    'frost-tyrant': 'frost',
    'eclipse-sovereign': 'sovereign',
    'creator-violet': 'creator',
    'visit-aurora': 'creator',
    'visit-frost': 'hat'
  };
  return Object.prototype.hasOwnProperty.call(frames, code) ? frames[code] : null;
}

// Polar texture mesh: neighbouring vertices share the same deformation, so the
// diamond texture bends continuously instead of moving rigid PNG slices.
function creatorDragonPoint(angle, radius, seconds) {
  const along = Math.max(0, Math.min(1, (angle + Math.PI / 2) / Math.PI));
  const amplitude = .008 + .024 * along;
  // sin(k*s - w*t): constant-phase crests travel from head (s=0) to tail (s=1).
  const wave = amplitude * Math.sin(2 * Math.PI * (2 * along - seconds / 2.8));
  const bentRadius = radius + wave;
  // Negative orbit: the upper head leads, with the neck/body/tail trailing clockwise.
  const orbit = -2 * Math.PI * seconds / 18;
  return { x: .5 + bentRadius * Math.cos(angle + orbit),
    y: .5 + bentRadius * Math.sin(angle + orbit) };
}

// Correct the backwards-facing source head around its neck joint. The smooth
// join preserves the original diamond texture and connects to the unflipped body.
function creatorDragonTexturePoint(x, y, seconds) {
  const blend=Math.max(0,Math.min(1,(.255-y)/.055));
  const weight=blend*blend*(3-2*blend);
  const mx=x+(1.30-2*x)*weight, my=y+.03*weight;
  return creatorDragonPoint(Math.atan2(my-.5,mx-.5),Math.hypot(mx-.5,my-.5),seconds);
}

function creatorDragonHtml() {
  // Runs after synchronous innerHTML insertion, also covering inline leaderboard/preview avatars.
  if (typeof queueMicrotask === 'function') queueMicrotask(startCreatorDragonAnimation);
  return '<span class="creator-dragon-orbit"><canvas class="creator-dragon-mesh" width="576" height="576"></canvas></span>';
}

function startCreatorDragonAnimation() {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return;
  let runtime = startCreatorDragonAnimation.runtime;
  if (!runtime) {
    const image = new Image();
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const buffer = document.createElement('canvas');
    // A rotating square texture extends beyond its original bounds. Keep a
    // 96px transparent guard on each side, without changing the flight scale.
    buffer.width = buffer.height = 576;
    runtime = { image, media, buffer, targets: new Set(), visible: new Set(), raf: 0, last: -Infinity };
    startCreatorDragonAnimation.runtime = runtime;
    const wake = () => {
      if (!runtime.raf && !document.hidden && !media.matches && image.complete && image.naturalWidth && runtime.visible.size) {
        runtime.raf = requestAnimationFrame(tick);
      }
    };
    const stop = () => { cancelAnimationFrame(runtime.raf); runtime.raf = 0; };
    const triangle = (ctx, src, dst) => {
      const [a,b,c] = src, [p,q,r] = dst;
      const det = (b.x-a.x)*(c.y-a.y)-(c.x-a.x)*(b.y-a.y);
      if (Math.abs(det) < 1e-8) return;
      const ax=((q.x-p.x)*(c.y-a.y)-(r.x-p.x)*(b.y-a.y))/det;
      const bx=((r.x-p.x)*(b.x-a.x)-(q.x-p.x)*(c.x-a.x))/det;
      const ay=((q.y-p.y)*(c.y-a.y)-(r.y-p.y)*(b.y-a.y))/det;
      const by=((r.y-p.y)*(b.x-a.x)-(q.y-p.y)*(c.x-a.x))/det;
      ctx.save(); ctx.beginPath(); ctx.moveTo(p.x,p.y); ctx.lineTo(q.x,q.y); ctx.lineTo(r.x,r.y); ctx.closePath(); ctx.clip();
      ctx.setTransform(ax,ay,bx,by,p.x-ax*a.x-bx*a.y,p.y-ay*a.x-by*a.y);
      ctx.drawImage(image,0,0,384,384); ctx.restore();
    };
    // Source and destination coordinates are in the same square texture space.
    const vertices = [];
    const sectors = 72, rings = 5;
    for (let i=0;i<=sectors;i++) {
      const angle = (-115 + 230*i/sectors)*Math.PI/180;
      vertices.push(Array.from({length:rings+1},(_,j)=>{
        const radius = .18 + .59*j/rings;
        return {angle,radius,x:(.5+radius*Math.cos(angle))*384,y:(.5+radius*Math.sin(angle))*384};
      }));
    }
    function paint(seconds) {
      const ctx = buffer.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0,0,576,576);
      const bent=vertices.map(row=>row.map(v=>{
        const p=creatorDragonTexturePoint(v.x/384,v.y/384,seconds);
        return {x:p.x*384+96,y:p.y*384+96};
      }));
      for(let i=0;i<sectors;i++) for(let j=0;j<rings;j++) {
        triangle(ctx,[vertices[i][j],vertices[i+1][j],vertices[i+1][j+1]],[bent[i][j],bent[i+1][j],bent[i+1][j+1]]);
        triangle(ctx,[vertices[i][j],vertices[i+1][j+1],vertices[i][j+1]],[bent[i][j],bent[i+1][j+1],bent[i][j+1]]);
      }
      for(const target of runtime.visible) {
        const out=target.getContext('2d');
        if (!out) continue;
        out.clearRect(0,0,576,576); out.drawImage(buffer,0,0);
        target.parentElement.classList.add('creator-dragon-ready');
      }
    }
    function tick(ms) {
      runtime.raf=0;
      for(const target of runtime.targets) if(!target.isConnected) {
        runtime.targets.delete(target); runtime.visible.delete(target); runtime.observer?.unobserve(target);
      }
      if(document.hidden || media.matches || !runtime.visible.size) return;
      if(ms-runtime.last>=1000/30) { paint(ms/1000); runtime.last=ms; }
      wake();
    }
    if (typeof IntersectionObserver === 'function') {
      runtime.observer = new IntersectionObserver(entries=>{
        for(const entry of entries) entry.isIntersecting ? runtime.visible.add(entry.target) : runtime.visible.delete(entry.target);
        wake();
      });
    }
    runtime.wake=wake;
    const motionChange=()=>{
      stop();
      for(const target of runtime.targets) target.parentElement?.classList.remove('creator-dragon-ready');
      wake();
    };
    if (media.addEventListener) media.addEventListener('change', motionChange);
    else media.addListener?.(motionChange);
    document.addEventListener('visibilitychange',()=>{ document.hidden ? stop() : wake(); });
    image.onload=wake;
    image.src='/assets/frames/creator-diamond-dragon.png';
  }
  // Prune on insertion too: reduced-motion mode has no RAF to do the cleanup.
  for(const target of runtime.targets) if(!target.isConnected) {
    runtime.targets.delete(target); runtime.visible.delete(target); runtime.observer?.unobserve(target);
  }
  for(const target of document.querySelectorAll('.creator-dragon-mesh')) if(!runtime.targets.has(target)) {
    runtime.targets.add(target);
    if(runtime.observer) runtime.observer.observe(target);
    else if(target.getClientRects().length) runtime.visible.add(target);
  }
  runtime.wake();
}

function avatarOrbitHtml(entity = {}) {
  if (Object.hasOwn(STORE_FRAME_SYMBOLS, entity.profileFrame)) {
    const symbols = STORE_FRAME_SYMBOLS[entity.profileFrame];
    return `<span class="store-frame-ring" aria-hidden="true">${Array.from({ length: 8 }, (_, index) => {
      const angle = index * Math.PI / 4;
      const x = 50 + 45 * Math.cos(angle);
      const y = 50 + 45 * Math.sin(angle);
      return `<i style="left:${x.toFixed(1)}%;top:${y.toFixed(1)}%">${symbols[index % symbols.length]}</i>`;
    }).join('')}</span>`;
  }
  const reward = rewardFrameDefinition(entity.profileFrame);
  if (reward === 'hat') {
    return `<span class="reward-frame-shell reward-frame-hat" aria-hidden="true">
      <svg viewBox="0 0 110 86" fill="none">
        <path d="M6 57Q31 -3 66 6Q88 9 99 53L88 58L72 39L75 64Z" fill="#aa0620"/>
        <path d="M10 54Q40 -5 69 8Q79 11 84 21Q57 5 64 58Z" fill="#ed1633"/>
        <path d="M19 48Q40 9 64 10Q41 16 32 45Z" fill="#ff5861"/>
        <path d="M70 47Q64 18 78 23L73 33L89 53Z" fill="#800922"/>
        <circle cx="95" cy="58" r="13" fill="#d4e4fa"/><circle cx="94" cy="55" r="11" fill="white"/>
        <path d="M9 49Q41 38 73 54Q84 60 76 74Q73 80 66 76Q39 63 10 71Q-3 72 3 55Z" fill="#d6e5fa"/>
        <path d="M7 49Q40 37 74 53Q83 58 76 69Q46 54 4 65Q0 57 7 49Z" fill="#fff"/>
      </svg></span>`;
  }
  if (reward) {
    const particles = reward === 'pumpkin' ? '' : Array.from({ length: 12 }, (_, index) => {
      const angle = index * Math.PI / 6;
      return `<i class="reward-frame-particle" style="--spark-x:${(50 + 43 * Math.cos(angle)).toFixed(2)}%;--spark-y:${(50 + 43 * Math.sin(angle)).toFixed(2)}%;--spark-delay:${(-index * .43).toFixed(2)}s"></i>`;
    }).join('');
    return `<span class="reward-frame-shell reward-frame-${reward}" aria-hidden="true"><span class="reward-frame-base"></span><span class="reward-frame-light"></span>${particles}${reward === 'creator' ? creatorDragonHtml() : ''}</span>`;
  }
  if (entity.profileFrame === 'gold-bars') {
    return '<span class="gold-orbital-base" aria-hidden="true"></span>'
      + '<span class="avatar-orbit gold-bars-orbit" aria-hidden="true">'
      + Array.from({ length: 6 }, (_, index) => '<i style="--bar-angle:' + (index * 60) + 'deg"><span class="gold-ingot"></span></i>').join('')
      + '</span>';
  }
  if (entity.profileFrame === 'money') {
    return `<span class="avatar-orbit money-orbit" aria-hidden="true">${Array.from({ length: 8 }, (_, index) => `<i style="--orbit-index:${index}">$</i>`).join('')}</span>`;
  }
  if (entity.profileFrame === 'anna') {
    const symbols = [
      '<span class="anna-18">18</span>', '<span class="anna-heart">💔</span>', '<span class="anna-whip">➰</span>', '<span class="anna-cash">$</span>',
      '<span class="anna-18">18</span>', '<span class="anna-heart">💔</span>', '<span class="anna-whip">➰</span>', '<span class="anna-cash">$</span>'
    ];
    return `<span class="avatar-orbit anna-orbit" aria-hidden="true">${symbols.map((symbol, index) => `<i style="--orbit-index:${index}">${symbol}</i>`).join('')}</span>`;
  }
  if (entity.profileFrame === 'olesya') {
    const hearts = ['♥','♡','❤','♥','♡','❤','♥','♡','❤','♥','♡','❤'];
    return `<span class="avatar-orbit olesya-orbit" aria-hidden="true">${hearts.map((heart, index) => `<i style="--orbit-index:${index}"><span>${heart}</span></i>`).join('')}</span>`;
  }
  if (entity.profileFrame === 'vladislav') {
    const poops = Array.from({ length: 12 }, () => '💩');
    return '<span class="avatar-orbit vladislav-orbit" aria-hidden="true">' + poops.map((poop, index) => '<i style="--orbit-index:' + index + ';--counter-angle:' + (-index * 30) + 'deg"><span>' + poop + '</span></i>').join('') + '</span>';
  }
  if (entity.profileFrame === 'icecream69a') {
    const symbols = Array.from({ length: 12 }, (_, index) => index % 2 === 0 ? '🔞' : '😈');
    return '<span class="avatar-orbit icecream69a-orbit" aria-hidden="true">'
      + symbols.map((symbol, index) => '<i style="--orbit-index:' + index + ';--counter-angle:' + (-index * 30) + 'deg"><span>' + symbol + '</span></i>').join('')
      + '</span>';
  }
  return '';
}

function avatarInlineHtml(entity = {}, className = 'avatar', respectPrivacy = false) {
  const visible = !respectPrivacy || entity.showAvatar !== false;
  const fallback = visible ? avatarFallback(entity) : '•';
  const src = visible ? avatarAssetUrl(entity) : '';
  return `<span class="${className} avatar-render ${avatarFrameClass(entity)}"><span class="avatar-fallback">${escapeHtml(fallback)}</span>${src ? `<img src="${escapeHtml(src)}" alt="" loading="lazy" onerror="this.remove()">` : ''}${avatarOrbitHtml(entity)}</span>`;
}

function renderAvatarInto(element, entity = {}, respectPrivacy = false) {
  if (!element) return;
  element.classList.toggle('has-reward-frame', Boolean(rewardFrameDefinition(entity.profileFrame) || Object.hasOwn(STORE_FRAME_SYMBOLS, entity.profileFrame)));
  element.classList.toggle('has-gold-bars-frame', entity.profileFrame === 'gold-bars');
  element.classList.toggle('has-money-frame', entity.profileFrame === 'money');
  element.classList.toggle('has-anna-frame', entity.profileFrame === 'anna');
  element.classList.toggle('has-olesya-frame', entity.profileFrame === 'olesya');
  element.classList.toggle('has-vladislav-frame', entity.profileFrame === 'vladislav');
  element.classList.toggle('has-icecream69a-frame', entity.profileFrame === 'icecream69a');
  element.innerHTML = avatarInlineHtml(entity, 'avatar-render-inner', respectPrivacy);
}

function profileDraftFromCurrent() {
  const profile = state.profile || {};
  return {
    avatarSource: profile.avatarSource || 'preset_male',
    avatarKey: profile.avatarKey || null,
    profileFrame: profile.profileFrame || 'none',
    ageGroup: profile.ageGroup || '',
    privacy: {
      publicProfile: profile.privacy?.publicProfile !== false,
      showName: profile.privacy?.showName !== false,
      showAvatar: profile.privacy?.showAvatar !== false,
      showMonthlySpend: profile.privacy?.showMonthlySpend !== false,
      showStats: profile.privacy?.showStats !== false
    }
  };
}

function selectedAvatarPreview() {
  return {
    firstName: state.profile?.firstName || 'П',
    photoUrl: state.profile?.photoUrl || null,
    avatarSource: state.profileDraft?.avatarSource || 'preset_male',
    avatarKey: state.profileDraft?.avatarKey || null,
    profileFrame: state.profileDraft?.profileFrame || state.profile?.profileFrame || 'none'
  };
}

function renderAnimalPicker() {
  const grid = $('#animalAvatarGrid');
  if (!grid) return;
  grid.innerHTML = AVATAR_OPTIONS.map((item) => `<button type="button" class="animal-avatar-choice ${state.profileDraft?.avatarKey === item.key ? 'active' : ''}" data-animal-avatar="${item.key}">
    <img src="/assets/avatars/${item.key}.webp?v=12.2" alt="${escapeHtml(item.name)}"><small>${escapeHtml(item.name)}</small>
  </button>`).join('');
  grid.querySelectorAll('[data-animal-avatar]').forEach((button) => button.addEventListener('click', () => {
    state.profileDraft.avatarSource = 'animal';
    state.profileDraft.avatarKey = button.dataset.animalAvatar;
    if (!state.profile?.onboardingComplete) state.profileDraft.privacy.showAvatar = true;
    closeModal('animalPickerModal');
    renderProfileSetup();
  }));
}

function renderProfileSetup(step = state.profileSetupStep || 1) {
  state.profileSetupStep = step;
  if (!state.profileDraft) state.profileDraft = profileDraftFromCurrent();
  $('#profileSetupStepAvatar')?.classList.toggle('hidden', step !== 1);
  $('#profileSetupStepPrivacy')?.classList.toggle('hidden', step !== 2);
  $('#profileSetupBack')?.classList.toggle('hidden', step !== 2);
  const close = $('#profileSetupClose');
  if (close) close.classList.remove('hidden');

  $$('#profileSetupModal [data-avatar-source]').forEach((button) => {
    const source = button.dataset.avatarSource;
    const selected = state.profileDraft.avatarSource === source;
    button.classList.toggle('active', selected);
    if (source === 'telegram') {
      const hasPlatformPhoto = Boolean(state.profile?.photoUrl);
      button.disabled = !hasPlatformPhoto && !IS_VK;
      const small = button.querySelector('small');
      if (small) {
        small.textContent = hasPlatformPhoto
          ? `Фото из профиля ${PLATFORM_NAME}`
          : IS_VK
            ? 'Нажмите, чтобы загрузить фото VK'
            : `В ${PLATFORM_NAME} нет фото`;
      }
    }
  });
  $('#openAnimalPicker')?.classList.toggle('active', state.profileDraft.avatarSource === 'animal');
  const telegramPreview = $('#telegramAvatarPreview');
  if (telegramPreview) {
    if (state.profile?.photoUrl) renderAvatarInto(telegramPreview, { ...state.profile, avatarSource: 'telegram' });
    else telegramPreview.textContent = IS_VK ? 'V' : 'T';
  }
  renderAvatarInto($('#profileSetupPreview'), selectedAvatarPreview());
  const frameOptions = $('#profileFrameOptions');
  if (frameOptions) {
    const availableFrames = Array.isArray(state.profile?.availableFrames) && state.profile.availableFrames.length
      ? state.profile.availableFrames
      : [{ code: state.profile?.profileFrame || 'none', title: 'Текущая рамка' }];
    frameOptions.innerHTML = availableFrames.map((frame) => `<button type="button" class="profile-frame-choice ${state.profileDraft.profileFrame === frame.code ? 'active' : ''}" data-profile-frame="${escapeHtml(frame.code)}"><span class="frame-choice-preview ${frame.code !== 'none' ? `avatar-frame-${escapeHtml(frame.code)}` : ''}">${frame.code === 'none' ? '—' : '◆'}</span><b>${escapeHtml(frame.title)}</b></button>`).join('');
    frameOptions.querySelectorAll('[data-profile-frame]').forEach((button) => button.addEventListener('click', () => {
      state.profileDraft.profileFrame = button.dataset.profileFrame || 'none';
      renderProfileSetup();
    }));
  }
  const selectedText = $('#profileSetupSelectedText');
  if (selectedText) {
    const source = state.profileDraft.avatarSource;
    selectedText.textContent = source === 'telegram' ? `Фото ${PLATFORM_NAME}` : source === 'preset_female' ? 'Женский силуэт' : source === 'animal' ? 'Аватар из коллекции' : 'Мужской силуэт';
  }
  $$('#profileAgeOptions [data-age]').forEach((button) => button.classList.toggle('active', button.dataset.age === (state.profileDraft.ageGroup || '')));
  const privacy = state.profileDraft.privacy;
  if ($('#privacyPublicProfile')) $('#privacyPublicProfile').checked = privacy.publicProfile;
  if ($('#privacyShowName')) $('#privacyShowName').checked = privacy.showName;
  if ($('#privacyShowAvatar')) $('#privacyShowAvatar').checked = privacy.showAvatar;
  if ($('#privacyShowSpend')) $('#privacyShowSpend').checked = privacy.showMonthlySpend;
  if ($('#privacyShowStats')) $('#privacyShowStats').checked = privacy.showStats;
}

function openProfileSetup(step = 1) {
  state.profileDraft = profileDraftFromCurrent();
  renderProfileSetup(step);
  renderAnimalPicker();
  openModal('profileSetupModal');
}

function syncPrivacyDraft() {
  if (!state.profileDraft) state.profileDraft = profileDraftFromCurrent();
  state.profileDraft.privacy = {
    publicProfile: Boolean($('#privacyPublicProfile')?.checked),
    showName: Boolean($('#privacyShowName')?.checked),
    showAvatar: Boolean($('#privacyShowAvatar')?.checked),
    showMonthlySpend: Boolean($('#privacyShowSpend')?.checked),
    showStats: Boolean($('#privacyShowStats')?.checked)
  };
}

async function saveProfileSettings() {
  syncPrivacyDraft();
  const button = $('#saveProfileSettings');
  if (button) button.disabled = true;
  try {
    const data = await api('/api/me/profile', { method: 'PUT', body: JSON.stringify(state.profileDraft) });
    state.profile = data.profile;
    state.profileDraft = null;
    closeModal('profileSetupModal');
    renderProfile();
    await loadLeaderboard();
    toast('Профиль сохранён');
  } finally {
    if (button) button.disabled = false;
  }
}


function enhanceDom() {
  const topbar = $('.topbar');
  if (topbar) {
    const brandBlock = topbar.firstElementChild;
    if (brandBlock) {
      brandBlock.classList.add('brand-lockup');
      const title = $('#brandTitle');
      if (title && !title.parentElement.classList.contains('brand-line')) {
        const line = document.createElement('div');
        line.className = 'brand-line';
        title.before(line);
        line.append(title);
        // Public release: no beta/test badge in the interface.
      }
    }
  }
  if (topbar && !$('#networkBadge')) {
    const actions = document.createElement('div');
    actions.className = 'topbar-actions';
    actions.innerHTML = '<span class="network-badge" id="networkBadge"><i></i><span>онлайн</span></span>';
    const refresh = $('#refreshButton');
    if (refresh) actions.append(refresh);
    topbar.append(actions);
  }

  const heroCard = $('.hero-card');
  if (heroCard && !heroCard.querySelector('.hero-glow')) heroCard.insertAdjacentHTML('afterbegin', '<div class="hero-glow" aria-hidden="true"></div>');

  const progress = $('.hero-card .progress');
  if (progress && !$('#nextRewardText')) {
    const insights = document.createElement('div');
    insights.className = 'hero-insights';
    insights.innerHTML = '<div><span>Начисление</span><strong id="bonusPercentMirror">—</strong></div><div><span>До нового статуса</span><strong id="nextRewardText">—</strong></div>';
    progress.after(insights);
  }

  const hero = $('.hero-card');
  if (IS_VK && hero && !$('.client-tip')) {
    const tip = document.createElement('div');
    tip.className = 'client-tip';
    tip.innerHTML = '<span class="client-tip-icon">⌗</span><div><b>Один личный код</b><small>Не отправляйте QR посторонним.</small></div>';
    hero.after(tip);
  }

  const scan = $('#scanClient');
  if (scan && !$('#manualCodeButton')) {
    const manual = document.createElement('button');
    manual.id = 'manualCodeButton';
    manual.type = 'button';
    manual.className = 'secondary full manual-code-button';
    manual.textContent = 'Ввести короткий код';
    scan.after(manual);
  }

  const foundMeta = $('#foundMeta');
  if (foundMeta && !$('#foundCode')) {
    const code = document.createElement('small');
    code.id = 'foundCode';
    code.className = 'found-code';
    foundMeta.after(code);
  }

  const createSaleButton = $('#createSale');
  if (createSaleButton && !$('#operationResult')) {
    const result = document.createElement('div');
    result.id = 'operationResult';
    result.className = 'operation-result hidden';
    createSaleButton.before(result);
  }

  const staffCards = $$('[data-screen="staff"] .card');
  staffCards.forEach((card, index) => {
    card.classList.add('staff-step');
    const heading = card.querySelector(':scope > h3');
    if (heading && !heading.parentElement.classList.contains('step-heading')) {
      const raw = heading.textContent.replace(/^\d+\.\s*/, '');
      const descriptions = ['Введите полную сумму покупки', 'Сканируйте QR или введите код', 'Выберите начисление или списание'];
      const wrap = document.createElement('div');
      wrap.className = 'step-heading';
      wrap.innerHTML = `<span>${index + 1}</span><div><h3>${raw}</h3><small>${descriptions[index] || ''}</small></div>`;
      heading.replaceWith(wrap);
    }
  });
  $$('.mode').forEach((button) => {
    const label = button.textContent.trim();
    if (!button.querySelector('b')) button.innerHTML = `<b>${label}</b><small>${label === 'Списание' ? 'Сразу уменьшает баланс' : 'Начисляет бонусы за чек'}</small>`;
  });
  $('#createSale')?.classList.add('operation-button');

  const waitBox = $('#waitBox');
  if (waitBox) waitBox.classList.add('hidden');
  const redeemHint = $('#redeemHint');
  if (redeemHint) redeemHint.textContent = 'Списание проводится сразу после нажатия сотрудником';

  const metrics = $$('.metric-grid .metric');
  if (metrics.length >= 4 && !$('#metricSuspicious')) {
    metrics[3].classList.add('metric-alert');
    metrics[3].innerHTML = '<span>На проверке</span><strong id="metricSuspicious">0</strong><small>операций свыше 3 000 ₽</small>';
  }

  const qrSheet = $('#qrModal .qr-sheet');
  if (qrSheet && !$('#copyQrCode')) {
    const title = qrSheet.querySelector('h2');
    if (title) title.textContent = 'Личная бонусная карта';
    const qrParagraph = qrSheet.querySelector('p');
    if (qrParagraph) qrParagraph.innerHTML = 'Покажите QR сотруднику перед оплатой.';
    const copy = document.createElement('button');
    copy.id = 'copyQrCode';
    copy.type = 'button';
    copy.className = 'secondary full copy-code copy-code-button';
    copy.textContent = 'Скопировать короткий код';
    const qrImage = $('#qrImage');
    if (qrImage && !qrImage.parentElement.classList.contains('qr-frame')) {
      const frame = document.createElement('div');
      frame.className = 'qr-frame';
      qrImage.before(frame);
      frame.append(qrImage);
    }
    const token = $('#qrToken');
    if (token) token.after(copy);
    const warning = document.createElement('p');
    warning.className = 'qr-warning';
    warning.textContent = 'Передача QR или скриншота даёт доступ к вашему бонусному счёту.';
    qrSheet.append(warning);
  }

  const help = $('#helpModal');
  if (help) {
    help.innerHTML = help.innerHTML
      .replace('подтвердите запрос в приложении, если подтверждение включено в текущей версии', 'сообщите сумму списания сотруднику — бонусы списываются сразу')
      .replace('Если в текущей версии включено подтверждение, клиент получает запрос и завершает списание в приложении. При отказе или истечении времени операция не проводится.', 'После сканирования QR сотрудник указывает сумму бонусов и проводит списание сразу. Результат сохраняется в истории операций.')
      .replace('Если QR не читается, обновите экран и попробуйте снова.', 'QR является постоянным. Если он не читается, сотрудник может ввести короткий код вручную.')
      .replace('Редакция правил: 08.08.2026', 'Редакция правил: 08.08.2026');
  }

  const pending = $('#pendingModal');
  if (pending) pending.remove();

  if (!$('#consentModal')) {
    document.body.insertAdjacentHTML('beforeend', `<div class="modal consent-modal" id="consentModal" aria-hidden="true">
      <div class="modal-sheet consent-sheet">
        <span class="consent-mark">П</span>
        <span class="muted"></span>
        <h2>Добро пожаловать в «Пивник»</h2>
        <p>Продолжая, вы принимаете правила бонусной программы и условия обработки данных для работы приложения.</p>
        <button class="text-btn consent-link" id="openTermsFromConsent" type="button">Открыть справку и правила</button>
        <button class="primary full" id="acceptTerms" type="button">Принять и продолжить</button>
      </div>
    </div>`);
  }


  const profileAvatar = $('#profileAvatar');
  if (profileAvatar) {
    profileAvatar.setAttribute('role', 'button');
    profileAvatar.setAttribute('tabindex', '0');
    profileAvatar.setAttribute('aria-label', 'Настроить профиль и аватар');
  }
  const heroActions = $('.hero-actions');
  if (heroActions && !$('#openProfileSettings')) {
    heroActions.insertAdjacentHTML('afterend', '<button class="profile-settings-link" id="openProfileSettings" type="button">Настройки профиля</button>');
  }

  if (!$('#profileSetupModal')) {
    document.body.insertAdjacentHTML('beforeend', `<div class="modal consent-modal profile-setup-modal" id="profileSetupModal" aria-hidden="true">
      <div class="modal-sheet tall-sheet profile-setup-sheet">
        <button class="close" id="profileSetupClose" type="button">×</button>
        <button class="profile-back hidden" id="profileSetupBack" type="button">← Назад</button>
        <section id="profileSetupStepAvatar">
          <span class="muted">Настройки профиля</span>
          <h2>Аватар и оформление</h2>
          <p class="help-intro">Выберите аватар, доступную рамку и возрастную группу. Всё можно изменить позже.</p>
          <div class="primary-avatar-grid">
            <button class="primary-avatar-choice" data-avatar-source="preset_male" type="button"><img src="/assets/avatars/preset-male.webp" alt="Мужской аватар"><b>Мужской</b></button>
            <button class="primary-avatar-choice" data-avatar-source="preset_female" type="button"><img src="/assets/avatars/preset-female.webp" alt="Женский аватар"><b>Женский</b></button>
          </div>
          <div class="secondary-avatar-grid">
            <button class="secondary-avatar-choice" data-avatar-source="telegram" type="button"><span class="telegram-avatar-preview" id="telegramAvatarPreview">${IS_VK ? 'V' : 'T'}</span><span><b>Фото ${PLATFORM_NAME}</b><small>Фото из профиля ${PLATFORM_NAME}</small></span></button>
            <button class="secondary-avatar-choice" id="openAnimalPicker" type="button"><img src="/assets/avatars/01-panda.webp" alt="Коллекция аватаров"><span><b>Выбрать аватар</b><small>Животные и мифические существа</small></span></button>
          </div>
          <div class="selected-avatar-line"><span id="profileSetupPreview"></span><div><small>Выбрано</small><b id="profileSetupSelectedText">Мужской силуэт</b></div></div>
          <div class="profile-frame-block">
            <h3>Рамка профиля</h3>
            <div class="profile-frame-options" id="profileFrameOptions"></div>
            <p class="privacy-note">Здесь показываются только рамки, доступные вашему аккаунту. Новые рамки приобретаются в магазине.</p>
          </div>
          <div class="profile-age-block">
            <h3>Возрастная группа <small>по желанию</small></h3>
            <div class="age-option-grid" id="profileAgeOptions">
              <button type="button" data-age="">Не указывать</button><button type="button" data-age="18-24">18–24</button><button type="button" data-age="25-34">25–34</button><button type="button" data-age="35-44">35–44</button><button type="button" data-age="45-54">45–54</button><button type="button" data-age="55+">55+</button>
            </div>
            <p class="privacy-note">Возраст нужен только для внутренней статистики бара и не будет указан в профиле.</p>
          </div>
          <button class="primary full" id="profileSetupNext" type="button">Продолжить</button>
        </section>
        <section class="hidden" id="profileSetupStepPrivacy">
          <span class="muted">Настройки профиля</span>
          <h2>Конфиденциальность</h2>
          <p class="help-intro">Можно оставить в рейтинге только сумму, скрыв имя и аватар, либо запретить открывать подробный профиль.</p>
          <div class="privacy-switches">
            <label><span><b>Публичный профиль</b><small>Другие смогут открыть статистику и достижения</small></span><input id="privacyPublicProfile" type="checkbox" checked></label>
            <label><span><b>Показывать имя</b><small>В рейтинге и публичном профиле</small></span><input id="privacyShowName" type="checkbox" checked></label>
            <label><span><b>Показывать аватар</b><small>Фото ${PLATFORM_NAME} или выбранный аватар</small></span><input id="privacyShowAvatar" type="checkbox" checked></label>
            <label><span><b>Показывать сумму</b><small>Сумма покупок за месяц в таблице лидеров</small></span><input id="privacyShowSpend" type="checkbox" checked></label>
            <label><span><b>Показывать статистику</b><small>Посещения, бонусы и будущие достижения</small></span><input id="privacyShowStats" type="checkbox" checked></label>
          </div>
          <p class="privacy-note">Владелец и сотрудники видят служебные данные, необходимые для начисления и списания бонусов.</p>
          <button class="primary full" id="saveProfileSettings" type="button">Сохранить профиль</button>
        </section>
      </div>
    </div>
    <div class="modal" id="animalPickerModal" aria-hidden="true">
      <div class="modal-sheet tall-sheet animal-picker-sheet">
        <button class="close" data-close="animalPickerModal">×</button>
        <span class="muted">Бесплатная коллекция</span>
        <h2>Выберите аватар</h2>
        <div class="animal-avatar-grid" id="animalAvatarGrid"></div>
      </div>
    </div>`);
  }
}

enhanceDom();

function requestId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const WHEEL_VISUAL_SECTORS = (() => {
  // Clockwise centers measured from the approved artwork. The pictured "2 б"
  // is not a server prize and deliberately has no landing target.
  const pictured = [
    'annual-beer', 'beer-glass', 'bonus-100', 'bonus-5', 'bonus-50',
    'beer-glass', 'bonus-10', 'bonus-20', 'bonus-5', null,
    'beer-glass', 'bonus-100', 'bonus-5', 'beer-glass', 'bonus-50',
    'bonus-10', 'bonus-5', 'bonus-20', 'beer-glass', 'bonus-50'
  ];
  return pictured.map((code, index) => ({ code, center: index * 18 }))
    .filter((sector) => sector.code);
})();

function renderWheelArtwork() {
  if (state.wheel.artworkReady) return;
  // The approved image is an actual rotating <img>; there is no SVG overlay.
  state.wheel.artworkReady = true;
}

function wheelDurationLabel(ms) {
  const seconds = Math.max(0, Math.ceil(Number(ms || 0) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  return [hours, minutes, rest].map((value) => String(value).padStart(2, '0')).join(':');
}

function wheelHoursLabel(hours) {
  const value = Number(hours) > 0 ? Number(hours) : 24;
  const lastTwo = value % 100;
  const last = value % 10;
  const word = lastTwo >= 11 && lastTwo <= 14 ? 'часов' : last === 1 ? 'час' : last >= 2 && last <= 4 ? 'часа' : 'часов';
  return `${value} ${word}`;
}

function effectiveWheelStatus() {
  const current = state.wheel.status;
  if (!current) return null;
  if (!current.freeAvailable && current.nextFreeAt && Date.now() >= new Date(current.nextFreeAt).getTime()) {
    return { ...current, freeAvailable: true, remainingMs: 0 };
  }
  return current;
}

function renderWheelStatus() {
  const current = effectiveWheelStatus();
  const button = $('#wheelSpinButton');
  const availability = $('#wheelAvailability');
  const nextFreeHint = $('#wheelNextFreeHint');
  const balanceHint = $('#wheelBalanceHint');
  const homeStatus = $('#homeWheelStatus');
  const homeEntry = $('#openWheelButton');
  const pending = pendingWheelRequest();
  if (homeEntry?.dataset) {
    homeEntry.dataset.freeSpin = String(state.wheel.status?.freeAvailable === true && !pending);
  }
  if (!button || !availability || !nextFreeHint || !balanceHint) return;

  if (pending) {
    button.textContent = state.wheel.busy ? 'Проверяем результат…' : 'Проверить результат';
    button.disabled = state.wheel.busy;
    availability.textContent = 'Результат предыдущего вращения ещё не подтверждён.';
    nextFreeHint.textContent = 'Повторная проверка использует то же вращение.';
    balanceHint.textContent = 'Новое вращение станет доступно после проверки.';
    if (homeStatus) homeStatus.textContent = current && !current.freeAvailable && current.nextFreeAt
      ? wheelDurationLabel(new Date(current.nextFreeAt).getTime() - Date.now())
      : '';
    return;
  }

  if (!current) {
    if (homeStatus) homeStatus.textContent = '';
    button.textContent = 'Проверяем доступность…';
    button.disabled = true;
    availability.textContent = 'Синхронизируем время последнего вращения.';
    nextFreeHint.textContent = 'Проверяем время следующего бесплатного вращения.';
    balanceHint.textContent = `Баланс: ${state.profile?.unlimitedBonus ? '∞' : fmt(state.profile?.balance || 0)} бонусов`;
    return;
  }

  const free = current.freeAvailable;
  const paidCost = Number(current.nextPaidCost || 50);
  const canSpin = free || current.canAffordPaid;
  button.textContent = state.wheel.busy
    ? 'Колесо вращается…'
    : free
      ? 'Крутить бесплатно'
      : `Крутить ещё раз — ${paidCost} бонусов`;
  button.disabled = state.wheel.busy || !canSpin;
  const remaining = current.nextFreeAt
    ? Math.max(0, new Date(current.nextFreeAt).getTime() - Date.now())
    : 0;
  availability.textContent = free
    ? 'Бесплатное вращение доступно'
    : `Дополнительное вращение — ${paidCost} бонусов`;
  nextFreeHint.textContent = free
    ? `Следующее бесплатное вращение — через ${wheelHoursLabel(current.freeIntervalHours)} после этого.`
    : `Следующее бесплатное вращение — через ${wheelDurationLabel(remaining)}.`;
  balanceHint.textContent = current.unlimitedBonus
    ? 'Баланс: ∞ бонусов'
    : canSpin
      ? `Баланс: ${fmt(current.balance)} бонусов`
      : `На балансе ${fmt(current.balance)} · для вращения нужно ${paidCost}`;
  if (homeStatus) {
    homeStatus.textContent = free ? 'Доступно' : wheelDurationLabel(remaining);
  }
}

function startWheelCountdown() {
  if (state.wheel.countdownTimer) return;
  state.wheel.countdownTimer = window.setInterval(() => {
    const before = state.wheel.status?.freeAvailable;
    renderWheelStatus();
    const current = effectiveWheelStatus();
    if (!before && current?.freeAvailable && !state.wheel.refreshPending) {
      state.wheel.refreshPending = true;
      loadWheelStatus().finally(() => { state.wheel.refreshPending = false; });
    }
  }, 1000);
}

// The rules show the chances and prices PIVNIK Business set; without a status the printed defaults stay.
function renderWheelRules() {
  const current = state.wheel.status;
  if (!current) return;
  const freeText = $('#wheelRulesFreeText');
  const paidText = $('#wheelRulesPaidText');
  const odds = $('#wheelOddsList');
  if (freeText && current.freeIntervalHours) {
    freeText.textContent = `Первое вращение бесплатно. Следующее бесплатное вращение становится доступно ровно через ${wheelHoursLabel(current.freeIntervalHours)} с момента предыдущего бесплатного вращения.`;
  }
  const first = Number(current.firstPaidCost);
  const later = Number(current.laterPaidCost);
  if (paidText && first > 0 && later > 0) {
    paidText.textContent = first === later
      ? `После бесплатного вращения каждое дополнительное вращение до следующего бесплатного стоит ${fmt(first)} бонусов.`
      : `После бесплатного вращения первое дополнительное вращение стоит ${fmt(first)} бонусов. Все последующие дополнительные вращения до следующего бесплатного вращения стоят по ${fmt(later)} бонусов. Цена выше ${fmt(later)} бонусов не повышается.`;
  }
  const prizes = Array.isArray(current.prizes) ? current.prizes : [];
  if (odds && prizes.length) {
    odds.replaceChildren(...prizes.filter((prize) => prize.annualSupply || Number(prize.chancePercent) > 0).map((prize) => {
      const item = document.createElement('li');
      const title = document.createElement('b');
      title.textContent = prize.title;
      const chance = document.createElement('span');
      const percent = `${Number(prize.chancePercent).toLocaleString('ru-RU', { maximumFractionDigits: 4 })}%`;
      chance.textContent = prize.annualSupply ? `${percent} · 1 из 1 000 000` : percent;
      item.append(title, chance);
      return item;
    }));
  }
}

async function loadWheelStatus() {
  if (!state.token || !state.profile?.termsAccepted) return null;
  const status = await api('/api/wheel/status', { retries: 0, timeoutMs: 7000 });
  state.wheel.status = status;
  renderWheelStatus();
  startWheelCountdown();
  return status;
}

async function loadWheelHistory() {
  const target = $('#wheelHistory');
  if (!target || !state.token || !state.profile?.termsAccepted) return;
  try {
    const data = await api('/api/wheel/history', { retries: 0, timeoutMs: 7000 });
    const spins = Array.isArray(data?.spins) ? data.spins : [];
    if (!spins.length) {
      target.textContent = 'Вращений пока нет.';
      return;
    }
    target.replaceChildren(...spins.map((spin) => {
      const row = document.createElement('div');
      row.className = 'wheel-history-row';
      const description = document.createElement('span');
      description.textContent = spin.kind === 'free' ? 'Бесплатное' : `За ${Number(spin.chargedBonusCost || 0)} бонусов`;
      const date = document.createElement('small');
      const time = new Date(spin.createdAt);
      date.textContent = Number.isNaN(time.getTime()) ? '' : time.toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      description.append(date);
      const prize = document.createElement('strong');
      prize.textContent = wheelPrizeDisplayTitle(spin.prize);
      row.append(description, prize);
      return row;
    }));
  } catch (_) {
    target.textContent = 'Не удалось загрузить историю. Откройте колесо ещё раз.';
  }
}

function visualSectorForPrize(code) {
  const sectorCode = code === 'halloween-ticket' ? 'beer-glass' : code;
  const candidates = WHEEL_VISUAL_SECTORS.filter((sector) => sector.code === sectorCode);
  if (!candidates.length) return WHEEL_VISUAL_SECTORS[0];
  const randomIndex = globalThis.crypto?.getRandomValues
    ? globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % candidates.length
    : Math.floor(Math.random() * candidates.length);
  return candidates[randomIndex];
}

function waitForWheelStop(disk) {
  return new Promise((resolve) => {
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      disk.removeEventListener('transitionend', done);
      resolve();
    };
    disk.addEventListener('transitionend', done, { once: true });
    window.setTimeout(done, 5600);
  });
}

function wheelPrizeDisplayTitle(prize) {
  const titles = {
    'bonus-5': '5 бонусов',
    'bonus-10': '10 бонусов',
    'bonus-20': '20 бонусов',
    'bonus-50': '50 бонусов',
    'bonus-100': '100 бонусов',
    'beer-glass': 'Бокал пива',
    'halloween-ticket': 'Архивный приз',
    'annual-beer': 'Годовой запас пива'
  };
  return titles[String(prize?.code || '')] || 'Приз зачислен';
}

function wheelUserErrorMessage(error) {
  if (error?.status === 401) return 'Сессия истекла. Откройте приложение ещё раз.';
  if (error?.status === 409) return 'Сейчас это вращение недоступно. Проверьте таймер и баланс.';
  if (error?.status === 429) return 'Слишком много попыток. Попробуйте немного позже.';
  if (error?.code === 'TIMEOUT' || error instanceof TypeError) return 'Не удалось получить результат. Проверьте интернет и повторите.';
  return 'Не удалось завершить вращение. Попробуйте ещё раз.';
}

function pendingWheelRequest() {
  let pending = state.wheel.pendingRequest;
  if (!pending) {
    try { pending = JSON.parse(safeStorage.get('pivnik_wheel_pending_request') || 'null'); }
    catch (_) { return null; }
  }
  if (!state.profile?.id || pending?.userId !== String(state.profile.id)
    || !/^[A-Za-z0-9-]{8,100}$/.test(pending?.requestKey || '')) return null;
  state.wheel.pendingRequest = pending;
  return pending;
}

function clearPendingWheelRequest(requestKey) {
  if (pendingWheelRequest()?.requestKey !== requestKey) return;
  state.wheel.pendingRequest = null;
  safeStorage.remove('pivnik_wheel_pending_request');
}

async function spinWheel() {
  if (state.wheel.busy) return;
  const disk = $('#wheelDisk');
  if (!disk) return;
  // Lock before the first await so status loading cannot admit a second click.
  state.wheel.busy = true;
  renderWheelStatus();
  let requestKey;
  try {
    const pending = pendingWheelRequest();
    if (!pending && !state.wheel.status) await loadWheelStatus();
    const current = effectiveWheelStatus();
    if (!pending && !current?.freeAvailable && !current?.canAffordPaid) {
      return toast(`Для вращения нужно ${current?.nextPaidCost || 50} бонусов.`);
    }
    requestKey = pending?.requestKey || requestId();
    state.wheel.pendingRequest = { userId: String(state.profile.id), requestKey };
    // Keep the command across manual retry/reload until its outcome is known.
    // The server checks replay before cooldown/balance, so recovery stays possible
    // even if the original spin spent the user's remaining bonuses.
    safeStorage.set('pivnik_wheel_pending_request', JSON.stringify(state.wheel.pendingRequest));
    const result = $('#wheelResult');
    result?.classList.add('is-visible');
    result?.setAttribute('aria-hidden', 'false');
    $('#wheelResultKicker').textContent = 'Определяем результат на сервере';
    $('#wheelResultTitle').textContent = pending ? 'Проверяем предыдущее вращение…' : 'Колесо набирает ход…';
    const data = await api('/api/wheel/spin', {
      method: 'POST',
      body: JSON.stringify({ requestKey }),
      retries: 1,
      timeoutMs: 9000
    });
    if (!data?.spin?.prize || !data?.status || !data?.account) {
      throw new Error('Не удалось подтвердить результат вращения. Повторите проверку.');
    }
    clearPendingWheelRequest(requestKey);
    const sector = visualSectorForPrize(data.spin?.prize?.code);
    const currentAngle = ((state.wheel.rotation % 360) + 360) % 360;
    const alignment = ((360 - sector.center - currentAngle) % 360 + 360) % 360;
    state.wheel.rotation += 5 * 360 + alignment;
    disk.classList.add('spinning');
    disk.style.transform = `rotate(${state.wheel.rotation}deg)`;
    await waitForWheelStop(disk);
    disk.classList.remove('spinning');

    state.wheel.status = data.status;
    if (state.profile && data.account) {
      state.profile.balance = data.account.balance;
      state.profile.unlimitedBonus = data.account.unlimitedBonus;
      if (state.profile.beer) state.profile.beer.giftLitersBalance = data.account.giftBeerLiters;
      renderProfile();
    }
    $('#wheelResultKicker').textContent = 'Ваш приз';
    $('#wheelResultTitle').textContent = wheelPrizeDisplayTitle(data.spin?.prize);
    loadWheelHistory().catch(() => {});
    $('#wheelRim').classList.add('wheel-win');
    window.setTimeout(() => $('#wheelRim')?.classList.remove('wheel-win'), 900);
    haptic('heavy');
  } catch (error) {
    // These responses are returned before a successful mutation. Auth, transport
    // and 5xx errors can also occur after a prior commit and must keep the key.
    if ([400, 404, 409].includes(error?.status)) clearPendingWheelRequest(requestKey);
    const userMessage = wheelUserErrorMessage(error);
    $('#wheelResultKicker').textContent = pendingWheelRequest() ? 'Результат уточняется' : 'Вращение не выполнено';
    $('#wheelResultTitle').textContent = userMessage;
    await loadWheelStatus().catch(() => {});
    toast(userMessage);
  } finally {
    state.wheel.busy = false;
    renderWheelStatus();
  }
}

function openWheel() {
  renderWheelArtwork();
  switchScreen('wheel');
  loadWheelStatus().catch((error) => toast(error.message));
  loadWheelHistory().catch(() => {});
}

renderWheelArtwork();

async function finishBoot() {
  if (bootCompleted) return;
  bootCompleted = true;
  const elapsed = performance.now() - bootStartedAt;
  if (elapsed < BOOT_MIN_MS) await delay(BOOT_MIN_MS - elapsed);
  $('#bootScreen')?.classList.add('hidden');
  $('#appShell')?.classList.remove('hidden');
  try {
    window.dispatchEvent(new CustomEvent('pivnik:boot-complete'));
  } catch (_) {}
  if (IS_VK) window.__PIVNIK_VK_DIAGNOSTICS__?.emit('VK_BOOT_COMPLETE');
}

function showBootActions(message, { canOpenApp = Boolean(state.profile) } = {}) {
  const diagnostics = IS_VK ? window.__PIVNIK_VK_DIAGNOSTICS__ : null;
  if (diagnostics) message = `${message || 'Не удалось загрузить приложение.'} Код запуска: ${diagnostics.id}`;
  const text = $('#bootText');
  if (text && message) text.textContent = message;
  $('#bootScreen')?.classList.add('error');
  $('#bootActions')?.classList.remove('hidden');
  const lite = $('#bootLite');
  if (lite) lite.textContent = canOpenApp ? 'Открыть приложение' : 'Открыть облегчённо';
}

function clearBootError() {
  $('#bootScreen')?.classList.remove('error');
  $('#bootActions')?.classList.add('hidden');
}

function enableLiteMode() {
  document.documentElement.classList.add('lite-mode');
  const url = new URL(location.href);
  url.searchParams.set('lite', '1');
  history.replaceState(null, '', url);
  if (state.profile) {
    finishBoot();
    toast('Облегчённый режим включён');
  } else {
    location.reload();
  }
}

setTimeout(() => {
  const bootScreen = $('#bootScreen');
  if (!bootScreen || bootScreen.classList.contains('hidden')) return;
  $('#bootText').textContent = 'Почти готово…';
}, BOOT_FAILSAFE_MS / 2);

setTimeout(() => {
  const bootScreen = $('#bootScreen');
  if (!bootScreen || bootScreen.classList.contains('hidden')) return;
  if (state.profile) {
    finishBoot();
    toast('Часть данных продолжает загружаться');
  } else {
    if (IS_VK) window.__PIVNIK_VK_DIAGNOSTICS__?.emit('VK_BOOT_STALLED');
    showBootActions(`Не удалось завершить подключение. Можно повторить без перезапуска ${PLATFORM_NAME}.`);
  }
}, BOOT_FAILSAFE_MS);

function updateNetworkBadge() {
  const badge = $('#networkBadge');
  if (!badge) return;
  const online = navigator.onLine;
  badge.classList.toggle('offline', !online);
  const label = badge.querySelector('span') || badge.lastChild;
  if (label) label.textContent = online ? 'онлайн' : 'нет сети';
}

function toast(text) {
  const element = $('#toast');
  if (!element) return;
  element.textContent = text;
  element.classList.add('show');
  clearTimeout(element._timer);
  element._timer = setTimeout(() => element.classList.remove('show'), 2800);
}

let lastWinterHaptic = -Infinity;
function haptic(type = 'light') {
  if (document.querySelector('#appShell.pivnik-winter:not(.service-mode) .client-screen.active')) {
    const now = performance.now();
    if (type !== 'heavy' || now - lastWinterHaptic < 12000) return;
    lastWinterHaptic = now;
  }
  try { refreshTelegramBridge()?.HapticFeedback?.impactOccurred(type); } catch (_) {}
}

function timeoutError() {
  const error = new Error('Сервер отвечает слишком долго. Проверьте интернет и повторите.');
  error.code = 'TIMEOUT';
  return error;
}

async function fetchWithTimeout(path, options, timeoutMs) {
  const controller = typeof AbortController === 'undefined' ? null : new AbortController();
  let timedOut = false;
  let timer = 0;
  const request = Promise.resolve().then(async () => {
    const response = await fetch(path, {
      ...options,
      ...(controller ? { signal: controller.signal } : {})
    });
    const data = await response.json().catch(() => ({}));
    return { response, data };
  });
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller?.abort();
      reject(timeoutError());
    }, timeoutMs);
  });
  try {
    return await Promise.race([request, timeout]);
  } catch (error) {
    if (timedOut || error?.name === 'AbortError') throw timeoutError();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function api(path, options = {}) {
  const isStaffRequest = String(path).startsWith('/api/staff/');
  const method = String(options.method || 'GET').toUpperCase();
  const carriesRequestKey = method !== 'GET'
    && typeof options.body === 'string'
    && /"requestKey"\s*:/.test(options.body);
  const attempts = Number(options.retries ?? (method === 'GET' || carriesRequestKey ? 1 : 0)) + 1;
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const { response, data } = await fetchWithTimeout(path, {
        ...options,
        headers: {
          'content-type': 'application/json',
          'x-pivnik-version': APP_VERSION,
          'x-pivnik-platform': IS_VK ? 'vk' : 'telegram',
          ...(state.token ? { authorization: `Bearer ${state.token}` } : {}),
          ...(isStaffRequest && state.staffSession ? { 'x-staff-session': state.staffSession } : {}),
          ...(options.headers || {})
        }
      }, Number(options.timeoutMs || API_TIMEOUT_MS));
      if (!response.ok) {
        const error = new Error(data.error || `Ошибка ${response.status}`);
        error.status = response.status;
        error.payload = data;
        throw error;
      }
      return data;
    } catch (error) {
      lastError = error;
      const retryable = !error.status || error.status >= 500 || error.code === 'TIMEOUT';
      if (attempt + 1 >= attempts || !retryable) break;
      await delay(450 * (attempt + 1));
    }
  }
  throw lastError;
}

function openModal(id) {
  const modal = $(`#${id}`);
  if (!modal) return;
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
}

function closeModal(id) {
  const modal = $(`#${id}`);
  if (!modal) return;
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
}

function switchScreen(target, navigation = {}) {
  if (!target) return;
  if (target === 'staff' && !roleCanStaff(state.profile?.role)) return;
  if (target === 'admin' && !roleCanAdmin(state.profile?.role)) return;
  const active = $('.screen.active')?.dataset.screen || null;
  state.screenHistory ||= [];
  if (!navigation.fromHistory && active && active !== target) {
    state.screenHistory.push(active);
    if (state.screenHistory.length > 24) state.screenHistory.shift();
  }
  $$('.screen').forEach((screen) => screen.classList.toggle('active', screen.dataset.screen === target));
  $$('.bottom-nav [data-target]').forEach((button) => button.classList.toggle('active', button.dataset.target === target));
  $('#appShell')?.classList.toggle('service-mode', target === 'staff' || target === 'admin');
  $('#appShell')?.classList.toggle('wheel-mode', target === 'wheel');
  $('#appShell')?.classList.toggle('spaceverse-business-mode', target === 'spaceverse-business');
  $('#appShell')?.classList.toggle('lab-mode', target === 'spaceverse-lab');
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (target === 'admin') loadAdmin().catch((error) => toast(error.message));
  if (target === 'staff') openStaffWorkspace().catch((error) => toast(error.message));
  if (target === 'actions') renderPromotions();
  if (target === 'league' && !navigation.fromHistory) void refreshLeagueScreen();
  if (target === 'league-seasons' && !navigation.fromHistory) void loadLeagueSeasons();
  if (labSession && !LAB_SCREENS.has(target)) finishLabSession();
  if (target === 'profile') showHistory().catch((error) => toast(error.message));
}

// Back must retain fromHistory even when the legacy overlay wraps switchScreen.
const navigateScreen = switchScreen;
window.__PIVNIK_GO_BACK__ = () => {
  if (winterFromHome && $('#labGameDialog').open) {
    $('#labGameDialog').close();
    return;
  }
  const visitDialog = $('.winter-visit-dialog[open]');
  if (visitDialog) {
    visitDialog.close();
    return;
  }
  if (labSession) {
    if (closeLabDialog()) return;
    const modal = $$('.modal.open').at(-1);
    if (modal) {
      closeModal(modal.id);
      return;
    }
  }
  state.screenHistory ||= [];
  const active = $('.screen.active')?.dataset.screen || 'client';
  let previous = state.screenHistory.pop();
  while (previous === active && state.screenHistory.length) previous = state.screenHistory.pop();
  navigateScreen(previous || (active === 'client' ? 'profile' : 'client'), { fromHistory: true });
  if (active === 'wheel' && previous === 'spaceverse-lab' &&
      (!$('#spaceverseLabScreen')?.classList.contains('winter-lab') || wheelFromPlayground)) {
    openLabPlayground();
  }
};

function currentLevelIndex() {
  return Math.max(0, state.statuses.findIndex((level) => level.name === state.profile?.status?.name));
}

function applyDesign(design) {
  if (!design) return;
  state.design = deepClone(design);
  // SPACEVERSE_CANONICAL_THEME_LOCK
  // White-gold SPACEVERSE is the canonical client palette; server settings may change copy/radius, never product colors.
  const root = document.documentElement;
  root.style.setProperty('--bg', '#efe7dc');
  root.style.setProperty('--header', '#f8f3eb');
  root.style.setProperty('--surface', '#f4eee5');
  root.style.setProperty('--card', '#fffaf2');
  root.style.setProperty('--text', '#171717');
  root.style.setProperty('--muted', '#746b5e');
  root.style.setProperty('--gold', '#b77917');
  root.style.setProperty('--gold2', '#e4b357');
  root.style.setProperty('--radius', String(Number(design.radius || 20)) + 'px');
  // Temporary post-season appearance: ignore the previously published Halloween skin.
  // Keep the stored design/copy/visibility settings intact for the separate redesign.
  root.classList.remove('theme-halloween');

  $('#brandTitle').textContent = design.texts?.brand || 'Пивник';
  $('#balanceLabel').textContent = design.texts?.balanceLabel || 'Ваш баланс';
  const legacyQrButton = $('#showQrButton');
  if (legacyQrButton?.lastChild) legacyQrButton.lastChild.textContent = design.texts?.qrButton || 'Показать QR';
  $('#byline').textContent = (design.texts?.byline || 'by Kirill Gamilton') + ' △';

  Object.entries(design.sections || {}).forEach(([key, visible]) => {
    if (key === 'byline') $('#byline').classList.toggle('hidden', !visible);
    else document.querySelectorAll('[data-config-section="' + key + '"]').forEach((element) => element.classList.toggle('hidden', !visible));
  });

  applyTelegramChrome();
}

// Telegram chrome follows the white-gold client once a profile is on screen,
// whether or not the server published a design record.
function applyTelegramChrome() {
  // Halloween night skin: Telegram's own background and bottom bar go dark too, so no cream strip shows on overscroll.
  const night = document.documentElement.classList.contains('theme-halloween');
  try {
    tg?.setHeaderColor(night ? TELEGRAM_HEADER_COLOR : '#fbf6ef');
    tg?.setBackgroundColor(night ? '#0b0716' : '#efe7dc');
    tg?.setBottomBarColor(night ? '#0b0a24' : '#f8f3eb');
  } catch (_) {}
}

function renderBeer(profile = state.profile) {
  const beer = profile?.beer;
  if (!beer) return;
  const target = Number(beer.paidTargetLiters || 14);
  const progress = Number(beer.progressLiters || 0);
  const remaining = Math.max(0, Number(beer.nextGiftLiters ?? target));
  const gifts = Number(beer.giftLitersBalance || 0);

  const segmentCount = 14;
  const normalizedProgress = target > 0
    ? Math.max(0, Math.min(segmentCount, (progress / target) * segmentCount))
    : 0;
  const segments = $$('#beerProgressBar .beer-progress-segment');
  segments.forEach((segment, index) => {
    const fill = Math.max(0, Math.min(1, normalizedProgress - index));
    segment.style.setProperty('--segment-fill', `${fill * 100}%`);
    segment.classList.toggle('is-filled', fill >= 1);
    segment.classList.toggle('is-partial', fill > 0 && fill < 1);
  });
  $('#beerProgressBar')?.setAttribute('aria-valuenow', String(progress));
  $('#beerProgressBar')?.setAttribute('aria-valuemin', '0');
  $('#beerProgressBar')?.setAttribute('aria-valuemax', String(target));

  $('#beerProgressText').textContent = `${fmtLiters(progress)} из ${fmtLiters(target)} л`;
  $('#beerRemainingText').textContent = remaining > 0 ? `ещё ${fmtLiters(remaining)} л` : 'подарок готов';
  $('#beerGiftBalance').textContent = fmtLiters(gifts);
  $('#beerGiftReady').textContent = gifts > 0 ? `Доступно ${fmtLiters(gifts)} л` : 'Подарков пока нет';
  $('#beerLoyaltyCard')?.classList.toggle('gift-ready', gifts > 0);
}

function imageMarkup(source, title, className) {
  if (!source) return `<div class="${className} content-image-fallback"><span>${escapeHtml((title || 'П').slice(0, 1).toUpperCase())}</span></div>`;
  return `<div class="${className}"><img data-content-image src="${escapeHtml(source)}" alt="${escapeHtml(title || 'Изображение')}" loading="lazy" /></div>`;
}

function bindContentImageFallbacks(root = document) {
  root.querySelectorAll('img[data-content-image]').forEach((image) => image.addEventListener('error', () => {
    const holder = image.parentElement;
    if (!holder) return;
    holder.classList.add('content-image-fallback');
    holder.innerHTML = '<span>П</span>';
  }, { once: true }));
}

function renderPromotions() {
  const list = $('#promosCatalog');
  const activePromotion = state.promotions.find((item) => item.active) || state.promotions[0];
  if ($('#homePromoTitle')) $('#homePromoTitle').textContent = activePromotion?.title || 'Новые предложения скоро';
  if (list) {
    list.className = `premium-list${state.promotions.length ? '' : ' empty-state'}`;
    list.innerHTML = state.promotions.length ? state.promotions.map((item, index) => `<article class="premium-offer ${item.active ? 'active-offer' : 'disabled-offer'} ${item.code === 'orange-blanche-1-plus-1-3' ? 'orange-blanche-offer' : ''}" data-promo-code="${escapeHtml(item.code)}">
      ${imageMarkup(item.imageSrc, item.title, 'premium-offer-media')}
      <span class="offer-index">${String(index + 1).padStart(2, '0')}</span>
      <div class="premium-offer-copy"><b>${escapeHtml(item.title)}</b><p>${escapeHtml(item.description)}</p><small>${item.active ? 'Доступно сейчас' : 'Недоступно / скоро'}</small></div>
      <strong>${escapeHtml(item.badge || (item.active ? 'Активно' : 'Скоро'))}</strong>
    </article>`).join('') : 'Акций пока нет';
    bindContentImageFallbacks(list);
  }
}

async function loadPromotions() {
  const data = await api('/api/promotions');
  state.promotions = data.promotions || [];
  renderPromotions();
  return state.promotions;
}

const SHOP_CATEGORY_META = {
  craft: { title: 'Крафтовое пиво и сидр', subtitle: 'Напитки, которые можно забрать в баре' },
  limited: { title: 'Limited Edition · кружки', subtitle: 'Коллекционные кружки и именные бокалы' },
  profile: { title: 'Оформление профиля', subtitle: 'Рамки, аватары и фоны профиля' },
  other: { title: 'Другое', subtitle: 'Остальные товары' }
};

function shopPriceLabel(item = {}) {
  if (item.priceType === 'rub') return `${fmt(item.cashPrice)} ₽`;
  if (item.priceType === 'pending') return 'Цена позже';
  return `${fmt(item.bonusPrice)} Б`;
}

function shopVisual(item = {}) {
  const code = String(item.code || '');
  if (code.includes('cider')) return { key: 'cider', mark: 'DD' };
  if (code.includes('frost')) return { key: 'frost', mark: '❄' };
  if (code.includes('named-glass')) return { key: 'glass', mark: '✒' };
  if (code.includes('money')) return { key: 'money', mark: '$' };
  if (code.includes('fire')) return { key: 'fire', mark: '♨' };
  if (code.includes('diamond')) return { key: 'diamond', mark: '◇' };
  return { key: item.category || 'other', mark: String(item.title || 'П').slice(0, 1).toUpperCase() };
}

function autoProductArtwork(item = {}) {
  const visual = shopVisual(item);
  const title = String(item.title || 'Товар').slice(0, 42);
  const palette = {
    craft: ['#1f120b', '#a94c16'], limited: ['#071421', '#2782a9'], profile: ['#120b20', '#7b3fb0'], other: ['#101316', '#59636d']
  }[item.category || 'other'] || ['#101316', '#59636d'];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 900"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${palette[0]}"/><stop offset="1" stop-color="${palette[1]}"/></linearGradient></defs><rect width="1200" height="900" rx="52" fill="url(#g)"/><circle cx="600" cy="360" r="245" fill="white" opacity=".08"/><text x="600" y="430" text-anchor="middle" font-family="Arial" font-size="180" font-weight="900" fill="white">${escapeHtml(visual.mark)}</text><text x="72" y="790" font-family="Arial" font-size="60" font-weight="800" fill="white">${escapeHtml(title)}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function shopImageMarkup(item = {}, className = 'shop-list-media') {
  return imageMarkup(item.imageSrc || autoProductArtwork(item), item.title, className);
}

function shopAvailabilityLabel(item = {}) {
  if (!item.active) return 'Скоро';
  if (item.priceType === 'rub') return 'Оплата в баре';
  if (item.priceType === 'pending') return 'Цена уточняется';
  return 'Покупка по QR';
}

function renderHomeShopPreview() {
  const preview = $('#homeShopPreview');
  const caption = $('#homeShopCaption');
  if (!preview) return;
  const items = state.catalog.filter((item) => item.active && ['craft', 'limited'].includes(item.category));
  if (!items.length) {
    preview.innerHTML = '<span class="home-shop-preview-fallback">П</span>';
    if (caption) caption.textContent = 'Каталог скоро появится';
    return;
  }
  state.homeShopCarouselIndex = ((state.homeShopCarouselIndex % items.length) + items.length) % items.length;
  const item = items[state.homeShopCarouselIndex];
  preview.innerHTML = `${shopImageMarkup(item, 'home-shop-preview-media')}<span class="home-shop-preview-shade"></span><span class="home-shop-preview-price">${escapeHtml(shopPriceLabel(item))}</span><i class="home-shop-preview-progress" aria-hidden="true"></i>`;
  if (caption) caption.textContent = item.title;
  bindContentImageFallbacks(preview);
}

function restartHomeShopCarousel() {
  if (state.homeShopCarouselTimer) clearInterval(state.homeShopCarouselTimer);
  state.homeShopCarouselTimer = null;
  renderHomeShopPreview();
  const items = state.catalog.filter((item) => item.active && ['craft', 'limited'].includes(item.category));
  if (items.length > 1) {
    state.homeShopCarouselTimer = setInterval(() => {
      state.homeShopCarouselIndex = (state.homeShopCarouselIndex + 1) % items.length;
      renderHomeShopPreview();
    }, 10_000);
  }
}

const RED_COSMOS_SHOP_FRAMES = Object.freeze({
  'frame-beer-mugs': 'beer-mugs',
  'frame-beer-bottles': 'beer-bottles',
  'frame-lights': 'lights',
  'frame-premium-smiling-fuck': 'premium-smiling-fuck'
});

function shopFrameOwned(item = {}) {
  const frameId = RED_COSMOS_SHOP_FRAMES[item.code];
  if (!frameId) return false;
  return (state.profile?.availableFrames || []).some((frame) => frame.code === frameId);
}

let frameStoreTab = 'bonus';
let frameStoreStatus = 'idle';
let frameStoreBusy = false;
let frameStoreMessage = '';

function openFrameStore(fromLab = false) {
  frameStoreTab = 'bonus';
  frameStoreMessage = '';
  if (fromLab) showLabDialog('labShopDialog');
  else openModal('shopModal');
  if (frameStoreStatus !== 'loading') {
    frameStoreStatus = 'loading';
    void loadCatalog().catch(() => {
      frameStoreStatus = 'error';
      renderFrameStores();
    });
  }
  renderFrameStores();
}

async function applyOwnedFrame(frameCode) {
  const available = state.profile?.availableFrames || [];
  if (!available.some(frame => frame.code === frameCode)) throw new Error('Рамка недоступна.');
  const draft = { ...profileDraftFromCurrent(), profileFrame: frameCode };
  const data = await api('/api/me/profile', { method: 'PUT', body: JSON.stringify(draft) });
  state.profile = data.profile;
  renderProfile();
  return data.profile?.profileFrame === frameCode;
}

function renderFrameStores() {
  const profile = state.profile || {};
  const frame = profile.profileFrame || 'none';
  const owned = (profile.availableFrames || []).filter(item => item.code !== 'none');
  const offers = state.catalog.filter(item => Object.hasOwn(RED_COSMOS_SHOP_FRAMES, item.code)
    && item.active && item.priceType === 'bonus' && Number(item.bonusPrice) > 0);

  function collection() {
    if (!owned.length) return '<p>Здесь появятся купленные и полученные рамки.</p>';
    return owned.map(item => `<article class="frame-store-card">
      ${avatarInlineHtml({ ...profile, profileFrame: item.code }, 'shop-frame-preview-avatar')}
      <b>${escapeHtml(item.title)}</b>
      <button class="secondary" type="button" data-frame-apply="${escapeHtml(item.code)}"
        ${frame === item.code || frameStoreBusy ? 'disabled' : ''}>${frame === item.code ? 'На аватаре' : 'Применить'}</button>
    </article>`).join('');
  }

  function shop() {
    if (frameStoreStatus === 'loading') return '<p role="status">Загружаем рамки…</p>';
    if (frameStoreStatus === 'error') return '<p>Не удалось загрузить магазин.</p><button class="secondary" data-frame-retry type="button">Повторить</button>';
    if (!offers.length) return '<p>Рамок в продаже пока нет.</p>';
    return offers.map(item => {
      const owned = shopFrameOwned(item);
      const code = RED_COSMOS_SHOP_FRAMES[item.code];
      return `<article class="frame-store-card">
        ${avatarInlineHtml({ ...profile, profileFrame: code }, 'shop-frame-preview-avatar')}
        <b>${escapeHtml(item.title)}</b>
        ${owned ? `<button class="secondary" type="button" data-frame-apply="${code}"
          ${frame === code || frameStoreBusy ? 'disabled' : ''}>${frame === code ? 'На аватаре' : 'Применить'}</button>`
          : `<button class="secondary" type="button" data-shop-buy="${escapeHtml(item.code)}"
          ${frameStoreBusy ? 'disabled' : ''}>Купить · ${fmt(item.bonusPrice)} Б</button>`}
      </article>`;
    }).join('');
  }

  for (const root of $$('[data-frame-store]')) {
    if (!root.closest('dialog[open], .modal.open')) continue;
    const bonus = frameStoreTab === 'bonus';
    root.innerHTML = `<div class="frame-store-nav" aria-label="Рамки профиля">
      <button type="button" class="secondary" data-frame-tab="bonus" aria-pressed="${bonus}">За бонусы</button>
      <button type="button" class="secondary" data-frame-tab="owned" aria-pressed="${!bonus}">Мои рамки</button>
    </div>
    ${bonus ? `<p class="frame-store-balance">Доступно ${fmt(profile.balance || 0)} Б</p>` : ''}
    <div class="frame-store-grid">${bonus ? shop() : collection()}</div>
    ${frameStoreMessage ? `<p class="frame-store-message" role="status">${escapeHtml(frameStoreMessage)}</p>` : ''}`;
    root.querySelectorAll('[data-frame-tab]').forEach(button => button.addEventListener('click', () => {
      frameStoreTab = button.dataset.frameTab;
      frameStoreMessage = '';
      renderFrameStores();
      root.querySelector('[aria-pressed="true"]')?.focus();
    }));
    root.querySelector('[data-frame-retry]')?.addEventListener('click', () => openFrameStore(root.closest('dialog') !== null));
    root.querySelectorAll('[data-shop-buy], [data-frame-apply]').forEach(button => button.addEventListener('click', async () => {
      if (frameStoreBusy) return;
      const { shopBuy, frameApply } = button.dataset;
      if (shopBuy) {
        const item = findShopItem(shopBuy);
        if (!item || !window.confirm(`Купить «${item.title}» за ${fmt(item.bonusPrice)} Б?`)) return;
      }
      frameStoreBusy = true;
      frameStoreMessage = '';
      renderFrameStores();
      try {
        if (shopBuy) {
          await buyShopItem(shopBuy);
          frameStoreMessage = 'Рамка куплена и применена';
        } else {
          frameStoreMessage = await applyOwnedFrame(frameApply) ? 'Рамка применена' : 'Профиль не принял эту рамку';
        }
      } catch (error) {
        frameStoreMessage = error.message;
      } finally {
        frameStoreBusy = false;
        renderFrameStores();
      }
    }));
  }
}

async function buyShopItem(code) {
  const item = findShopItem(code);
  if (!item) throw new Error('Товар не найден.');
  if (shopFrameOwned(item)) return;
  const data = await api('/api/shop/buy', {
    method: 'POST',
    body: JSON.stringify({ itemCode: code, requestKey: requestId() }),
    retries: 1
  });
  if (data.profile) state.profile = data.profile;
  renderProfile();
}

function renderShopCatalog() {
  renderFrameStores();
  const staffList = $('#staffShopItems');
  if (staffList) {
    const activeItems = state.catalog.filter((item) => item.active && item.priceType === 'bonus' && Number(item.bonusPrice) > 0);
    if (!activeItems.some((item) => item.code === state.selectedShopItem)) state.selectedShopItem = activeItems[0]?.code || '';
    staffList.className = `staff-shop-items${activeItems.length ? '' : ' empty-state'}`;
    staffList.innerHTML = activeItems.length ? activeItems.map((item) => `<label class="staff-shop-item"><input type="radio" name="staff-shop-item" value="${escapeHtml(item.code)}" ${item.code === state.selectedShopItem ? 'checked' : ''} /><span><b>${escapeHtml(item.title)}</b><small>${fmt(item.bonusPrice)} Б</small></span></label>`).join('') : 'Активных товаров пока нет';
    staffList.querySelectorAll('input[name="staff-shop-item"]').forEach((input) => input.addEventListener('change', () => { state.selectedShopItem = input.value; updateCalculation(); }));
  }
}

async function loadCatalog() {
  const data = await api('/api/shop/catalog');
  state.catalog = data.items || [];
  frameStoreStatus = 'ready';
  renderShopCatalog();
  restartHomeShopCarousel();
  return state.catalog;
}

async function loadShopContact() {
  try { state.shopContact = await api('/api/shop/contact'); } catch (_) { state.shopContact = { ownerName: 'Кирилл', ownerUsername: null }; }
  return state.shopContact;
}

function findShopItem(code) {
  return state.catalog.find((item) => item.code === code) || null;
}

function openShopInquiry(code) {
  const item = findShopItem(code);
  if (!item) return;
  state.inquiryItem = item;
  $('#shopInquiryItem').textContent = item.title;
  $('#shopInquiryMessage').value = item.category === 'limited'
    ? `Здравствуйте! Хочу уточнить детали по кружке «${item.title}».`
    : `Здравствуйте! Хочу уточнить покупку «${item.title}».`;
  openModal('shopInquiryModal');
}

async function submitShopInquiry() {
  const item = state.inquiryItem;
  const message = $('#shopInquiryMessage')?.value?.trim() || '';
  if (!item) throw new Error('Товар не выбран.');
  const button = $('#sendShopInquiry');
  button.disabled = true;
  try {
    await api('/api/shop/inquiries', { method: 'POST', body: JSON.stringify({ itemCode: item.code, itemTitle: item.title, message }) });
    closeModal('shopInquiryModal');
    toast('Вопрос отправлен Кириллу');
  } finally { button.disabled = false; }
}

async function contactOwnerAboutItem(code) {
  const item = findShopItem(code);
  if (!item) return;
  if (!state.shopContact) await loadShopContact();
  const text = item.category === 'limited'
    ? `Привет! Меня заинтересовала кружка «${item.title}». Хочу уточнить детали.`
    : `Привет! Хочу уточнить покупку «${item.title}».`;
  try { await navigator.clipboard.writeText(text); } catch (_) {}
  const username = state.shopContact?.ownerUsername;
  if (username) {
    const url = `https://t.me/${encodeURIComponent(username)}`;
    try { tg?.openTelegramLink?.(url); } catch (_) { window.open(url, '_blank', 'noopener'); }
    toast('Текст вопроса скопирован');
  } else {
    openShopInquiry(code);
    toast('Личный username владельца не настроен — отправьте вопрос через форму');
  }
}

const LAB_SCREENS = new Set(['spaceverse-lab', 'spaceverse-business', 'wheel', 'league', 'league-seasons']);
let labSession = false;
let labLeaving = false;
let winterFromHome = false;
let wheelFromPlayground = false;
let spaceverseLeadMode = 'business';
let spaceverseLeadPending = false;

function pushLabHistory() {
  history.pushState({ ...history.state, pivnikLab: true }, '');
}

function finishLabSession() {
  labSession = false;
  if (!IS_VK) tg?.BackButton?.hide();
  if (history.state?.pivnikLab) {
    labLeaving = true;
    history.back();
  }
}

window.addEventListener('popstate', () => {
  labLeaving = false;
  if (winterFromHome && !history.state?.pivnikWinterFight) {
    $('#labGameDialog').close();
    return;
  }
  if (!labSession || history.state?.pivnikLab) return;
  window.__PIVNIK_GO_BACK__();
  if (labSession) pushLabHistory();
});
if (!IS_VK) tg?.BackButton?.onClick(() => {
  if (labSession || winterFromHome || $('.winter-visit-dialog[open]')) window.__PIVNIK_GO_BACK__();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !labSession || $('dialog.lab-dialog[open]') || !$('.modal.open')) return;
  event.preventDefault();
  window.__PIVNIK_GO_BACK__();
});

function openSpaceverseLab() {
  if (labSession || labLeaving) return;
  const screen = $('[data-screen="spaceverse-lab"]');
  if (!screen.classList.contains('winter-lab')) {
    [...screen.querySelectorAll('[data-lab-art]:not([href])')].forEach((image) => {
      image.setAttribute('href', image.getAttribute('data-lab-art'));
    });
  }
  screen.classList.remove('lab-projectors-reveal');
  pushLabHistory();
  labSession = true;
  if (!IS_VK) tg?.BackButton?.show();
  switchScreen('spaceverse-lab');
  requestAnimationFrame(() => screen.classList.add('lab-projectors-reveal'));
}

function showLabDialog(id) {
  const dialog = $(`#${id}`);
  if (!dialog.open) dialog.showModal();
}

function openLabPlayground() {
  $('#labWinterFight').hidden = !winterFightAvailable();
  showLabDialog('labPlaygroundDialog');
}

function winterFightAvailable() {
  return !!state.token && !!state.profile?.id && !!state.profile.termsAccepted;
}

let winterSwipeOwner = null;
function setWinterSwipeGuard(active) {
  if (!active && winterSwipeOwner) {
    winterSwipeOwner.enableVerticalSwipes();
    winterSwipeOwner = null;
  } else if (active && !winterSwipeOwner && !IS_VK && tg?.isVersionAtLeast?.('7.7')
      && tg.isVerticalSwipesEnabled === true && typeof tg.disableVerticalSwipes === 'function'
      && typeof tg.enableVerticalSwipes === 'function') {
    tg.disableVerticalSwipes();
    winterSwipeOwner = tg;
  }
}

function closeLabDialog() {
  const dialog = $$('dialog.lab-dialog[open]').at(-1);
  if (!dialog) return false;
  dialog.close();
  return true;
}

function backFromLabSection() {
  if (state.screenHistory?.at(-1) === 'spaceverse-lab') window.__PIVNIK_GO_BACK__();
  else switchScreen('client');
}

// Fullscreen belongs to this game only. Preserve an existing fullscreen session.
let closeWinterViewport = null;
function openWinterViewport(dialog) {
  const bridge = tg;
  if (IS_VK || !bridge || !['android', 'android_x', 'ios'].includes(bridge.platform)) return;
  const events = ['fullscreenChanged', 'safeAreaChanged', 'contentSafeAreaChanged', 'viewportChanged'];
  const update = () => {
    const frame = dialog.querySelector('iframe');
    if (!dialog.open || !frame?.contentWindow) return;
    const inset = (side) => (bridge.safeAreaInset?.[side] || 0) + (bridge.isFullscreen ? bridge.contentSafeAreaInset?.[side] || 0 : 0);
    frame.contentWindow.postMessage({
      channel: 'pivnik-winter', v: 1, type: 'viewport', fullscreen: !!bridge.isFullscreen,
      insets: [inset('top'), inset('right'), inset('bottom'), inset('left')]
    }, location.origin);
  };
  let requested = false;
  try {
    bridge.expand?.();
    if (bridge.isVersionAtLeast?.('8.0')) {
      for (const name of events) bridge.onEvent?.(name, update);
      if (!bridge.isFullscreen && bridge.requestFullscreen) {
        bridge.requestFullscreen();
        requested = true;
      }
    }
  } catch { /* Older clients still use the expanded viewport. */ }
  dialog.addEventListener('load', update, true);
  closeWinterViewport = () => {
    dialog.removeEventListener('load', update, true);
    for (const name of events) bridge.offEvent?.(name, update);
    if (requested) {
      try { bridge.exitFullscreen?.(); } catch { /* Host already closed it. */ }
    }
    closeWinterViewport = null;
  };
}

function mountLabGame(dialog, url, title, onLoad) {
  const frame = document.createElement('iframe');
  frame.title = title;
  frame.src = url;
  if (url.startsWith('https:')) {
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  }
  if (onLoad) frame.addEventListener('load', onLoad, { once: true });
  $('.lab-game-content', dialog).replaceChildren(frame);
}

async function openLabGame(game) {
  const dialog = $('#labGameDialog');
  if (dialog.open || !['chess', 'run', 'winter'].includes(game)) return;
  if (game === 'winter' && !winterFightAvailable()) return;
  const chess = game === 'chess';
  const winter = game === 'winter';
  const title = winter ? 'Новогодний переполох' : chess ? 'Ruslanych AI' : 'PIVNIK RUN';
  dialog.classList.toggle('lab-winter-fight', winter);
  $('#labGameTitle').textContent = title;
  const status = $('#labGameStatus');
  status.hidden = !chess;
  status.textContent = 'Подключаем Ruslanych AI…';
  showLabDialog(dialog.id);
  if (winter && !labSession) {
    winterFromHome = true;
    history.pushState({ ...history.state, pivnikWinterFight: true }, '');
    if (!IS_VK) tg?.BackButton?.show();
  }
  if (!chess) {
    if (winter) openWinterViewport(dialog);
    mountLabGame(dialog, winter ? '/winter-fight/?lab=1&v=4' : '/run/?lab=1', title);
    return;
  }

  const load = new AbortController();
  const cancel = () => load.abort();
  dialog.addEventListener('close', cancel, { once: true });
  try {
    const result = await api('/api/lab/chess', { retries: 0, timeoutMs: 6000 });
    if (load.signal.aborted || !dialog.open) return;
    const url = new URL(result.url);
    if (url.protocol !== 'https:') throw new Error('Invalid chess URL.');
    const timer = setTimeout(() => {
      $('.lab-game-content', dialog).replaceChildren();
      status.textContent = 'Не удалось загрузить шахматы. Вернитесь в PLAYGROUND и попробуйте ещё раз.';
    }, 10000);
    load.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    mountLabGame(dialog, url.href, title, () => {
      clearTimeout(timer);
      status.hidden = true;
    });
  } catch (_) {
    if (!load.signal.aborted && dialog.open) {
      status.textContent = 'Шахматы временно недоступны. Вернитесь в PLAYGROUND и попробуйте ещё раз.';
    }
  }
}

async function submitWinter(frame, m) {
  const userId = state.profile.id;
  const claim = m.type === 'claim';
  const reply = (data) => {
    if (frame.isConnected && state.profile?.id === userId) {
      frame.contentWindow.postMessage({ channel: 'pivnik-winter', v: 1, type: m.type + '-reply', ...data }, location.origin);
    }
  };
  try {
    const data = await api(claim ? '/api/winter/claim' : '/api/winter/start', {
      method: 'POST', body: JSON.stringify(claim ? m.proof : {}), retries: 1, timeoutMs: claim ? 12000 : 4500
    });
    if (claim && typeof data.granted === 'boolean' && Number.isSafeInteger(data.balance)) {
      if (state.profile?.id === userId) {
        state.profile.balance = data.balance;
        renderProfile();
      }
      reply({ granted: data.granted });
    } else if (!claim && (data.claimed || (data.ticket && Number.isInteger(data.seed)))) {
      reply({ ticket: data.ticket, seed: data.seed, claimed: !!data.claimed });
    } else reply({ error: true });
  } catch (error) {
    reply({ error: true, refused: error.status === 422 });
  }
}

window.addEventListener('message', (event) => {
  const dialog = $('#labGameDialog');
  const frame = $('iframe', dialog);
  if (dialog.open && dialog.classList.contains('lab-winter-fight') && frame && event.origin === location.origin
      && event.source === frame.contentWindow) {
    const m = event.data;
    if (!m || typeof m !== 'object' || m.channel !== 'pivnik-winter' || m.v !== 1) return;
    if (m.type === 'close' && Object.keys(m).length === 3) { dialog.close(); return; }
    if (!winterFightAvailable()) { dialog.close(); return; }
    if (m.type === 'ready' && Object.keys(m).length === 3)
      frame.contentWindow.postMessage({ channel: 'pivnik-winter', v: 1, type: 'init', rewards: !IS_VK, winners: true }, location.origin);
    if (m.type === 'winners' && Number.isSafeInteger(m.offset) && m.offset >= 0 && event.ports.length === 1) {
      const [port] = event.ports;
      const viewerId = state.profile.id;
      void api(`/api/winter/winners?offset=${m.offset}`, { retries: 0, timeoutMs: 5000 })
        .then((data) => {
          if (frame.isConnected && state.profile?.id === viewerId) port.postMessage(data);
        }, () => port.postMessage({ error: true }))
        .finally(() => port.close());
      return;
    }
    if (!IS_VK && (m.type === 'enroll' || (m.type === 'claim' && m.proof?.ticket)))
      void submitWinter(frame, m);
    if (m.type === 'swipes' && typeof m.active === 'boolean' && Object.keys(m).length === 4)
      setWinterSwipeGuard(m.active);
    return;
  }
  if (dialog.open && frame?.title === 'PIVNIK RUN' && event.origin === location.origin
      && event.source === frame.contentWindow && event.data === 'pivnik-run-exit') dialog.close();
});

const spaceverseLeadChannels = {
  phone: { label: 'Телефон', type: 'tel', placeholder: '+7 999 000-00-00', max: 24 },
  telegram: { label: 'Логин Telegram', type: 'text', placeholder: '@username', max: 33 },
  vk: { label: 'Логин ВКонтакте', type: 'text', placeholder: 'username или id123456', max: 65 }
};

function updateSpaceverseLeadContact(clear = false) {
  const input = $('#spaceverseLeadPhone');
  const channel = spaceverseLeadChannels[$('#spaceverseLeadChannel').value];
  input.type = channel.type;
  input.inputMode = channel.type;
  input.placeholder = channel.placeholder;
  input.maxLength = channel.max;
  input.autocomplete = channel.type === 'tel' ? 'tel' : 'off';
  if (clear) input.value = '';
  $('#spaceverseLeadContactLabel').textContent = channel.label;
  $('#spaceverseLeadError').hidden = true;
}

function openSpaceverseBusinessPage() {
  openSpaceverseLeadPage('business');
}

function openSpaceverseLeadPage(mode) {
  spaceverseLeadMode = mode;
  const partner = spaceverseLeadMode === 'partner';
  const nameInput = $('#spaceverseLeadName');
  if (nameInput && !nameInput.value.trim()) {
    nameInput.value = [state.profile?.firstName, state.profile?.lastName].filter(Boolean).join(' ');
  }
  $('#spaceverseBusinessDetails').hidden = partner;
  $('#spaceversePartnerDetails').hidden = !partner;
  $('#spaceverseLeadPageTitle').textContent = partner ? 'PARTNER' : 'Для бизнеса';
  $('#spaceverseLeadKicker').textContent = partner ? 'Сотрудничество' : 'Подключение';
  if (!spaceverseLeadPending) {
    $('#spaceverseLeadSuccess')?.classList.add('hidden');
    $('#spaceverseLeadError').hidden = true;
    const button = $('#spaceverseLeadSubmit');
    button.disabled = false;
    button.textContent = 'Оставить заявку';
  }
  switchScreen('spaceverse-business');
}

async function submitSpaceverseBusinessLead() {
  const name = $('#spaceverseLeadName')?.value?.trim() || '';
  const contact = $('#spaceverseLeadPhone')?.value?.trim() || '';
  const channel = $('#spaceverseLeadChannel').value;
  const button = $('#spaceverseLeadSubmit');
  if (spaceverseLeadPending || button.disabled) return;
  if (!Object.hasOwn(spaceverseLeadChannels, channel)) throw new Error('Выберите способ связи.');
  if (name.length < 2 || name.length > 80 || /[\r\n]/.test(name)) throw new Error('Укажите имя.');
  const digits = contact.replace(/\D/g, '');
  if (channel === 'phone' && (!/^\+?[\d ().-]+$/.test(contact) || digits.length < 7 || digits.length > 15)) {
    throw new Error('Проверьте номер телефона.');
  }
  if (channel === 'telegram' && !/^@?[a-z0-9_]{4,32}$/i.test(contact)) throw new Error('Укажите логин Telegram, например @username.');
  if (channel === 'vk' && !/^@?[a-z0-9_.-]{3,64}$/i.test(contact)) throw new Error('Укажите короткий адрес или ID страницы ВКонтакте.');

  const partner = spaceverseLeadMode === 'partner';
  const heading = partner ? 'Заявка на сотрудничество SPACEVERSE' : 'Заявка на подключение SPACEVERSE';
  const contactChannel = spaceverseLeadChannels[channel];
  spaceverseLeadPending = true;
  button.disabled = true;
  button.textContent = 'Отправляем…';
  $('#spaceverseLeadError').hidden = true;
  try {
    const platform = IS_VK ? 'VK' : 'Telegram';
    const result = await api('/api/shop/inquiries', {
      method: 'POST',
      retries: 0,
      body: JSON.stringify({
        itemCode: 'spaceverse-business-lead',
        itemTitle: partner ? 'SPACEVERSE LAB · PARTNER' : 'SPACEVERSE · подключение приложения',
        message: [heading, `Имя: ${name}`, `${contactChannel.label}: ${contact}`, `Платформа: ${platform}`].join('\n')
      })
    });
    if (result?.ok !== true || !/^[1-9]\d*$/.test(String(result.inquiry?.id))) throw new Error('Сервер не подтвердил получение заявки.');
    $('#spaceverseLeadPhone').value = '';
    $('#spaceverseLeadSuccess')?.classList.remove('hidden');
    button.textContent = 'Заявка отправлена';
    haptic('medium');
  } catch (error) {
    button.disabled = false;
    button.textContent = 'Оставить заявку';
    throw error;
  } finally {
    spaceverseLeadPending = false;
  }
}

async function loadWalletConfig() {
  try { state.walletConfig = await api('/api/wallet/config'); } catch (_) { state.walletConfig = { appleAvailable: false, googleAvailable: false, fallbackAvailable: true }; }
  $('#addAppleWallet')?.classList.toggle('hidden', !state.walletConfig.appleAvailable);
  $('#addGoogleWallet')?.classList.toggle('hidden', !state.walletConfig.googleAvailable);
  return state.walletConfig;
}

async function saveQrCardImage() {
  if (!state.qr?.image) await createQr();
  const canvas = document.createElement('canvas');
  canvas.width = 1080; canvas.height = 680;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 1080, 680);
  gradient.addColorStop(0, '#10161d'); gradient.addColorStop(1, '#54270f');
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff'; ctx.font = '800 64px Arial'; ctx.fillText('ПИВНИК', 70, 95);
  ctx.font = '500 30px Arial'; ctx.fillStyle = '#ffd08a'; ctx.fillText('Бонусная карта', 70, 142);
  ctx.font = '700 42px Arial'; ctx.fillStyle = '#ffffff'; ctx.fillText(`${state.profile.firstName || 'Гость'}`, 70, 245);
  ctx.font = '500 30px Arial'; ctx.fillStyle = '#d4d9df'; ctx.fillText(`${state.profile.status?.name || ''} · ${state.profile.unlimitedBonus ? '∞' : compactBonus(state.profile.balance)} Б`, 70, 295);
  const image = new Image();
  image.onload = async () => {
    ctx.fillStyle = '#fff'; ctx.fillRect(650, 70, 350, 350); ctx.drawImage(image, 675, 95, 300, 300);
    ctx.font = '700 32px monospace'; ctx.fillStyle = '#ffffff'; ctx.fillText(state.qr.shortCode || '', 70, 560);
    ctx.font = '400 24px Arial'; ctx.fillStyle = '#c6ccd2'; ctx.fillText('Покажите карту сотруднику перед оплатой', 70, 610);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png', 0.95));
    if (!blob) throw new Error('Не удалось подготовить QR-карту.');
    const canCreateFile = typeof File === 'function';
    const file = canCreateFile ? new File([blob], 'pivnik-card.png', { type: 'image/png' }) : null;
    if (file && navigator.share && navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Карта Пивника' });
    } else {
      const link = document.createElement('a');
      const objectUrl = URL.createObjectURL(blob);
      link.href = objectUrl;
      link.download = 'pivnik-card.png';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 2000);
    }
  };
  image.src = state.qr.image;
}

async function openWalletIssuer(kind) {
  const endpoint = kind === 'apple' ? '/api/wallet/apple' : '/api/wallet/google';
  const data = await api(endpoint);
  if (!data.url) throw new Error('Ссылка Wallet не получена.');
  window.open(data.url, '_blank', 'noopener');
}

function renderLeaderboard() {
  const data = state.leaderboard;
  if (!data) return;
  if ($('#leaderboardMonth')) $('#leaderboardMonth').textContent = data.month;
  const place = data.me?.spend > 0 ? data.me.rank : '—';
  if ($('#leaguePlaceHome')) $('#leaguePlaceHome').textContent = place;
  if ($('#leaguePlaceScreen')) $('#leaguePlaceScreen').textContent = place;
  if ($('#statsLeaguePlace')) $('#statsLeaguePlace').textContent = place;
  if ($('#leagueSpentHome')) {
    $('#leagueSpentHome').textContent = data.me?.spend > 0
      ? `${fmt(data.me.spend)} ₽ за месяц`
      : 'по сумме покупок';
  }
  const homePreview = $('#homeLeaderboardPreview');
  if (homePreview) {
    homePreview.innerHTML = [1, 2, 3].map((rank) => {
      const leader = data.leaders?.find((item) => item.rank === rank);
      const amount = leader?.spend === null || leader?.spend === undefined ? '— ₽' : `${fmt(leader.spend)} ₽`;
      const avatar = leader
        ? avatarInlineHtml(leader, 'leader-avatar', true)
        : '<span class="leader-avatar avatar-render"><span class="avatar-fallback">•</span></span>';
      return `<span class="${leader?.isMe ? 'is-me' : ''}"><i>${rank}</i>${avatar}<b>${escapeHtml(leader?.name || 'Пока свободно')}</b><strong>${amount}</strong></span>`;
    }).join('');
  }
  const previous = data.previousMonth;
  const previousLeaders = Array.isArray(previous?.leaders) ? previous.leaders : [];
  const homePrevious = $('#homeLeaguePrev');
  if (homePrevious) {
    homePrevious.textContent = previousLeaders.length ? `Топ за ${previous.month}: ${previousLeaders[0].name}` : '';
    homePrevious.classList.toggle('hidden', !previousLeaders.length);
  }
  const previousBox = $('#leaguePrevMonth');
  if (previousBox) {
    previousBox.classList.toggle('hidden', !previousLeaders.length);
    const medals = ['🥇', '🥈', '🥉'];
    previousBox.innerHTML = previousLeaders.length ? `<span class="home-card-kicker">Кто выигрывал</span><h2>Топ прошлого месяца · ${escapeHtml(previous.month)}</h2>
      <div class="leaderboard-list league-prev-list">${previousLeaders.map((leader, index) => `<div class="leaderboard-row ${leader.isMe ? 'is-me' : ''} podium">
        <span class="leader-rank">${medals[index] || leader.rank}</span>
        ${avatarInlineHtml(leader, 'leader-avatar', true)}
        <div><b>${escapeHtml(leader.name)}${leader.isMe ? ' · вы' : ''}</b><small>${leader.rank} место</small></div>
        <strong>${leader.spend === null ? 'Скрыто' : `${fmt(leader.spend)} ₽`}</strong>
      </div>`).join('')}</div>` : '';
  }
  const preview = $('#leaderboardPreview');
  if (preview) {
    preview.innerHTML = [1, 2, 3].map((rank) => {
      const leader = data.leaders?.find((item) => item.rank === rank);
      return `<span class="${leader?.isMe ? 'is-me' : ''}"><i>${rank}</i><b>${escapeHtml(leader?.name || 'Пока свободно')}</b></span>`;
    }).join('');
  }
  if ($('#leaderboardMe')) $('#leaderboardMe').textContent = data.me?.spend > 0 ? `Ваше место: №${data.me.rank} · ${fmt(data.me.spend)} ₽` : 'Ваше место появится после первой покупки';
  if ($('#leaderboardModalTitle')) $('#leaderboardModalTitle').textContent = `Лига Пивника · ${data.month}`;
  if ($('#leaderboardPrizeNote')) $('#leaderboardPrizeNote').textContent = data.prizeNote || 'Награды за 1–3 место будут объявлены позже.';
  const list = $('#leaderboardList');
  if (list) {
    list.className = `leaderboard-list${data.leaders?.length ? '' : ' empty-state'}`;
    list.innerHTML = data.leaders?.length ? data.leaders.map((leader) => `<div class="leaderboard-row ${leader.isMe ? 'is-me' : ''} ${leader.rank <= 3 ? 'podium' : ''}">
      <span class="leader-rank">${leader.rank}</span>
      ${avatarInlineHtml(leader, 'leader-avatar', true)}
      <div><b>${escapeHtml(leader.name)}${leader.isMe ? ' · вы' : ''}</b><small>Покупки за текущий месяц</small></div>
      <strong>${leader.spend === null ? 'Скрыто' : `${fmt(leader.spend)} ₽`}</strong>
    </div>`).join('') : 'Пока нет покупок для рейтинга';
  }
}

function renderLeagueSeasons() {
  const list = $('#leagueSeasonsList');
  if (!list) return;
  list.setAttribute('aria-busy', String(state.leagueSeasonsLoading));
  $('#retryLeagueSeasons')?.classList.toggle('hidden', !state.leagueSeasonsError);
  if (state.leagueSeasonsLoading) {
    list.innerHTML = '<p class="empty-state">Загружаем чемпионов прошлых сезонов…</p>';
    return;
  }
  if (state.leagueSeasonsError) {
    list.innerHTML = '<p class="empty-state">Не удалось загрузить прошлые сезоны. Попробуйте ещё раз.</p>';
    return;
  }
  const seasons = state.leagueSeasons?.seasons || [];
  list.innerHTML = seasons.length ? seasons.map((season) => `<section class="league-season vip-glass-card">
    <span class="home-card-kicker">Завершённый сезон</span><h2>${escapeHtml(season.month)}</h2>
    <div class="leaderboard-list">${season.leaders.map((leader) => `<div class="leaderboard-row podium ${leader.isMe ? 'is-me' : ''}">
      <span class="leader-rank" aria-label="${leader.rank} место">${leader.rank}</span>
      ${avatarInlineHtml(leader, 'leader-avatar', true)}
      <div><b>${escapeHtml(leader.name)}${leader.isMe ? ' · вы' : ''}</b><small>${leader.rank} место</small></div>
      <strong>${leader.spend === null ? 'Скрыто' : `${fmt(leader.spend)} ₽`}</strong>
    </div>`).join('')}</div>
  </section>`).join('') : '<p class="empty-state">Здесь появятся чемпионы после первого завершённого месяца с покупками.</p>';
}

async function loadLeagueSeasons() {
  if (state.leagueSeasonsLoading) return;
  state.leagueSeasonsLoading = true;
  state.leagueSeasonsError = '';
  renderLeagueSeasons();
  try {
    state.leagueSeasons = await api('/api/leaderboard/seasons');
  } catch (error) {
    state.leagueSeasonsError = error.message;
  } finally {
    state.leagueSeasonsLoading = false;
    renderLeagueSeasons();
  }
}

let leaderboardRequest;
function loadLeaderboard() {
  if (!leaderboardRequest) {
    leaderboardRequest = api('/api/leaderboard/monthly').then((data) => {
      if (!Array.isArray(data?.leaders)) throw new Error('Некорректный ответ рейтинга.');
      state.leaderboard = data;
      renderLeaderboard();
      return data;
    }).finally(() => { leaderboardRequest = undefined; });
  }
  return leaderboardRequest;
}

async function refreshLeagueScreen() {
  const list = $('#leaderboardList');
  const retry = $('#retryLeaderboard');
  const preview = $('#leaderboardPreview');
  const previous = $('#leaguePrevMonth');
  list.className = 'leaderboard-list empty-state';
  list.textContent = 'Загружаем рейтинг…';
  list.setAttribute('aria-busy', 'true');
  retry.classList.add('hidden');
  preview.classList.add('hidden');
  previous.classList.add('hidden');
  try {
    await loadLeaderboard();
    preview.classList.remove('hidden');
  } catch (_) {
    list.textContent = 'Не удалось загрузить рейтинг. Попробуйте ещё раз.';
    retry.classList.remove('hidden');
  } finally {
    list.setAttribute('aria-busy', 'false');
  }
}

function updateResolvedBeer(profile = state.resolvedClient?.profile) {
  const beer = profile?.beer;
  if (!beer) return;
  $('#foundBeer').textContent = `До подарка: ${fmtLiters(beer.nextGiftLiters)} л · доступно ${fmtLiters(beer.giftLitersBalance)} л`;
  $('#staffGiftBalance').textContent = `${fmtLiters(beer.giftLitersBalance)} л`;
  $$('.gift-volume').forEach((button) => {
    const liters = Number(button.dataset.giftLiters || 0);
    button.disabled = liters > Number(beer.giftLitersBalance || 0);
  });
}

function renderCurrentShift() {
  const shift = state.currentShift;
  const container = $('#currentShiftTeam');
  if (container) {
    if (!shift?.members?.length) {
      container.innerHTML = '<div class="person"><span class="avatar">П</span><div><b>Команда Пивника</b><small>Смена пока не выбрана владельцем.</small></div></div>';
    } else {
      const members = shift.members.map((member) => `<div class="shift-person">
        ${avatarInlineHtml(member, 'avatar', true)}
        <div><b>${escapeHtml(member.showName === false ? 'Сотрудник Пивника' : (member.name || member.firstName || 'Сотрудник'))}</b><small>сегодня на смене</small></div>
      </div>`).join('');
      const note = shift.note ? `<div class="shift-team-note">${escapeHtml(shift.note)}</div>` : '';
      container.innerHTML = `<div class="shift-team-grid">${members}</div>${note}`;
    }
  }

  const badge = $('#staffShiftBadge');
  if (badge) {
    const memberIds = new Set((shift?.members || []).map((member) => String(member.id)));
    const onShift = Boolean(state.profile?.id && memberIds.has(String(state.profile.id)));
    badge.classList.toggle('on', onShift);
    badge.classList.toggle('off', !onShift);
    const label = badge.querySelector('span');
    if (label) label.textContent = !shift ? 'смена не выбрана' : onShift ? 'вы на смене' : 'не в составе смены';
  }
}

async function loadCurrentShift() {
  const data = await api('/api/shift/current');
  state.currentShift = data.shift || null;
  renderCurrentShift();
  return state.currentShift;
}

function renderShiftAdmin(data) {
  state.currentShift = data.shift || null;
  state.shiftStaff = data.staff || [];
  renderCurrentShift();
  const selected = new Set((state.currentShift?.members || []).map((member) => String(member.id)));
  const options = $('#shiftStaffOptions');
  if (options) {
    options.className = `shift-staff-options${state.shiftStaff.length ? '' : ' empty-state'}`;
    options.innerHTML = state.shiftStaff.length ? state.shiftStaff.map((staff) => `<label class="shift-staff-option">
      <input type="checkbox" value="${escapeHtml(staff.id)}" ${selected.has(String(staff.id)) ? 'checked' : ''} ${roleCanWrite(state.profile?.role) ? '' : 'disabled'} />
      <span class="avatar">${escapeHtml((staff.firstName || staff.name || 'П').slice(0, 1).toUpperCase())}</span>
      <span><b>${escapeHtml(staff.name || staff.firstName || 'Сотрудник')}</b><small>${staff.role === 'admin' ? 'владелец / админ' : 'сотрудник'}</small></span>
    </label>`).join('') : 'Сначала назначьте сотрудникам роль «Бармен» в разделе пользователей.';
  }
  if ($('#shiftNote')) {
    $('#shiftNote').value = state.currentShift?.note || '';
    $('#shiftNote').disabled = !roleCanWrite(state.profile?.role);
  }
  const badge = $('#shiftStatusBadge');
  if (badge) {
    badge.textContent = state.currentShift?.members?.length ? `${state.currentShift.members.length} на смене` : 'смена не выбрана';
    badge.classList.toggle('active', Boolean(state.currentShift?.members?.length));
  }
  const meta = $('#shiftMeta');
  if (meta) {
    meta.textContent = state.currentShift
      ? `Начата ${new Date(state.currentShift.startedAt).toLocaleString('ru-RU')}. Последнее изменение: ${new Date(state.currentShift.updatedAt).toLocaleString('ru-RU')}.`
      : 'Состав ещё не выбран. Клиенты видят нейтральную заглушку.';
  }
  $('#endShift')?.toggleAttribute('disabled', !roleCanWrite(state.profile?.role) || !state.currentShift);
  $('#saveShift')?.toggleAttribute('disabled', !roleCanWrite(state.profile?.role));
}

async function loadShiftAdmin() {
  if (!roleCanAdmin(state.profile?.role)) return;
  const data = await api('/api/admin/shift');
  renderShiftAdmin(data);
}

async function saveShift() {
  const staffIds = $$('#shiftStaffOptions input[type="checkbox"]:checked').map((input) => input.value);
  if (!staffIds.length) throw new Error('Выберите хотя бы одного сотрудника или нажмите «Завершить смену».');
  const data = await api('/api/admin/shift', {
    method: 'PUT',
    body: JSON.stringify({ staffIds, note: $('#shiftNote')?.value?.trim() || '' })
  });
  state.currentShift = data.shift || null;
  await loadShiftAdmin();
  await loadStaffSession();
  toast('Состав смены сохранён');
  haptic('medium');
}

async function endShift() {
  if (!state.currentShift) return;
  if (!confirm('Завершить текущую смену? Клиентский блок будет очищен.')) return;
  await api('/api/admin/shift', { method: 'PUT', body: JSON.stringify({ staffIds: [], note: '' }) });
  state.currentShift = null;
  await loadShiftAdmin();
  await loadStaffSession();
  toast('Смена завершена');
}

function activeStaffName() {
  const source = state.activeStaff || state.profile;
  return [source?.firstName, source?.lastName].filter(Boolean).join(' ') || 'Бармен';
}

function renderStaffSession() {
  const staffName = $('#staffName');
  if (staffName) staffName.textContent = activeStaffName();
  const button = $('#changeStaffButton');
  if (button) button.textContent = state.activeStaff ? 'Сменить сотрудника / PIN' : 'Сотрудник / PIN';
  const list = $('#staffSessionList');
  if (list) {
    list.className = `staff-session-list${state.staffAvailable.length ? '' : ' empty-state'}`;
    list.innerHTML = state.staffAvailable.length ? state.staffAvailable.map((staff) => {
      const active = String(state.activeStaff?.id || '') === String(staff.id);
      const disabled = !staff.pinConfigured;
      return `<label class="staff-session-option ${disabled ? 'disabled' : ''}">
        <input type="radio" name="staff-session-user" value="${escapeHtml(staff.id)}" ${active ? 'checked' : ''} ${disabled ? 'disabled' : ''} />
        ${avatarInlineHtml(staff, 'avatar')}
        <div><b>${escapeHtml(staff.name || staff.firstName || 'Сотрудник')}</b><small>${disabled ? 'PIN ещё не задан владельцем' : 'PIN настроен'}</small></div>
      </label>`;
    }).join('') : 'В текущей смене нет сотрудников с ролью «Бармен».';
  }
  const clearButton = $('#clearStaffButton');
  if (clearButton) clearButton.classList.toggle('hidden', !state.activeStaff);
}

async function loadStaffSession() {
  if (!roleCanStaff(state.profile?.role)) return;
  try {
    const data = await api('/api/staff/session');
    state.staffAvailable = data.available || [];
    state.activeStaff = data.activeStaff || null;
    if (!state.activeStaff && state.staffSession) {
      state.staffSession = '';
      safeStorage.remove('pivnik_staff_session');
    }
    renderStaffSession();
    return data;
  } catch (error) {
    state.staffSession = '';
    state.activeStaff = null;
    safeStorage.remove('pivnik_staff_session');
    renderStaffSession();
    if (error.status !== 401 && error.status !== 403) throw error;
    return null;
  }
}

async function openStaffWorkspace() {
  if (!roleCanStaff(state.profile?.role)) return;
  await loadStaffSession();
  await loadStaffRecent({ silent: true });
  const memberIds = new Set((state.currentShift?.members || []).map((member) => String(member.id)));
  const currentUserOnShift = memberIds.has(String(state.profile?.id));
  if (!state.activeStaff && !currentUserOnShift) {
    renderStaffLockedState('Вы не выбраны в текущую смену. Клиентская часть приложения доступна без PIN.');
  }
}

function renderStaffLockedState(message = 'Для работы за стойкой выберите сотрудника и введите PIN.') {
  const list = $('#staffRecentOperations');
  if (list) { list.className = 'operation-list empty-state'; list.textContent = message; }
  if ($('#staffCancelQuota')) $('#staffCancelQuota').textContent = 'Клиентский профиль работает независимо от смены';
  $('#createSale')?.setAttribute('disabled', '');
}

async function activateStaff() {
  const selected = $('#staffSessionList input[name="staff-session-user"]:checked');
  const pin = $('#staffPinInput')?.value?.trim() || '';
  if (!selected) throw new Error('Выберите сотрудника.');
  if (!/^\d{4,6}$/.test(pin)) throw new Error('Введите PIN из 4–6 цифр.');
  const data = await api('/api/staff/activate', {
    method: 'POST',
    body: JSON.stringify({ userId: selected.value, pin }),
    headers: { 'x-staff-session': '' }
  });
  state.staffSession = data.token;
  state.activeStaff = data.staff;
  safeStorage.set('pivnik_staff_session', state.staffSession);
  $('#staffPinInput').value = '';
  renderStaffSession();
  closeModal('staffLoginModal');
  toast(`Смена: ${activeStaffName()}`);
  haptic('medium');
  await loadStaffRecent();
  updateCalculation();
}

function clearStaffSession() {
  state.staffSession = '';
  state.activeStaff = null;
  safeStorage.remove('pivnik_staff_session');
  renderStaffSession();
  closeModal('staffLoginModal');
  toast(`Используется текущий аккаунт ${PLATFORM_NAME}`);
}

function achievementRarityLabel(rarity) {
  return { common: 'Обычное', rare: 'Редкое', epic: 'Эпическое', legendary: 'Легендарное' }[rarity] || 'Достижение';
}

const ACHIEVEMENT_SVG_ICONS = {
  receipt: '<path d="M14 6h20v31l-3.4-2.6L27.2 37l-3.2-2.6L20.8 37l-3.4-2.6L14 37z"/><path d="m19 19 4 4 7-8"/>',
  banknote: '<rect x="6" y="13" width="36" height="22" rx="3.5"/><circle cx="24" cy="24" r="5.5"/><path d="M11 18.5v.1M37 29.5v.1"/>',
  triple: '<path d="M24 7c-6 0-10 4.6-10 10.5V25l-3.5 5.5h27L34 25v-7.5C34 11.6 30 7 24 7z"/><path d="M20 35a4 4 0 0 0 8 0"/>',
  pint: '<path d="M13 16h19v21a3 3 0 0 1-3 3H16a3 3 0 0 1-3-3z"/><path d="M32 21h3.5a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3H32"/><path d="M12 16c-1.5-4 2.5-7 6-5 1.8-3.5 7-3.5 8.5 0 3.5-1.5 6.5 1.5 5.5 5"/><path d="M19 23v10M26 23v10"/>',
  spark: '<path d="M24 6c1.2 9.5 4.5 12.8 14 18-9.5 5.2-12.8 8.5-14 18-1.2-9.5-4.5-12.8-14-18C19.5 18.8 22.8 15.5 24 6z"/>',
  'receipt-stack': '<path d="M17 9h17v27"/><path d="M12 13h20v27l-3.3-2.5L25.5 40l-3.2-2.5L19.2 40l-3.3-2.5L12 40z"/><path d="M17 21h10M17 27h10"/>',
  crown: '<path d="m8 34 2.5-17 8 7L24 11l5.5 13 8-7L40 34z"/><path d="M9 39h30"/>',
  'monthly-crown': '<path d="m9 35 2.2-14 7 5.8L24 16l5.8 10.8 7-5.8L39 35z"/><path d="M10 40h28"/><path d="m24 5 1.6 3.4 3.7.5-2.7 2.6.7 3.7L24 13.4l-3.3 1.8.7-3.7-2.7-2.6 3.7-.5z"/>',
  calendar: '<rect x="8" y="11" width="32" height="29" rx="4"/><path d="M8 20h32M16 7v8M32 7v8"/><path d="M16 27h.1M24 27h.1M32 27h.1M16 33h.1M24 33h.1"/>',
  bonus: '<circle cx="24" cy="24" r="16"/><circle cx="24" cy="24" r="11.5" stroke-width="1.2" opacity=".55"/><path d="M19.5 17.5h9M19.5 17.5v13h5.5a3.7 3.7 0 0 0 0-7.4h-5.5"/>',
  seal: '<path d="m24 6 4.2 3.8 5.6-.8 1.6 5.4 5 2.6-2 5.3 2 5.3-5 2.6-1.6 5.4-5.6-.8L24 42l-4.2-3.8-5.6.8-1.6-5.4-5-2.6 2-5.3-2-5.3 5-2.6 1.6-5.4 5.6.8z"/><circle cx="24" cy="24" r="6"/>',
  beta: '<path d="M24 5c6.5 4.5 9.5 12 8 21l-4 4.5h-8L16 26c-1.5-9 1.5-16.5 8-21z"/><circle cx="24" cy="17" r="3"/><path d="m16 26-5.5 6.5 7-1.5M32 26l5.5 6.5-7-1.5M21 35.5 24 42l3-6.5"/>',
  shield: '<path d="M24 6 38 11v11c0 9-6 16-14 20-8-4-14-11-14-20V11z"/><path d="M24 6v36M10.5 24H37.5" opacity=".55"/>'
};
const ACHIEVEMENT_SVG_BY_CODE = { 'beta-tester': 'beta', 'raise-shields': 'shield' };
const ACHIEVEMENT_SHARED_ICONS = new Set(['banknote', 'pint', 'receipt-stack', 'calendar']);

function achievementSvgIcon(item = {}) {
  const key = ACHIEVEMENT_SVG_ICONS[item.icon] ? item.icon : ACHIEVEMENT_SVG_BY_CODE[item.code];
  const body = ACHIEVEMENT_SVG_ICONS[key];
  if (!body) return '';
  const tier = ACHIEVEMENT_SHARED_ICONS.has(key) ? { common: 1, rare: 2, epic: 3 }[item.rarity] || 0 : 0;
  const pips = Array.from({ length: tier }, (_, index) => `<circle cx="${24 + (index - (tier - 1) / 2) * 6}" cy="44.5" r="1.5" fill="currentColor" stroke="none"/>`).join('');
  return `<svg class="ach-icon" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}${pips}</svg>`;
}

function achievementIconHtml(item = {}) {
  const svgIcon = achievementSvgIcon(item);
  if (svgIcon) return svgIcon;
  if (item.icon === 'all-seeing-eye' || item.code === 'creator') {
    return `<svg class="all-seeing-eye" viewBox="0 0 100 90" aria-hidden="true">
      <path class="eye-triangle" d="M50 5 95 82H5Z" />
      <path class="eye-shape" d="M22 51c8-11 18-16 28-16s20 5 28 16c-8 11-18 16-28 16S30 62 22 51Z" />
      <circle class="eye-pupil" cx="50" cy="51" r="8" />
    </svg>`;
  }
  if (item.icon === 'beta' || item.code === 'beta-tester') return '<span class="beta-achievement-icon">✦</span>';
  const symbols = {
    receipt: '▤',
    banknote: '₽',
    triple: 'III',
    pint: '♨',
    spark: '✦',
    shop: '◫',
    'receipt-stack': '▥',
    crown: '♛',
    calendar: '◷',
    bonus: 'Б',
    'monthly-crown': '♛',
    seal: '✺'
  };
  return `<span class="generic-achievement-icon">${symbols[item.icon] || '◆'}</span>`;
}

function renderProfileAchievements() {
  const holder = $('#profileAchievementShowcase');
  if (!holder) return;
  const achievements = state.profile?.achievements || [];
  const order = { legendary: 1, epic: 2, rare: 3, common: 4 };
  const sorted = [...achievements].sort((a, b) => (order[a.rarity] || 9) - (order[b.rarity] || 9));
  if (!sorted.length) {
    holder.innerHTML = '<button class="achievement-empty" id="achievementEmptyOpen" type="button">Открыть путь достижений <span>›</span></button>';
    $('#achievementEmptyOpen')?.addEventListener('click', openAchievementHub);
    return;
  }
  holder.innerHTML = sorted.map((item) => `<button class="profile-achievement-medal rarity-${escapeHtml(item.rarity)}" data-profile-achievement="${escapeHtml(item.code)}" type="button" title="${escapeHtml(item.title)}">
    <span>${achievementIconHtml(item)}</span><small>${escapeHtml(item.title)}</small>
  </button>`).join('');
  holder.querySelectorAll('[data-profile-achievement]').forEach((button) => button.addEventListener('click', () => {
    const selected = (state.profile?.achievements || []).find((item) => item.code === button.dataset.profileAchievement);
    state.achievementTab = selected?.rarity || 'common';
    openAchievementHub();
  }));
}

function achievementRewardLabel(item = {}) {
  if (Number(item.rewardBeerMl || 0) > 0) return '1 бесплатная пинта · 0,5 л';
  if (Number(item.rewardBonus || 0) > 0) return `+${fmt(item.rewardBonus)} бонусов`;
  return 'Особая награда';
}

const ACHIEVEMENTS_REFRESH_MS = 20_000;

function achievementRemainingLabel(item = {}) {
  if (item.earned || item.recurring || !item.progress) return '';
  const remaining = Math.max(0, Number(item.progress.target || 0) - Number(item.progress.current || 0));
  if (!remaining) return '';
  if (item.unit === 'rub') return `ещё ${fmt(Math.ceil(remaining / 100))} ₽`;
  if (item.unit === 'liter') return `ещё ${(remaining / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} л`;
  if (item.unit === 'bonus') return `ещё ${fmt(remaining)} бонусов`;
  return `ещё ${fmt(remaining)}`;
}

function nextAchievementGoal() {
  return state.achievements
    .filter((item) => !item.earned && !item.recurring && item.rarity !== 'legendary' && Number(item.progress?.percent || 0) > 0)
    .sort((a, b) => Number(b.progress.percent) - Number(a.progress.percent))[0] || null;
}

function achievementNextGoalHtml() {
  const goal = nextAchievementGoal();
  if (!goal) return '';
  const percent = Math.max(0, Math.min(100, Number(goal.progress.percent || 0)));
  return `<div class="achievement-next" data-achievement-next="${escapeHtml(goal.code)}">
      <span class="achievement-next-icon">${achievementIconHtml(goal)}</span>
      <div>
        <small>Ближайшая цель</small>
        <b>${escapeHtml(goal.title)}</b>
        <div class="achievement-progress"><i style="width:${percent}%"></i></div>
        <small>${escapeHtml(goal.progress.label || '')} · ${escapeHtml(achievementRemainingLabel(goal))}</small>
      </div>
      <strong>${fmt(percent)}%</strong>
    </div>`;
}

function renderAchievementCatalog() {
  const catalog = $('#achievementCatalog');
  if (!catalog) return;
  const rarity = state.achievementTab || 'common';
  $$('#achievementsModal [data-achievement-tab]').forEach((button) => button.classList.toggle('active', button.dataset.achievementTab === rarity));
  const items = state.achievements.filter((item) => item.rarity === rarity);
  if (rarity === 'legendary') {
    for (const item of state.profile?.achievements || []) {
      if (item.rarity === rarity && !items.some(entry => entry.code === item.code)) {
        items.push({ ...item, earned: true, locked: false });
      }
    }
  }
  if (!items.length) {
    const message = rarity === 'legendary'
      ? 'Загружаем легендарные квесты…'
      : state.achievementsLoaded
        ? 'Для этой редкости пока нет доступных достижений.'
        : 'Загружаем условия и ваш прогресс…';
    catalog.innerHTML = `<div class="achievement-catalog-empty">${escapeHtml(message)}</div>`;
    return;
  }
  const earnedCount = items.filter((item) => item.earned).length;
  catalog.innerHTML = `${rarity === 'legendary' ? '' : achievementNextGoalHtml()}<div class="achievement-summary">
      <span>${escapeHtml(achievementRarityLabel(rarity))}</span>
      <b>Получено ${earnedCount} · Всего ${items.length}</b>
    </div>
    <div class="achievement-grid">${items.map((item) => {
      const progress = item.progress || { percent: item.earned ? 100 : 0, label: item.earned ? 'Получено' : 'Уникальное условие' };
      const remaining = achievementRemainingLabel(item);
      return `<article class="achievement-tile ${item.earned ? 'earned' : 'locked'} rarity-${escapeHtml(item.rarity)}" data-achievement-code="${escapeHtml(item.code)}">
        <span class="achievement-tile-icon">${achievementIconHtml(item)}</span>
        <span class="achievement-state">${item.earned ? 'Получено' : `${fmt(progress.percent)}%`}</span>
        <b>${escapeHtml(item.title)}</b>
        <details><summary>Подробнее</summary><p>${escapeHtml(item.description || '')}</p></details>
        <div class="achievement-progress"><i style="width:${Math.max(0, Math.min(100, Number(progress.percent || 0)))}%"></i></div>
        <small>${escapeHtml(progress.label || '')}${remaining ? ` · ${escapeHtml(remaining)}` : ''}</small>
        <strong>${escapeHtml(achievementRewardLabel(item))}</strong>
      </article>`;
    }).join('')}</div>`;
}

function openAchievements(code = '') {
  if (code) {
    const item = (state.profile?.achievements || []).find((achievement) => achievement.code === code);
    if (item) state.achievementTab = item.rarity;
  }
  renderAchievementCatalog();
  openModal('achievementsModal');
  if (state.achievementsLoaded && Date.now() - Number(state.achievementsLoadedAt || 0) > ACHIEVEMENTS_REFRESH_MS) {
    void loadAchievements().catch((error) => console.warn('Achievement progress refresh skipped:', error));
  }
}

function renderAchievements() {
  renderProfileAchievements();
  const earned = state.profile?.achievements?.length || 0;
  const pending = state.profile?.unannouncedAchievements?.length || 0;
  if ($('#achievementCountHome')) $('#achievementCountHome').textContent = fmt(earned);
  if ($('#profileAchievementBadge')) $('#profileAchievementBadge').textContent = pending || earned;
  if ($('#statsAchievements')) $('#statsAchievements').textContent = fmt(earned);
}

async function loadAchievements() {
  const data = await api('/api/achievements');
  state.achievements = data.achievements || [];
  state.achievementsLoaded = true;
  state.achievementsLoadedAt = Date.now();
  if (state.profile) {
    state.profile.achievements = data.profileAchievements || state.profile.achievements || [];
    state.profile.unannouncedAchievements = data.unannouncedAchievements || [];
  }
  renderAchievements();
  renderAchievementCatalog();
  return state.achievements;
}

async function acknowledgeAchievement(code) {
  await api(`/api/me/achievements/${encodeURIComponent(code)}/ack`, { method: 'POST', body: '{}', retries: 0 });
  const item = state.profile?.achievements?.find((achievement) => achievement.grantCode === code || achievement.code === code);
  if (item) item.announced = true;
  state.profile.unannouncedAchievements = (state.profile.unannouncedAchievements || []).filter((achievement) => achievement.grantCode !== code);
  renderAchievements();
}

function maybeShowAchievementCelebration() {
  if (!state.profile?.termsAccepted) return;
  const queue = state.profile?.unannouncedAchievements || [];
  const item = queue[0];
  if (!item || $('#achievementCelebrationModal')?.classList.contains('open')) return;
  $('#achievementCelebrationIcon').innerHTML = achievementIconHtml(item);
  $('#achievementCelebrationRarity').textContent = `${achievementRarityLabel(item.rarity)} достижение`;
  $('#achievementCelebrationTitle').textContent = item.title;
  $('#achievementCelebrationDescription').textContent = item.description;
  $('#achievementCelebrationReward').textContent = achievementRewardLabel(item);
  $('#ackAchievementButton').dataset.achievementCode = item.grantCode || item.code;
  openModal('achievementCelebrationModal');
  haptic('heavy');
}

function renderProfile() {
  const profile = state.profile;
  if (!profile) return;
  // Service access is operational UI. Resolve it before optional profile rendering
  // so a later cosmetic/rendering failure cannot hide bartender/admin entrypoints.
  const hasStaffAccess = roleCanStaff(profile.role);
  const hasAdminAccess = roleCanAdmin(profile.role);
  $('#profileStaffNav')?.classList.toggle('hidden', !hasStaffAccess);
  $('#profileAdminNav')?.classList.toggle('hidden', !hasAdminAccess);
  $('#profileServiceAccess')?.classList.toggle('hidden', !hasStaffAccess && !hasAdminAccess);
  const fullName = [profile.firstName, profile.lastName].filter(Boolean).join(' ') || 'Гость Пивника';
  const profilePlatform = profile.platform || profile.provider || (IS_VK ? 'vk' : 'telegram');
  const platformLabel = profilePlatform === 'vk' ? 'VK' : 'Telegram';
  const linked = Array.isArray(profile.linkedPlatforms) ? profile.linkedPlatforms : [];
  $('#eyebrow').textContent = profilePlatform === 'vk' ? 'VK Mini App' : 'Telegram Mini App';
  if ($('#clientName')) $('#clientName').textContent = fullName;
  if ($('#profileName')) $('#profileName').textContent = fullName;
  if ($('#profileHandle')) $('#profileHandle').textContent = profile.username ? `@${profile.username} · ${platformLabel}` : platformLabel;
  if ($('#profileStatus')) $('#profileStatus').textContent = `${profile.status.name} · ${profile.status.bonusPercent}% начисление`;
  if ($('#profileServicesValue')) {
    $('#profileServicesValue').textContent = linked.includes('telegram') && linked.includes('vk')
      ? 'Telegram и VK связаны'
      : `Подключён ${platformLabel}`;
  }
  $('#clientBalance').textContent = profile.unlimitedBonus ? '∞' : compactBonus(profile.balance);
  $('#clientBalance').classList.toggle('unlimited-balance', Boolean(profile.unlimitedBonus));
  $('#clientBalance').title = profile.unlimitedBonus ? 'Безлимитный баланс' : `${fmt(profile.balance)} бонусов`;
  $('#statusName').textContent = profile.status.name;
  if ($('#bonusPercent')) $('#bonusPercent').textContent = `${profile.status.bonusPercent}%`;
  if ($('#bonusPercentMirror')) $('#bonusPercentMirror').textContent = `${profile.status.bonusPercent}%`;
  renderAvatarInto($('#profileAvatar'), profile);
  renderAvatarInto($('#profileAvatarMirror'), profile);
  const totalLiters = Number(profile.beer?.paidLitersTotal || 0);
  if ($('#totalLitersHome')) $('#totalLitersHome').textContent = fmtLiters(totalLiters);
  if ($('#statsTotalLiters')) $('#statsTotalLiters').textContent = fmtLiters(totalLiters);
  if ($('#statsSpend12m')) $('#statsSpend12m').textContent = `${fmt(profile.spend12m)} ₽`;
  renderAchievements();
  $('#staffName').textContent = activeStaffName();
  renderBeer(profile);

  const min = Number(profile.status.minSpend || 0);
  const next = profile.status.nextSpend;
  if (next) {
    const percentage = Math.max(0, Math.min(100, ((profile.spend12m - min) / (next - min)) * 100));
    const remaining = Math.max(0, next - profile.spend12m);
    $('#statusProgress').style.width = `${percentage}%`;
    $('#statusProgressText').textContent = `${fmt(profile.spend12m)} / ${fmt(next)} ₽`;
    $('#nextRewardText').textContent = `ещё ${fmt(remaining)} ₽`;
  } else {
    $('#statusProgress').style.width = '100%';
    $('#statusProgressText').textContent = 'Максимальный статус';
    $('#nextRewardText').textContent = '';
  }

  if (!roleCanStaff(profile.role) && $('[data-screen="staff"]').classList.contains('active')) switchScreen('client');
  if (!roleCanAdmin(profile.role) && $('[data-screen="admin"]').classList.contains('active')) switchScreen('client');
  const partnerView = profile.role === 'viewer';
  $('#adminRoleBadge').textContent = partnerView ? 'ПАРТНЁР' : 'ВЛАДЕЛЕЦ';
  $('#adminAccessLabel').textContent = partnerView ? 'Полный обзор · без изменений' : 'Полный доступ';
  if ($('#adminPanelTitle')) $('#adminPanelTitle').textContent = partnerView ? 'Партнёрский обзор' : 'Панель владельца';
  $$('.admin-write-only').forEach((element) => element.classList.toggle('hidden', !roleCanWrite(profile.role)));
  $$('.owner-only').forEach((element) => element.classList.toggle('hidden', !roleCanWrite(profile.role)));
  renderCurrentShift();
}

function renderStatuses() {
  const activeIndex = currentLevelIndex();
  $('#statusLevelsList').innerHTML = state.statuses.map((level, index) => {
    const reached = index <= activeIndex;
    const current = index === activeIndex;
    return `<article class="status-level ${current ? 'current' : ''} ${reached ? 'reached' : ''}">
      <div class="status-rank">${index + 1}</div>
      <div class="status-level-copy">
        <div class="status-level-head"><b>${escapeHtml(level.name)}</b>${current ? '<span>Ваш статус</span>' : ''}</div>
        <small>от ${fmt(level.min)} ₽ за 12 месяцев</small>
        <p>${level.bonusPercent}% бонусами${level.discountPercent ? ` · скидка ${level.discountPercent}%` : ''}</p>
      </div>
      <div class="status-level-mark">${current ? '●' : reached ? '✓' : '○'}</div>
    </article>`;
  }).join('');
}

function renderTransaction(transaction) {
  const cancelled = transaction.status === 'cancelled';
  const labels = {
    accrue: ['Начисление', '+'],
    redeem: ['Списание', '−'],
    adjustment: ['Корректировка', '±'],
    beer_gift: ['Подарочный литр', '🍺'],
    welcome: ['Приветственный бонус', '+'],
    shop: ['Покупка в магазине', '□'],
    achievement: ['Достижение', '◆']
  };
  const [mode, icon] = labels[transaction.mode] || ['Операция', '•'];
  let primary = `${fmt(transaction.checkAmount)} ₽`;
  let detail = '';
  if (transaction.mode === 'beer_gift') {
    primary = `${fmtLiters(transaction.beerGiftSpentLiters)} л`;
    detail = `Бесплатно выдано ${fmtLiters(transaction.beerGiftSpentLiters)} л разливного пива`;
  } else if (transaction.mode === 'welcome') {
    primary = `+${transaction.bonusEarned} Б`;
    detail = publicReleaseLabel(transaction.reason) || 'Бонус за первую регистрацию';
  } else if (transaction.mode === 'shop') {
    primary = `−${transaction.bonusSpent} Б`;
    detail = publicReleaseLabel(transaction.reason) || 'Товар из магазина';
  } else if (transaction.mode === 'achievement') {
    primary = Number(transaction.beerGiftEarnedLiters || 0) > 0
      ? `+${fmtLiters(transaction.beerGiftEarnedLiters)} л`
      : `+${transaction.bonusEarned} Б`;
    detail = publicReleaseLabel(transaction.reason) || 'Награда за достижение';
  } else if (transaction.mode === 'adjustment') {
    primary = `${transaction.bonusEarned ? '+' : '-'}${transaction.bonusEarned || transaction.bonusSpent} Б`;
    detail = publicReleaseLabel(transaction.reason) || 'Ручная корректировка';
  } else {
    const beerDetails = transaction.beerLiters > 0
      ? ` · пиво ${fmtLiters(transaction.beerLiters)} л${transaction.beerGiftEarnedLiters ? ` · подарок +${fmtLiters(transaction.beerGiftEarnedLiters)} л` : ''}`
      : '';
    detail = transaction.mode === 'redeem'
      ? `Списано ${transaction.bonusSpent} Б · начислено ${transaction.bonusEarned} Б${beerDetails}`
      : `Начислено ${transaction.bonusEarned} Б${Number(transaction.discount || 0) > 0 ? ` · скидка ${fmt(transaction.discount)} ₽` : ''}${beerDetails}`;
  }
  if (cancelled) detail = `ОТМЕНЕНО · ${transaction.cancelReason || 'причина указана в журнале'} · ${detail}`;
  const suspicious = transaction.isSuspicious ? '<span class="op-alert">проверить</span>' : '';
  return `<div class="op-row ${transaction.isSuspicious ? 'suspicious' : ''} ${cancelled ? 'cancelled' : ''}">
    <span class="op-icon">${icon}</span>
    <div><b>${mode}${cancelled ? '<span class="op-cancelled">отменено</span>' : ''}${suspicious}</b><small>${new Date(transaction.createdAt).toLocaleString('ru-RU')}<br>${escapeHtml(detail)}</small></div>
    <strong>${primary}</strong>
  </div>`;
}

async function refreshMe() {
  const data = await api('/api/me');
  applyProfilePayload(data);
  void loadSecondaryData();
  void refreshVisitProgress?.().catch(() => {});
  void loadWheelStatus().catch((error) => console.warn('Wheel status refresh skipped:', error));
}

async function waitForTelegramInitData(maxWaitMs = 2800) {
  const started = Date.now();
  while (Date.now() - started < maxWaitMs) {
    const bridge = refreshTelegramBridge();
    const initData = String(bridge?.initData || telegramInitDataFromUrl || '');
    if (initData) return initData;
    await delay(120);
  }
  return String(refreshTelegramBridge()?.initData || telegramInitDataFromUrl || '');
}

async function authenticate() {
  const initData = await waitForTelegramInitData(isAndroid ? 6000 : 2600);
  const payload = { initData };
  if (!initData && new URLSearchParams(location.search).get('demo') === '1') payload.demoTelegramId = '999000111';
  const data = await api('/api/auth', {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: { authorization: '' },
    retries: 0,
    timeoutMs: 7000
  });
  if (IS_VK && (typeof data.token !== 'string' || !data.token || !data.profile)) {
    throw Object.assign(new Error('Сервер не передал сессию и профиль.'), { code: 'INVALID_RESPONSE' });
  }
  state.token = data.token;
  safeStorage.set('pivnik_session', state.token);
  if (IS_VK) window.__PIVNIK_VK_DIAGNOSTICS__?.emit('VK_SESSION_RECEIVED');
  applyProfilePayload(data);
}

function renderCoreProfile() {
  applyTelegramChrome();
  try {
    renderProfile();
    renderStatuses();
  } catch (error) {
    console.error('Core profile render skipped:', error);
  }
}

let visitProgressMount;
let refreshVisitProgress;
function startVisitProgress() {
  if (IS_VK || visitProgressMount || !state.profile?.termsAccepted) return;
  visitProgressMount = Promise.resolve(window.__PIVNIK_HOME_READY__)
    .catch(() => {})
    .then(() => import('/assets/pivnik-winter/winter.js?v=9'))
    .then(({ mountVisitProgress }) => mountVisitProgress({
      renderFrame: (code) => avatarInlineHtml({ ...state.profile, profileFrame: code }, "winter-fitting"),
      fetchProgress: () => api('/api/me/visits', { retries: 0 }),
      fetchLeaderboard: (offset) => api(`/api/visits/leaderboard?offset=${offset}`, { retries: 0 }),
      onUpdated: () => {
        void refreshMe().catch(() => {});
        void showHistory().catch(() => {});
        haptic('heavy');
      },
      onError: (error) => toast(error.message),
      selectedFrame: () => state.profile?.profileFrame,
      applyFrame: async (code) => {
        if (!state.profile?.availableFrames?.some(frame => frame.code === code)) await refreshMe();
        if (!await applyOwnedFrame(code)) throw new Error('Профиль не принял эту рамку.');
        renderFrameStores();
      }
    }))
    .then((refresh) => { refreshVisitProgress = refresh; })
    .catch(() => { visitProgressMount = null; });
}

function applyProfilePayload(data) {
  if (!data?.profile) throw new Error('Сервер не передал профиль.');
  state.profile = data.profile;
  state.statuses = data.statuses || state.statuses || [];
  if (data.design) {
    try { applyDesign(data.design); }
    catch (error) { console.warn('Design update skipped:', error); }
  }
  renderCoreProfile();
  if (!IS_VK) startVisitProgress();
}

async function loadSecondaryData() {
  if (state.bootSecondaryStarted) return;
  state.bootSecondaryStarted = true;
  const jobs = [loadCurrentShift(), loadPromotions(), loadCatalog(), loadLeaderboard(), loadAchievements(), loadShopContact(), loadWalletConfig()];
  jobs.push(loadWheelStatus());
  const results = await Promise.allSettled(jobs);
  const failures = results.filter((item) => item.status === 'rejected');
  failures.forEach((item) => console.warn('Optional startup data skipped:', item.reason));
  if (roleCanStaff(state.profile?.role)) {
    try {
      await loadStaffSession();
      await loadStaffRecent({ silent: true });
    } catch (staffError) {
      console.warn('Staff workspace preload skipped:', staffError);
      state.staffSession = '';
      state.activeStaff = null;
      safeStorage.remove('pivnik_staff_session');
      renderStaffSession();
    }
  }
  if (failures.length && navigator.onLine) toast('Часть разделов обновится при следующем открытии');
}

async function hydrateAfterBoot() {
  try {
    const data = await api('/api/me', { retries: 0, timeoutMs: 9000 });
    applyProfilePayload(data);
  } catch (error) {
    console.warn('Full profile hydration skipped:', error);
  }
  if (state.profile?.termsAccepted) void loadSecondaryData();
}

function schedulePostBootHydration() {
  window.setTimeout(() => {
    void hydrateAfterBoot();
  }, 0);
}

function blockUnacceptedAction(event) {
  if (state.profile?.termsAccepted) return;
  const consentSafeTarget = event.target?.closest?.(
    '#consentModal, #helpModal, #deleteAccountModal, #deleteAccountFromConsent, #openSpaceverseBusiness, #halloweenToBusiness, .spaceverse-business-screen'
  );
  if (consentSafeTarget) return;
  const interactive = event.target?.closest?.(
    '#appShell button, #appShell a, #appShell input, #appShell select, #appShell textarea, #appShell [role="button"]'
  );
  if (!interactive) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  openModal('consentModal');
}

async function boot() {
  if (bootInFlight) return bootInFlight;
  bootInFlight = (async () => {
    clearBootError();
    bootCompleted = false;
    if (IS_VK) window.__PIVNIK_VK_DIAGNOSTICS__?.begin();
    try {
      refreshTelegramBridge();
      $('#bootText').textContent = 'Подключаем бонусный счёт…';
      if (state.token) {
        try {
          const bootstrap = await api('/api/bootstrap', { retries: 0, timeoutMs: 6000 });
          applyProfilePayload(bootstrap);
        } catch (error) {
          // A transport failure does not invalidate a signed session. In VK an
          // unnecessary re-auth can strand a warm WebView with expired launch params.
          if (IS_VK && error?.status !== 401) throw error;
          if (IS_VK) window.__PIVNIK_VK_DIAGNOSTICS__?.emit('VK_SESSION_REJECTED', { status: error.status });
          console.warn('Stored session rejected:', error);
          state.token = '';
          safeStorage.remove('pivnik_session');
        }
      }
      if (!state.token) {
        $('#bootText').textContent = `Проверяем доступ в ${PLATFORM_NAME}…`;
        await authenticate();
      }
      $('#bootText').textContent = 'Открываем профиль…';
      renderCoreProfile();
      await finishBoot();
      closeModal('consentModal');
      closeModal('profileSetupModal');
      schedulePostBootHydration();
    } catch (error) {
      const diagnostics = IS_VK ? window.__PIVNIK_VK_DIAGNOSTICS__ : null;
      diagnostics?.emit('VK_BOOT_FAIL', { status: error?.status, code: diagnostics.errorCode(error) });
      console.error('Boot failed:', error);
      const message = error?.status === 401
        ? (IS_VK
            ? `Не удалось войти в VK: ${error?.message || 'параметры запуска не подтверждены.'}`
            : 'Telegram не передал данные входа. Закройте окно и откройте приложение ещё раз.')
        : (error?.message || 'Не удалось загрузить приложение.');
      showBootActions(message);
    }
  })();
  try { await bootInFlight; }
  finally { bootInFlight = null; }
}

async function acceptTerms() {
  const button = $('#acceptTerms');
  if (button) button.disabled = true;
  try {
    const data = await api('/api/me/consent', {
      method: 'POST',
      body: '{}',
      timeoutMs: 7000,
      headers: { 'x-pivnik-explicit-consent': '1' }
    });
    if (data?.profile) state.profile = data.profile;
    closeModal('consentModal');
    renderProfile();
    startVisitProgress();
    toast('Правила приняты');
    void loadSecondaryData();
  } finally {
    if (button) button.disabled = false;
  }
}

async function claimBetaTesterReward() {
  try {
    const data = await api('/api/me/beta-tester/claim', { method: 'POST', body: '{}', timeoutMs: 7000 });
    if (data?.profile) {
      state.profile = data.profile;
      renderProfile();
    }
  } catch (error) {
    console.warn('Beta tester reward claim skipped:', error);
  }
}

async function createQr() {
  const data = await api('/api/me/qr', { method: 'POST', body: '{}' });
  state.qr = data;
  $('#qrImage').src = data.image;
  $('#qrToken').textContent = data.shortCode;
}

async function showQr() {
  openModal('qrModal');
  await Promise.all([createQr(), loadWalletConfig()]);
}

async function copyQrCode() {
  const code = state.qr?.shortCode || $('#qrToken').textContent;
  try {
    await navigator.clipboard.writeText(code);
    toast('Короткий код скопирован');
  } catch {
    toast(`Код: ${code}`);
  }
}

function historyMatchesTab(transaction, tab = state.historyTab) {
  if (tab === 'rewards') return ['beer_gift', 'shop', 'achievement'].includes(transaction.mode);
  if (tab === 'bonuses') return ['accrue', 'redeem', 'welcome', 'adjustment'].includes(transaction.mode);
  return ['accrue', 'redeem', 'shop'].includes(transaction.mode);
}

function renderHistoryTab() {
  const list = $('#historyList');
  if (!list) return;
  $$('.history-tabs [data-history-tab]').forEach((button) => {
    button.classList.toggle('active', button.dataset.historyTab === state.historyTab);
  });
  const transactions = state.transactions.filter((transaction) => historyMatchesTab(transaction));
  list.className = `operation-list${transactions.length ? '' : ' empty-state'}`;
  list.innerHTML = transactions.length ? transactions.map(renderTransaction).join('') : 'В этом разделе пока нет операций';
}

async function showHistory() {
  const data = await api('/api/me/transactions');
  state.transactions = data.transactions || [];
  renderHistoryTab();
}

function notificationPreferences() {
  const raw = safeStorage.get('pivnik_notification_preferences');
  if (!raw) return { achievements: true, bonuses: true, promotions: false };
  try {
    return { achievements: true, bonuses: true, promotions: false, ...JSON.parse(raw) };
  } catch (_) {
    return { achievements: true, bonuses: true, promotions: false };
  }
}

async function renderNotificationPreferences() {
  const preferences = notificationPreferences();
  if ($('#notifyAchievements')) $('#notifyAchievements').checked = preferences.achievements !== false;
  if ($('#notifyBonuses')) $('#notifyBonuses').checked = preferences.bonuses !== false;
  if ($('#notifyPromotions')) $('#notifyPromotions').checked = false;

  const config = await api('/api/me/messaging-config', { retries: 0, timeoutMs: 6000 });
  // Promo messages go to every guest who has not turned them off (owner's choice, 2026-10-07).
  if ($('#notifyPromotions')) $('#notifyPromotions').checked = config?.marketingOptIn === true || !config?.marketingOptOutAt;
}

async function saveNotificationPreferences() {
  const preferences = {
    achievements: Boolean($('#notifyAchievements')?.checked),
    bonuses: Boolean($('#notifyBonuses')?.checked),
    promotions: Boolean($('#notifyPromotions')?.checked)
  };

  await api('/api/me/marketing-consent', {
    method: 'POST',
    body: JSON.stringify({ enabled: preferences.promotions }),
    retries: 0,
    timeoutMs: 7000
  });
  safeStorage.set('pivnik_notification_preferences', JSON.stringify(preferences));

  let vkPermissionWarning = '';
  if (IS_VK && preferences.promotions) {
    try {
      const config = await api('/api/me/messaging-config', { retries: 0, timeoutMs: 6000 });
      if (config?.vkCommunityId && typeof window.__PIVNIK_VK_REQUEST_COMMUNITY_MESSAGES__ === 'function') {
        await window.__PIVNIK_VK_REQUEST_COMMUNITY_MESSAGES__(config.vkCommunityId);
      }
    } catch (error) {
      console.warn('VK community messages permission was not granted:', error?.message || error);
      vkPermissionWarning = 'Согласие сохранено, но VK не разрешил сообщения сообщества.';
    }
  }

  closeModal('notificationsModal');
  toast(vkPermissionWarning || (preferences.promotions
    ? 'Сообщения об акциях включены'
    : 'Сообщения об акциях отключены'));
}

function openConnectedServices() {
  const accountLinkButton = $('#openAccountLink');
  if (accountLinkButton) accountLinkButton.click();
  else toast('Раздел привязки ещё загружается');
}

async function deleteOwnAccount() {
  const confirmation = String($('#deleteAccountConfirm')?.value || '').trim().toUpperCase();
  if (confirmation !== 'УДАЛИТЬ') throw new Error('Введите слово «УДАЛИТЬ».');
  await api('/api/me/account', {
    method: 'DELETE',
    body: JSON.stringify({ confirmation: 'УДАЛИТЬ' }),
    retries: 0,
    timeoutMs: 9000
  });
  safeStorage.remove('pivnik_session');
  safeStorage.remove('pivnik_staff_session');
  safeStorage.remove('pivnik_notification_preferences');
  state.token = '';
  state.profile = null;
  closeModal('deleteAccountModal');
  toast('Аккаунт удалён');
  window.setTimeout(() => window.location.reload(), 900);
}

async function resolveQr(payload) {
  const data = await api('/api/staff/qr/resolve', { method: 'POST', body: JSON.stringify({ payload }) });
  state.resolvedClient = { qrToken: data.qrToken, shortCode: data.shortCode, profile: data.client };
  $('#staffVisitControls')?.classList.add('hidden');
  void loadStaffVisitProgress(state.resolvedClient).catch(() => {});
  $('#scanClient').classList.add('hidden');
  $('#manualCodeButton').classList.add('hidden');
  $('#clientFound').classList.remove('hidden');
  $('#foundName').textContent = `${data.client.firstName} · ${data.client.status.name}`;
  $('#foundMeta').textContent = `${fmt(data.client.balance)} бонусов · ${data.client.status.bonusPercent}% начисление`;
  $('#foundCode').textContent = data.shortCode || data.client.qrShortCode || '';
  renderAvatarInto($('#foundAvatar'), data.client);
  updateResolvedBeer(data.client);
  updateCalculation();
  haptic('medium');
}

async function loadStaffVisitProgress(client) {
  if (IS_VK || !$('#staffVisitControls')) return;
  const { VISIT_REWARDS } = await import('/assets/pivnik-winter/visit-rewards.js?v=2');
  if (state.resolvedClient !== client) return;
  const controls = $('#staffVisitControls');
  const status = $('#staffVisitStatus');
  const retry = $('#staffVisitRetry');
  const pickups = $('#staffVisitPickups');
  const verified = $('#staffVisitAge');
  let progress;
  let busy = false;
  verified.checked = false;
  controls.classList.remove('hidden');

  async function submit(action, milestone) {
    if (busy || state.resolvedClient !== client) return;
    busy = true;
    retry.disabled = true;
    for (const button of pickups.querySelectorAll('button')) button.disabled = true;
    try {
      const result = await api('/api/staff/visits', {
        method: 'POST',
        retries: 0,
        body: JSON.stringify({
          action, milestone, qrToken: client.qrToken,
          ageVerified: verified.checked, receiptConfirmed: verified.checked
        })
      });
      if (state.resolvedClient !== client) return;
      progress = result;
      if (action === 'deliver') {
        verified.checked = false;
        toast(result.changed ? 'Выдача подарка сохранена' : 'Подарок уже выдан');
      }
    } catch (error) {
      if (state.resolvedClient === client) toast(error.message);
    } finally {
      busy = false;
      if (state.resolvedClient === client) render();
    }
  }

  function render() {
    status.textContent = progress
      ? `Визитов: ${progress.visits}${progress.markedToday ? ' · сегодня засчитано' : ''}`
      : 'Прогресс пока недоступен';
    retry.hidden = Boolean(progress);
    retry.disabled = false;
    const available = VISIT_REWARDS.filter(({ pickup, visits }) =>
      pickup && progress?.visits >= visits && !progress.delivered.includes(visits));
    $('#staffVisitAgeLabel').classList.toggle('hidden', available.length === 0);
    pickups.replaceChildren(...available.map((reward) => {
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'secondary';
      action.textContent = 'Отметить выдачу · ' + reward.pickup;
      action.disabled = !verified.checked;
      action.addEventListener('click', () => void submit('deliver', reward.visits));
      return action;
    }));
  }

  verified.onchange = () => { if (!busy) render(); };
  retry.onclick = () => void submit('status');
  pickups.replaceChildren();
  $('#staffVisitAgeLabel').classList.add('hidden');
  status.textContent = 'Загружаем визиты…';
  await submit('status');
}

function scanQr() {
  const bridge = refreshTelegramBridge();
  const supported = Boolean(
    bridge
    && typeof bridge.showScanQrPopup === 'function'
    && (!bridge.isVersionAtLeast || bridge.isVersionAtLeast('6.4'))
  );

  if (!supported) {
    toast(`Сканер ${PLATFORM_NAME} недоступен. Введите короткий код вручную.`);
    setTimeout(manualCode, 80);
    return;
  }

  let resolving = false;
  const closeScanner = () => {
    try { bridge.closeScanQrPopup?.(); } catch (_) {}
  };

  try {
    bridge.showScanQrPopup({ text: 'Наведите камеру на QR-код клиента' }, (text) => {
      const payload = String(text || '').trim();
      if (!payload || resolving) return false;

      resolving = true;
      toast('QR найден. Проверяем клиента…');
      resolveQr(payload)
        .then(() => {
          closeScanner();
          toast('Клиент найден');
        })
        .catch((error) => {
          resolving = false;
          toast(error?.message || 'QR не распознан. Попробуйте ещё раз.');
        });

      // Не закрываем камеру до ответа сервера. Это позволяет повторно
      // отсканировать код, если он оказался чужим или повреждённым.
      return false;
    });
  } catch (error) {
    console.warn(`${PLATFORM_NAME} QR scanner failed:`, error);
    toast('Не удалось открыть камеру. Введите короткий код вручную.');
    setTimeout(manualCode, 80);
  }
}

function manualCode() {
  const code = prompt('Введите короткий код клиента, например PVK-AB12-CD34:');
  if (code?.trim()) resolveQr(code.trim()).catch((error) => toast(error.message));
}

function clearResolvedClient() {
  state.resolvedClient = null;
  $('#staffVisitControls')?.classList.add('hidden');
  $('#scanClient').classList.remove('hidden');
  $('#manualCodeButton').classList.remove('hidden');
  $('#clientFound').classList.add('hidden');
  hideOperationResult();
  updateCalculation();
}

function staffRecentHtml(transaction, quota) {
  const cancelled = transaction.status === 'cancelled';
  const canCancel = !cancelled && ['accrue', 'redeem', 'beer_gift', 'shop'].includes(transaction.mode) && quota?.active && quota.remaining > 0;
  const type = transaction.mode === 'beer_gift' ? 'Подарок' : transaction.mode === 'shop' ? 'Магазин' : transaction.mode === 'redeem' ? 'Списание' : 'Начисление';
  const value = transaction.mode === 'beer_gift' ? `${fmtLiters(transaction.beerGiftSpentLiters)} л` : transaction.mode === 'shop' ? `${transaction.bonusSpent} Б` : `${fmt(transaction.checkAmount)} ₽`;
  return `<div class="op-row staff-recent-op ${cancelled ? 'cancelled' : ''}">
    <span class="op-icon">${cancelled ? '×' : '✓'}</span>
    <div><b>${escapeHtml(transaction.clientName || 'Клиент')} · ${type}</b><small>${new Date(transaction.createdAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}${cancelled ? `<br>Отменено: ${escapeHtml(transaction.cancelReason || '')}` : ''}</small></div>
    <strong>${value}</strong>
    ${canCancel ? `<button class="text-btn danger-text cancel-operation-button" data-staff-cancel="${transaction.id}" type="button">Отменить</button>` : ''}
  </div>`;
}

function renderStaffRecent(data) {
  state.staffRecent = data.transactions || [];
  const quota = data.quota || { active: false, limit: 3, used: 0, remaining: 0 };
  if ($('#staffCancelQuota')) $('#staffCancelQuota').textContent = quota.active
    ? `Отмены: ${quota.used} из ${quota.limit} · осталось ${quota.remaining}`
    : 'Отмены доступны только в активной смене';
  const list = $('#staffRecentOperations');
  if (!list) return;
  list.className = `operation-list${state.staffRecent.length ? '' : ' empty-state'}`;
  list.innerHTML = state.staffRecent.length ? state.staffRecent.map((tx) => staffRecentHtml(tx, quota)).join('') : 'Операций этой смены пока нет';
  list.querySelectorAll('[data-staff-cancel]').forEach((button) => button.addEventListener('click', async () => {
    const reason = prompt('Причина отмены операции:');
    if (!reason?.trim()) return;
    try {
      const result = await api(`/api/staff/transactions/${button.dataset.staffCancel}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim(), requestKey: requestId() })
      });
      if (state.resolvedClient?.profile?.id === result.client?.id) {
        state.resolvedClient.profile = result.client;
        $('#foundMeta').textContent = `${fmt(result.client.balance)} бонусов · ${result.client.status.bonusPercent}% начисление`;
        updateResolvedBeer(result.client);
      }
      toast('Операция отменена');
      await Promise.all([loadStaffRecent(), loadLeaderboard()]);
    } catch (error) { toast(error.message); }
  }));
}

async function loadStaffRecent({ silent = false } = {}) {
  if (!roleCanStaff(state.profile?.role)) return;
  try {
    const data = await api('/api/staff/recent');
    renderStaffRecent(data);
    return data;
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      state.staffSession = '';
      state.activeStaff = null;
      safeStorage.remove('pivnik_staff_session');
      renderStaffSession();
      renderStaffLockedState(error.message || 'Сотрудник не находится на смене.');
      if (!silent) openModal('staffLoginModal');
      return null;
    }
    throw error;
  }
}

function updateCalculation() {
  const amount = Number(String($('#saleAmount').value || '').replace(',', '.')) || 0;
  const client = state.resolvedClient?.profile;
  const isGift = state.mode === 'beerGift';
  const isShop = state.mode === 'shop';
  const shopItem = state.catalog.find((item) => item.code === state.selectedShopItem && item.active);
  let cash = (isGift || isShop) ? 0 : amount;
  let earn = 0;
  if (client && amount > 0 && !isGift && !isShop) {
    if (state.mode === 'accrue') {
      const discount = amount * client.status.discountPercent / 100;
      cash = amount - discount;
      earn = Math.floor(cash * client.status.bonusPercent / 100);
    } else {
      const max = Math.min(client.balance, Math.floor(amount * 0.30));
      const requested = Math.min(max, Math.max(0, Math.floor(Number($('#bonusToSpend').value || max))));
      $('#bonusToSpend').max = String(max);
      $('#redeemHint').textContent = `Можно списать до ${fmt(max)} бонусов`;
      cash = amount - requested;
      earn = Math.floor(cash * client.status.bonusPercent / 100);
    }
  }
  $('#cashDue').textContent = (isGift || isShop) ? '0 ₽' : `${fmt(Math.max(0, cash))} ₽`;
  $('#bonusEarn').textContent = isGift ? 'подарок' : isShop ? `−${fmt(shopItem?.bonusPrice || 0)} Б` : `+${fmt(earn)}`;
  const giftAvailable = Number(client?.beer?.giftLitersBalance || 0) >= Number(state.selectedGiftLiters || 0.5);
  const shopAvailable = Boolean(client && shopItem && Number(client.balance || 0) >= Number(shopItem.bonusPrice || 0));
  const beerConfirmed = state.beerVolumeConfirmed;
  $('#createSale').disabled = isGift
    ? !(client && giftAvailable && !state.saleBusy)
    : isShop ? !(shopAvailable && !state.saleBusy)
      : !(amount > 0 && client && beerConfirmed && !state.saleBusy);
  const beerHint = $('#beerVolumeHint');
  if (beerHint && !isGift && !isShop) {
    beerHint.textContent = beerConfirmed
      ? `Учтём ${fmtLiters(Number(String($('#beerLiters').value || '0').replace(',', '.')) || 0)} л`
      : 'Обязательно выберите объём или «Без разливного»';
    beerHint.classList.toggle('confirmed', beerConfirmed);
  }
  $('#createSale').textContent = state.saleBusy
    ? 'Проводим…'
    : isGift ? `Выдать ${fmtLiters(state.selectedGiftLiters)} л бесплатно`
      : isShop ? shopItem ? `Списать ${fmt(shopItem.bonusPrice)} Б и выдать` : 'Выберите товар'
        : state.mode === 'redeem' ? 'Списать бонусы' : 'Начислить бонусы';
  $('#saleAmount').disabled = isGift || isShop;
  $('#beerLiters').disabled = isGift || isShop;
  $('.staff-step')?.classList.toggle('gift-operation-active', isGift || isShop);
}

function showOperationResult(transaction, client) {
  const element = $('#operationResult');
  const isRedeem = transaction.mode === 'redeem';
  const isGift = transaction.mode === 'beer_gift';
  const isShop = transaction.mode === 'shop';
  const title = isShop ? 'Товар выдан' : isGift ? 'Подарок выдан' : isRedeem ? 'Бонусы списаны' : 'Операция проведена';
  const beerLine = transaction.beerLiters > 0
    ? `<br>Учтено пива: ${fmtLiters(transaction.beerLiters)} л${transaction.beerGiftEarnedLiters ? ` · подарок +${fmtLiters(transaction.beerGiftEarnedLiters)} л` : ''}`
    : '';
  const detail = isShop
    ? `${escapeHtml(publicReleaseLabel(transaction.reason) || 'Товар')} · −${transaction.bonusSpent} Б`
    : isGift
      ? `−${fmtLiters(transaction.beerGiftSpentLiters)} л подарка`
      : isRedeem
        ? `−${transaction.bonusSpent} Б · +${transaction.bonusEarned} Б${beerLine}`
        : `+${transaction.bonusEarned} Б${beerLine}`;
  const footer = isGift
    ? `Осталось подарочного объёма: ${fmtLiters(client.beer?.giftLitersBalance)} л`
    : `Новый баланс: ${fmt(client.balance)} Б`;
  element.innerHTML = `<span class="result-check">✓</span><div><b>${title}</b><small>${escapeHtml(client.firstName)} · ${detail}<br>${footer}</small></div>`;
  element.classList.remove('hidden');
  clearTimeout(state.operationResultTimer);
  state.operationResultTimer = setTimeout(() => element.classList.add('hidden'), 6500);
}

function hideOperationResult() {
  $('#operationResult')?.classList.add('hidden');
}

async function createSale() {
  if (state.saleBusy || !state.resolvedClient) return;
  const amount = Number(String($('#saleAmount').value || '').replace(',', '.')) || 0;
  const beerLiters = Number(String($('#beerLiters').value || '').replace(',', '.')) || 0;
  const isGift = state.mode === 'beerGift';
  const isShop = state.mode === 'shop';
  if (!isGift && !isShop && !state.beerVolumeConfirmed) {
    toast('Выберите объём разливного или «Без разливного»');
    $('#beerLiters')?.focus();
    return;
  }
  state.saleBusy = true;
  updateCalculation();
  try {
    const path = isGift ? '/api/staff/beer-gift' : isShop ? '/api/staff/shop/purchase' : '/api/staff/transactions';
    const body = isGift ? {
      qrToken: state.resolvedClient.qrToken,
      giftLiters: state.selectedGiftLiters,
      requestKey: requestId()
    } : isShop ? {
      qrToken: state.resolvedClient.qrToken,
      itemCode: state.selectedShopItem,
      requestKey: requestId()
    } : {
      qrToken: state.resolvedClient.qrToken,
      amount,
      beerLiters,
      mode: state.mode,
      bonusToSpend: Number($('#bonusToSpend').value || 0),
      requestKey: requestId()
    };
    const data = await api(path, { method: 'POST', body: JSON.stringify(body) });
    showOperationResult(data.transaction, data.client);
    const message = isShop
      ? `Списано ${data.transaction.bonusSpent} Б · товар выдан`
      : isGift
        ? `Выдано ${fmtLiters(data.transaction.beerGiftSpentLiters)} л бесплатно`
        : state.mode === 'redeem'
          ? `Списано ${data.transaction.bonusSpent} бонусов`
          : data.transaction.beerGiftEarnedLiters
            ? `Начислено ${data.transaction.bonusEarned} Б и ${fmtLiters(data.transaction.beerGiftEarnedLiters)} л подарка`
            : `Начислено ${data.transaction.bonusEarned} бонусов`;
    toast(message);
    haptic('medium');
    $('#saleAmount').value = '';
    $('#beerLiters').value = '';
    state.beerVolumeConfirmed = false;
    $$('[data-beer-liters]').forEach((item) => item.classList.remove('active'));
    $('#bonusToSpend').value = '';
    state.resolvedClient = { ...state.resolvedClient, profile: data.client };
    $('#foundMeta').textContent = `${fmt(data.client.balance)} бонусов · ${data.client.status.bonusPercent}% начисление`;
    updateResolvedBeer(data.client);
    void loadStaffVisitProgress(state.resolvedClient).catch(() => {});
    if (state.profile?.id === data.client.id) {
      state.profile = data.client;
      renderProfile();
    }
    await Promise.all([loadStaffRecent(), loadLeaderboard()]);
  } finally {
    state.saleBusy = false;
    updateCalculation();
  }
}

function fillDesignForm(design) {
  if (!design) return;
  $$('[data-design-color]').forEach((input) => input.value = design.colors?.[input.dataset.designColor] || '#000000');
  $$('[data-design-text]').forEach((input) => input.value = design.texts?.[input.dataset.designText] || '');
  $$('[data-design-section]').forEach((input) => input.checked = Boolean(design.sections?.[input.dataset.designSection]));
  $$('[data-design-theme]').forEach((input) => input.checked = design.theme === input.dataset.designTheme);
  $('[data-design-radius]').value = String(design.radius || 20);
  $('#radiusValue').textContent = String(design.radius || 20);
}

function readDesignForm() {
  const design = structuredClone(state.adminSettings?.draft || state.design);
  design.colors ||= {};
  design.texts ||= {};
  design.sections ||= {};
  $$('[data-design-color]').forEach((input) => design.colors[input.dataset.designColor] = input.value);
  $$('[data-design-text]').forEach((input) => design.texts[input.dataset.designText] = input.value.trim());
  $$('[data-design-section]').forEach((input) => design.sections[input.dataset.designSection] = input.checked);
  const themeInputs = $$('[data-design-theme]');
  if (themeInputs.length) {
    const seasonalTheme = themeInputs.find((input) => input.checked);
    if (seasonalTheme) design.theme = seasonalTheme.dataset.designTheme;
    else delete design.theme;
  }
  design.radius = Number($('[data-design-radius]').value || 20);
  return design;
}

async function saveDraft() {
  const design = readDesignForm();
  await api('/api/admin/design/draft', { method: 'PUT', body: JSON.stringify({ design }) });
  state.adminSettings.draft = design;
  applyDesign(design);
  toast('Черновик сохранён');
}

async function publishDesign() {
  await saveDraft();
  const data = await api('/api/admin/design/publish', { method: 'POST', body: '{}' });
  state.adminSettings.published = data.design;
  applyDesign(data.design);
  toast('Дизайн опубликован для всех');
}

function adminTransactionHtml(transaction) {
  const client = transaction.clientName || 'Клиент';
  const staff = transaction.staffName || 'Система';
  const cancelled = transaction.status === 'cancelled';
  const type = transaction.mode === 'beer_gift' ? 'Подарочный литр'
    : transaction.mode === 'shop' ? 'Магазин'
      : transaction.mode === 'welcome' ? 'Приветственный бонус'
        : transaction.mode === 'redeem' ? 'Списание'
          : transaction.mode === 'adjustment' ? 'Корректировка' : 'Начисление';
  const beerInfo = transaction.mode === 'beer_gift'
    ? ` · −${fmtLiters(transaction.beerGiftSpentLiters)} л подарка`
    : transaction.beerLiters ? ` · ${fmtLiters(transaction.beerLiters)} л${transaction.beerGiftEarnedLiters ? ` · +${fmtLiters(transaction.beerGiftEarnedLiters)} л подарка` : ''}` : '';
  const canCancel = roleCanWrite(state.profile?.role) && !cancelled && ['accrue', 'redeem', 'beer_gift', 'shop'].includes(transaction.mode);
  return `<div class="op-row admin-op ${transaction.isSuspicious ? 'suspicious' : ''} ${cancelled ? 'cancelled' : ''}">
    <span class="op-icon">${cancelled ? '×' : transaction.mode === 'beer_gift' ? '🍺' : transaction.mode === 'shop' ? '□' : transaction.mode === 'redeem' ? '−' : transaction.mode === 'adjustment' ? '±' : '+'}</span>
    <div><b>${escapeHtml(client)}${cancelled ? '<span class="op-cancelled">отменено</span>' : ''}${transaction.isSuspicious ? '<span class="op-alert">проверить</span>' : ''}</b><small>${new Date(transaction.createdAt).toLocaleString('ru-RU')} · ${escapeHtml(staff)}<br>${type} · +${transaction.bonusEarned} / −${transaction.bonusSpent} Б${beerInfo}${cancelled ? `<br>Причина: ${escapeHtml(transaction.cancelReason || '')}` : ''}</small></div>
    <strong>${transaction.mode === 'beer_gift' ? `${fmtLiters(transaction.beerGiftSpentLiters)} л` : transaction.mode === 'shop' ? `${transaction.bonusSpent} Б` : `${fmt(transaction.checkAmount)} ₽`}</strong>
    ${canCancel ? `<button class="text-btn danger-text admin-cancel-button" data-admin-cancel="${transaction.id}" type="button">Отменить</button>` : ''}
  </div>`;
}

function bindAdminTransactionActions(root) {
  root?.querySelectorAll('[data-admin-cancel]').forEach((button) => button.addEventListener('click', async () => {
    const reason = prompt('Причина отмены операции владельцем:');
    if (!reason?.trim()) return;
    try {
      await api(`/api/admin/transactions/${button.dataset.adminCancel}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim(), requestKey: requestId() })
      });
      toast('Операция отменена');
      await Promise.all([loadAdmin(), loadLeaderboard()]);
      if ($('#adminTransactionsModal')?.classList.contains('open')) await openAllTransactions();
    } catch (error) { toast(error.message); }
  }));
}

function renderAdminTransactions(transactions, target = '#adminOperations') {
  const root = $(target);
  if (!root) return;
  root.className = `operation-list${transactions.length ? '' : ' empty-state'}`;
  root.innerHTML = transactions.length ? transactions.map(adminTransactionHtml).join('') : 'Операций пока нет';
  bindAdminTransactionActions(root);
}

function inquiryStatusLabel(status) {
  return status === 'answered' ? 'Отвечено' : status === 'order' ? 'Заказ оформлен' : 'Новое';
}

function renderInquiries(items, target = '#adminInquiries', compact = false) {
  const root = $(target);
  if (!root) return;
  root.className = `inquiry-list${items.length ? '' : ' empty-state'}`;
  root.innerHTML = items.length ? items.map((item) => {
    const contactId = item.telegramId
      ? `Telegram ${item.telegramId}`
      : item.vkId
        ? `VK ${item.vkId}`
        : 'ID не указан';
    const contactUrl = item.telegramUsername
      ? `https://t.me/${encodeURIComponent(item.telegramUsername)}`
      : item.vkId
        ? `https://vk.com/id${encodeURIComponent(item.vkId)}`
        : item.vkUsername
          ? `https://vk.com/${encodeURIComponent(item.vkUsername)}`
          : '';
    return `<article class="inquiry-row status-${escapeHtml(item.status)}">
      <div class="inquiry-main"><span>${escapeHtml(inquiryStatusLabel(item.status))}</span><b>${escapeHtml(item.itemTitle)}</b><small>${escapeHtml(item.name || contactId)}${item.username ? ` · @${escapeHtml(item.username)}` : ''} · ${new Date(item.createdAt).toLocaleString('ru-RU')}</small><p>${escapeHtml(item.message)}</p></div>
      ${compact ? '' : `<div class="inquiry-actions">${contactUrl ? `<button class="text-btn" data-inquiry-url="${escapeHtml(contactUrl)}" type="button">Открыть чат</button>` : ''}${roleCanWrite(state.profile?.role) ? `<select data-inquiry-status="${item.id}"><option value="new" ${item.status === 'new' ? 'selected' : ''}>Новое</option><option value="answered" ${item.status === 'answered' ? 'selected' : ''}>Отвечено</option><option value="order" ${item.status === 'order' ? 'selected' : ''}>Заказ оформлен</option></select>` : ''}</div>`}
    </article>`;
  }).join('') : 'Обращений пока нет';
  root.querySelectorAll('[data-inquiry-url]').forEach((button) => button.addEventListener('click', () => {
    const url = button.dataset.inquiryUrl;
    if (url.startsWith('https://t.me/')) {
      try { tg?.openTelegramLink?.(url); } catch (_) { window.open(url, '_blank', 'noopener,noreferrer'); }
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  }));
  root.querySelectorAll('[data-inquiry-status]').forEach((select) => select.addEventListener('change', async () => {
    try {
      await api(`/api/admin/inquiries/${select.dataset.inquiryStatus}`, { method: 'PATCH', body: JSON.stringify({ status: select.value }) });
      toast('Статус обращения обновлён');
      await loadAdmin();
      if ($('#adminInquiriesModal')?.classList.contains('open')) await openAllInquiries();
    } catch (error) { toast(error.message); }
  }));
}

function selectedBroadcastRecipientCount(preview, channel) {
  if (!preview) return 0;
  if (channel === 'telegram') return Number(preview.telegramRecipients || 0);
  if (channel === 'vk') return Number(preview.vkRecipients || 0);
  return (preview.telegramConfigured ? Number(preview.telegramRecipients || 0) : 0)
    + (preview.vkConfigured ? Number(preview.vkRecipients || 0) : 0);
}

async function loadBroadcastPreview() {
  const channel = $('#broadcastChannel')?.value || 'telegram';
  const audience = $('#broadcastAudience')?.value || 'clients';
  const info = $('#broadcastAudienceInfo');
  const sendButton = $('#sendBroadcast');
  if (info) info.textContent = 'Считаем получателей…';
  if (sendButton) sendButton.disabled = true;

  const preview = await api(`/api/admin/broadcast/preview?audience=${encodeURIComponent(audience)}`, {
    retries: 0,
    timeoutMs: 8000
  });
  const telegramState = preview.telegramConfigured
    ? `Telegram: ${fmt(preview.telegramRecipients)}`
    : 'Telegram: бот не настроен';
  const vkState = preview.vkConfigured
    ? `VK: ${fmt(preview.vkRecipients)}`
    : 'VK: токен сообщества не настроен';
  const truncated = preview.truncated ? ` · показан лимит ${fmt(preview.maxRecipients)}` : '';
  const consent = Number.isFinite(Number(preview.activeUsers))
    ? `Получат: ${fmt(preview.totalUsers)} из ${fmt(preview.activeUsers)} принявших правила (кроме отказавшихся от акций) · `
    : '';
  if (info) info.textContent = `${consent}${telegramState} · ${vkState}${truncated}`;

  const count = selectedBroadcastRecipientCount(preview, channel);
  const channelConfigured = channel === 'telegram'
    ? preview.telegramConfigured
    : channel === 'vk'
      ? preview.vkConfigured
      : (preview.telegramConfigured || preview.vkConfigured);
  if (sendButton) sendButton.disabled = !channelConfigured || count < 1;
  return preview;
}

async function openBroadcastAdmin() {
  const result = $('#broadcastResult');
  if (result) {
    result.textContent = '';
    result.classList.add('hidden');
  }
  openModal('broadcastModal');
  await loadBroadcastPreview();
}

async function sendAdminBroadcast() {
  const channel = $('#broadcastChannel')?.value || 'telegram';
  const audience = $('#broadcastAudience')?.value || 'clients';
  const message = String($('#broadcastMessage')?.value || '').trim();
  if (!message) throw new Error('Введите текст сообщения.');

  const preview = await loadBroadcastPreview();
  const count = selectedBroadcastRecipientCount(preview, channel);
  if (count < 1) throw new Error('В выбранном канале пока нет доступных получателей.');
  if (!window.confirm(`Отправить сообщение? Получателей по выбранным каналам: ${fmt(count)}.`)) return;

  const button = $('#sendBroadcast');
  const result = $('#broadcastResult');
  if (button) {
    button.disabled = true;
    button.textContent = 'Отправляем…';
  }
  if (result) {
    result.classList.remove('hidden');
    result.textContent = 'Рассылка выполняется…';
  }

  try {
    const data = await api('/api/admin/broadcast', {
      method: 'POST',
      body: JSON.stringify({ channel, audience, message }),
      retries: 0,
      timeoutMs: 60_000
    });
    const parts = [];
    if (channel === 'telegram' || channel === 'all') {
      parts.push(data.telegram?.skipped === 'not_configured'
        ? 'Telegram не настроен'
        : `Telegram: доставлено ${fmt(data.telegram?.delivered || 0)}, ошибок ${fmt(data.telegram?.failed || 0)}`);
    }
    if (channel === 'vk' || channel === 'all') {
      parts.push(data.vk?.skipped === 'not_configured'
        ? 'VK не настроен'
        : `VK: доставлено ${fmt(data.vk?.delivered || 0)}, ошибок ${fmt(data.vk?.failed || 0)}`);
    }
    if (data.truncated) parts.push('сработал защитный лимит получателей');
    if (result) result.textContent = parts.join(' · ');
    toast('Рассылка завершена');
  } finally {
    if (button) {
      button.textContent = 'Отправить';
      await loadBroadcastPreview().catch(() => { button.disabled = false; });
    }
  }
}

async function loadAdmin() {
  if (!roleCanAdmin(state.profile?.role)) return;
  const [summaryData, usersData, shiftData, contentData, inquiriesData] = await Promise.all([
    api('/api/admin/summary'), api('/api/admin/users?limit=5&page=1'), api('/api/admin/shift'), api('/api/admin/content'), api('/api/admin/inquiries?limit=5')
  ]);
  state.adminSettings = summaryData.settings;
  state.adminUsers = usersData.users || [];
  state.adminTransactions = summaryData.operations || [];
  state.adminInquiries = inquiriesData.inquiries || [];
  $('#metricClients').textContent = fmt(summaryData.summary.clients);
  $('#metricIssued').textContent = fmt(summaryData.summary.issued);
  $('#metricToday').textContent = `${fmt(summaryData.summary.todayCheck)} ₽`;
  $('#metricTodayOps').textContent = `${summaryData.summary.todayOperations} операций`;
  $('#metricSuspicious').textContent = fmt(summaryData.summary.suspiciousOperations);
  if ($('#metricCancelled')) $('#metricCancelled').textContent = fmt(summaryData.summary.cancelledToday);
  renderAdminTransactions(state.adminTransactions.slice(0, 5));
  renderUsers(state.adminUsers.slice(0, 5), '#usersList', true);
  renderInquiries(state.adminInquiries.slice(0, 5), '#adminInquiries', true);
  if (roleCanWrite(state.profile?.role)) fillDesignForm(summaryData.settings.draft);
  renderShiftAdmin(shiftData);
  renderAdminContent(contentData);
}

async function openAllTransactions() {
  const data = await api('/api/admin/transactions?limit=200');
  state.adminTransactions = data.transactions || [];
  filterAdminTransactions();
  openModal('adminTransactionsModal');
}

function filterAdminTransactions() {
  const query = ($('#transactionSearch')?.value || '').trim().toLocaleLowerCase('ru-RU');
  const mode = $('#transactionModeFilter')?.value || '';
  const filtered = state.adminTransactions.filter((item) => {
    const haystack = `${item.clientName || ''} ${item.staffName || ''} ${item.reason || ''}`.toLocaleLowerCase('ru-RU');
    return (!query || haystack.includes(query)) && (!mode || item.mode === mode);
  });
  renderAdminTransactions(filtered, '#allTransactionsList');
}

function adminUsersDirectoryParams(page = 1) {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(state.adminUsersDirectory.limit || 25)
  });
  const q = ($('#userSearch')?.value || '').trim();
  const role = $('#userRoleFilter')?.value || '';
  const status = $('#userStatusFilter')?.value || '';
  if (q) params.set('q', q);
  if (role) params.set('role', role);
  if (status) params.set('status', status);
  return params;
}

function renderAdminUsersDirectoryMeta() {
  const directory = state.adminUsersDirectory;
  const meta = $('#adminUsersMeta');
  const pageLabel = $('#adminUsersPageLabel');
  const prev = $('#adminUsersPrev');
  const next = $('#adminUsersNext');
  if (meta) meta.textContent = `${fmt(directory.total)} пользователей · по ${directory.limit} на странице`;
  if (pageLabel) pageLabel.textContent = `Страница ${directory.page} из ${directory.pages}`;
  if (prev) prev.disabled = directory.busy || directory.page <= 1;
  if (next) next.disabled = directory.busy || directory.page >= directory.pages;
}

async function loadAdminUsersDirectory(page = 1) {
  window.clearTimeout(state.adminUsersFilterTimer);
  const requestSeq = ++state.adminUsersRequestSeq;
  const profileId = state.profile?.id;
  const isCurrent = () => requestSeq === state.adminUsersRequestSeq && profileId === state.profile?.id;
  const root = $('#allUsersList');
  const retry = $('#adminUsersRetry');
  if (retry) retry.hidden = true;
  state.adminUsersDirectory.busy = true;
  renderAdminUsersDirectoryMeta();
  if (root) {
    root.className = 'operation-list empty-state';
    root.textContent = 'Загрузка пользователей…';
  }
  try {
    const data = await api(`/api/admin/users?${adminUsersDirectoryParams(page)}`);
    if (!isCurrent()) return;
    state.adminUsers = data.users || [];
    state.adminUsersDirectory = {
      page: Number(data.pagination?.page || page || 1),
      limit: Number(data.pagination?.limit || state.adminUsersDirectory.limit || 25),
      total: Number(data.pagination?.total || 0),
      pages: Number(data.pagination?.pages || 1),
      busy: false
    };
    renderUsers(state.adminUsers, '#allUsersList', false);
    renderAdminUsersDirectoryMeta();
  } catch (error) {
    if (!isCurrent()) return;
    state.adminUsersDirectory.busy = false;
    renderAdminUsersDirectoryMeta();
    if (root) {
      root.className = 'operation-list empty-state';
      root.textContent = 'Не удалось загрузить пользователей. Повторите попытку.';
    }
    if (retry) {
      retry.hidden = false;
      retry.onclick = () => loadAdminUsersDirectory(page).catch((err) => toast(err.message));
    }
    throw error;
  }
}

async function openAllUsers() {
  openModal('adminUsersModal');
  await loadAdminUsersDirectory(1);
}

function filterAdminUsers() {
  window.clearTimeout(state.adminUsersFilterTimer);
  // Invalidate the previous request immediately, including the debounce window.
  state.adminUsersRequestSeq += 1;
  state.adminUsersDirectory.busy = true;
  renderAdminUsersDirectoryMeta();
  state.adminUsersFilterTimer = window.setTimeout(() => {
    loadAdminUsersDirectory(1).catch((error) => toast(error.message));
  }, 250);
}

async function refreshAdminUsersDirectory() {
  const page = state.adminUsersDirectory.page || 1;
  await loadAdmin();
  await loadAdminUsersDirectory(page);
}
async function openAllInquiries() {
  const data = await api('/api/admin/inquiries?limit=200');
  state.adminInquiries = data.inquiries || [];
  filterAdminInquiries();
  openModal('adminInquiriesModal');
}

function filterAdminInquiries() {
  const query = ($('#inquirySearch')?.value || '').trim().toLocaleLowerCase('ru-RU');
  const status = $('#inquiryStatusFilter')?.value || '';
  const filtered = state.adminInquiries.filter((item) => {
    const haystack = `${item.name || ''} ${item.username || ''} ${item.itemTitle || ''} ${item.message || ''}`.toLocaleLowerCase('ru-RU');
    return (!query || haystack.includes(query)) && (!status || item.status === status);
  });
  renderInquiries(filtered, '#allInquiriesList', false);
}

function renderAdminContent(data = state.adminContent) {
  state.adminContent = { promotions: data?.promotions || [], shopItems: data?.shopItems || [] };
  const canWrite = roleCanWrite(state.profile?.role);
  const build = (items, type) => items.length ? items.map((item) => `<div class="admin-content-row ${item.active ? '' : 'inactive'}">
    ${imageMarkup(item.imageSrc, item.title, 'admin-content-thumb')}
    <div><b>${escapeHtml(item.title)}</b><small>${type === 'shop' ? `${escapeHtml(SHOP_CATEGORY_META[item.category]?.title || SHOP_CATEGORY_META.other.title)} · ${escapeHtml(shopPriceLabel(item))}` : escapeHtml(item.badge || 'Без подписи')} · ${item.active ? 'показывается' : 'скрыто'} · порядок ${item.sortOrder}</small></div>
    ${canWrite ? `<div class="admin-content-buttons"><button class="text-btn" data-content-edit="${type}" data-content-id="${item.id}" type="button">Изменить</button><button class="text-btn danger-text" data-content-delete="${type}" data-content-id="${item.id}" type="button">Удалить</button></div>` : '<small>Только просмотр</small>'}
  </div>`).join('') : 'Пока пусто';
  const promos = $('#adminPromotionsList');
  const shop = $('#adminShopItemsList');
  if (promos) { promos.className = `admin-content-list${state.adminContent.promotions.length ? '' : ' empty-state'}`; promos.innerHTML = build(state.adminContent.promotions, 'promotion'); bindContentImageFallbacks(promos); }
  if (shop) { shop.className = `admin-content-list${state.adminContent.shopItems.length ? '' : ' empty-state'}`; shop.innerHTML = build(state.adminContent.shopItems, 'shop'); bindContentImageFallbacks(shop); }
  $$('[data-content-edit]').forEach((button) => button.addEventListener('click', () => openContentEditor(button.dataset.contentEdit, button.dataset.contentId)));
  $$('[data-content-delete]').forEach((button) => button.addEventListener('click', () => deleteContentItem(button.dataset.contentDelete, button.dataset.contentId)));
}

async function reloadContent() {
  const data = await api('/api/admin/content');
  renderAdminContent(data);
  await Promise.all([loadPromotions(), loadCatalog()]);
}

function findContentItem(type, id) {
  const list = type === 'promotion' ? state.adminContent.promotions : state.adminContent.shopItems;
  return list.find((item) => String(item.id) === String(id)) || null;
}

function updateContentImagePreview() {
  const preview = $('#contentImagePreview');
  const source = state.editingContent?.imageSrc || '';
  if (!preview) return;
  preview.innerHTML = source ? `<img data-content-image src="${escapeHtml(source)}" alt="Предпросмотр" />` : '<span>Без фото</span>';
  preview.classList.toggle('has-image', Boolean(source));
  bindContentImageFallbacks(preview);
}

function syncContentPriceEditor() {
  const type = $('#contentEditorType')?.value;
  const priceType = $('#contentPriceType')?.value || 'bonus';
  const isShop = type === 'shop';
  $('#contentShopOptions')?.classList.toggle('hidden', !isShop);
  $('#contentPriceRow')?.classList.toggle('hidden', !isShop || priceType === 'pending');
  if ($('#contentPriceLabel')) $('#contentPriceLabel').textContent = priceType === 'rub' ? 'Цена в рублях' : 'Цена в бонусах';
  if ($('#contentPrice')) $('#contentPrice').placeholder = priceType === 'rub' ? '1000' : '600';
}

function openContentEditor(type, id = '') {
  if (!roleCanWrite(state.profile?.role)) return toast('Редактирование доступно только владельцу');
  const item = id ? findContentItem(type, id) : null;
  state.editingContent = { type, id: item?.id || '', imageSrc: item?.imageSrc || '', fileName: '' };
  $('#contentEditorType').value = type;
  $('#contentEditorId').value = item?.id || '';
  $('#contentEditorTitle').textContent = `${item ? 'Редактировать' : 'Добавить'} ${type === 'promotion' ? 'акцию' : 'товар'}`;
  $('#contentTitle').value = item?.title || '';
  $('#contentDescription').value = type === 'promotion' ? (item?.description || '') : (item?.subtitle || '');
  $('#contentBadge').value = item?.badge || '';
  $('#contentCategory').value = item?.category || 'other';
  $('#contentPriceType').value = item?.priceType || 'bonus';
  $('#contentPrice').value = item?.priceType === 'rub' ? (item?.cashPrice || 1000) : (item?.bonusPrice || (type === 'shop' ? 600 : ''));
  $('#contentSortOrder').value = item?.sortOrder ?? 10;
  $('#contentActive').checked = item?.active !== false;
  $('#contentImageUrl').value = item?.imageSrc?.startsWith('https://') ? item.imageSrc : '';
  $('#contentImageFile').value = '';
  $('#contentImageFileName').textContent = 'JPG, PNG или WEBP · до 6 МБ';
  $('#contentBadgeRow').classList.toggle('hidden', type !== 'promotion');
  syncContentPriceEditor();
  updateContentImagePreview();
  openModal('contentEditorModal');
}

async function imageFileToDataUrl(file) {
  if (!file) return '';
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.type)) throw new Error('Разрешены только JPG, PNG и WEBP.');
  if (file.size > 6 * 1024 * 1024) throw new Error('Исходный файл должен быть не больше 6 МБ.');
  const raw = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Не удалось прочитать изображение.'));
    reader.readAsDataURL(file);
  });
  const image = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Файл изображения повреждён.'));
    img.src = raw;
  });
  let maxSide = 1280;
  let quality = 0.84;
  let output = '';
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    output = canvas.toDataURL('image/webp', quality);
    if (output.length < 2_700_000) return output;
    maxSide = Math.max(640, Math.round(maxSide * 0.82));
    quality = Math.max(0.58, quality - 0.07);
  }
  if (output.length >= 3_000_000) throw new Error('Фотография слишком сложная. Выберите изображение меньшего размера.');
  return output;
}

async function generateProductArtworkDataUrl(item = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = 1200; canvas.height = 900;
  const ctx = canvas.getContext('2d');
  const palettes = { craft: ['#1f120b','#a94c16'], limited: ['#071421','#2782a9'], profile: ['#120b20','#7b3fb0'], other: ['#101316','#59636d'] };
  const colors = palettes[item.category || 'other'] || palettes.other;
  const gradient = ctx.createLinearGradient(0, 0, 1200, 900);
  gradient.addColorStop(0, colors[0]); gradient.addColorStop(1, colors[1]);
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, 1200, 900);
  ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.beginPath(); ctx.arc(600, 360, 245, 0, Math.PI * 2); ctx.fill();
  const visual = shopVisual(item);
  ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = '900 180px Arial'; ctx.fillText(visual.mark, 600, 430);
  ctx.textAlign = 'left'; ctx.font = '800 60px Arial';
  const title = String(item.title || 'Товар').slice(0, 36);
  ctx.fillText(title, 72, 790);
  return canvas.toDataURL('image/webp', 0.88);
}

async function saveContentItem() {
  const type = state.editingContent?.type;
  if (!type) return;
  const title = $('#contentTitle').value.trim();
  if (!title) return toast('Укажите название');
  const url = $('#contentImageUrl').value.trim();
  if (url && !/^https:\/\//i.test(url)) return toast('Ссылка должна начинаться с https://');
  let imageSrc = url || state.editingContent.imageSrc || '';
  const payload = {
    title,
    active: $('#contentActive').checked,
    sortOrder: Number($('#contentSortOrder').value || 0),
    imageSrc
  };
  if (type === 'promotion') {
    payload.description = $('#contentDescription').value.trim();
    payload.badge = $('#contentBadge').value.trim();
  } else {
    payload.subtitle = $('#contentDescription').value.trim();
    payload.category = $('#contentCategory').value;
    if (!imageSrc) imageSrc = await generateProductArtworkDataUrl({ title, category: payload.category, code: `auto-${Date.now()}` });
    payload.imageSrc = imageSrc;
    payload.priceType = $('#contentPriceType').value;
    const enteredPrice = Number($('#contentPrice').value || 0);
    payload.bonusPrice = payload.priceType === 'bonus' ? enteredPrice : 0;
    payload.cashPrice = payload.priceType === 'rub' ? enteredPrice : 0;
    if (payload.priceType !== 'pending' && enteredPrice < 1) return toast(payload.priceType === 'rub' ? 'Укажите цену в рублях' : 'Укажите цену в бонусах');
  }
  payload.imageSrc = imageSrc;
  const id = state.editingContent.id;
  const base = type === 'promotion' ? '/api/admin/promotions' : '/api/admin/shop-items';
  const button = $('#saveContentItem');
  button.disabled = true;
  try {
    await api(id ? `${base}/${id}` : base, { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) });
    closeModal('contentEditorModal');
    toast(type === 'promotion' ? 'Акция сохранена' : 'Товар сохранён');
    await reloadContent();
  } finally {
    button.disabled = false;
  }
}

async function deleteContentItem(type, id) {
  if (!roleCanWrite(state.profile?.role)) return;
  const item = findContentItem(type, id);
  if (!confirm(`Удалить «${item?.title || 'эту карточку'}»?`)) return;
  const base = type === 'promotion' ? '/api/admin/promotions' : '/api/admin/shop-items';
  await api(`${base}/${id}`, { method: 'DELETE' });
  toast(type === 'promotion' ? 'Акция удалена' : 'Товар удалён');
  await reloadContent();
}

function openContentAdmin() {
  closeModal('promosModal');
  closeModal('shopModal');
  switchScreen('admin');
  setTimeout(() => $('#contentAdminCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
}

const ADMIN_CRM_STATUS_LABELS = {
  new: 'Новый',
  active: 'Активный',
  inactive: 'Давно не был',
  no_ops: 'Без операций'
};

function adminCrmActivityMarkup(user) {
  if (!user?.crmStatus) return '';
  const status = ADMIN_CRM_STATUS_LABELS[user.crmStatus] || user.crmStatus;
  const operations = Number(user.operationsCount || 0);
  let activity = 'операций нет';
  if (user.lastActivityAt) {
    const date = new Date(user.lastActivityAt);
    if (!Number.isNaN(date.getTime())) {
      activity = `операций ${fmt(operations)} · последняя ${date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' })}`;
    }
  }
  return `<br><span class="crm-user-status status-${escapeHtml(user.crmStatus)}">${escapeHtml(status)}</span><span class="crm-user-activity">${escapeHtml(activity)}</span>`;
}
function renderUsers(users, target = '#usersList', compact = false) {
  const root = $(target);
  if (!root) return;
  root.className = `operation-list${users.length ? '' : ' empty-state'}`;
  const normalizeAdminIdentity = (value) => String(value || '')
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/[^a-zа-яё0-9]/gi, '');
  const identityForMatch = (user) => ({
    username: normalizeAdminIdentity(user.username),
    name: normalizeAdminIdentity(user.name)
  });
  const sameApproximateIdentity = (left, right) => {
    const a = identityForMatch(left);
    const b = identityForMatch(right);
    const usernameMatch = a.username.length >= 4 && a.username === b.username;
    const nameMatch = a.name.length >= 6 && (
      a.name === b.name
      || a.name.includes(b.name)
      || b.name.includes(a.name)
    );
    return usernameMatch || nameMatch;
  };
  root.innerHTML = users.length ? users.map((user) => {
    const platformDetails = [
      user.telegramId ? `Telegram ${user.telegramId}` : '',
      user.vkId ? `VK ${user.vkId}` : ''
    ].filter(Boolean).join(' · ') || 'ID не указан';
    const legacyLinked = Boolean(user.telegramId && user.vkId);
    const possibleMatch = legacyLinked ? null : users.find((candidate) => {
      if (String(candidate.id) === String(user.id)) return false;
      if (candidate.telegramId && candidate.vkId) return false;
      const differentPlatforms = Boolean(user.telegramId) !== Boolean(candidate.telegramId);
      return differentPlatforms && sameApproximateIdentity(user, candidate);
    });
    const possibleMatchNote = possibleMatch
      ? `<br><span class="user-pin-state">Возможное совпадение: ${escapeHtml(possibleMatch.name || possibleMatch.username || possibleMatch.id)} · только подсказка, без объединения</span>`
      : '';
    const crmActivity = adminCrmActivityMarkup(user);
    const controls = !compact && roleCanWrite(state.profile.role) && user.role !== 'admin'
      ? `<div class="user-actions">
          <select data-role-user="${user.id}">
            <option value="client" ${user.role === 'client' ? 'selected' : ''}>Клиент</option>
            <option value="staff" ${user.role === 'staff' ? 'selected' : ''}>Бармен</option>
            <option value="viewer" ${user.role === 'viewer' ? 'selected' : ''}>Партнёрский обзор</option>
          </select>
          <button class="text-btn" data-adjust-user="${user.id}" type="button" ${getPendingAdminAdjustment(user.id)?.inFlight ? 'disabled' : ''}>${Boolean(getPendingAdminAdjustment(user.id)) ? 'Повторить' : 'Баланс'}</button>
          ${user.role === 'staff' ? `<button class="text-btn" data-pin-user="${user.id}" type="button">${user.pinConfigured ? 'Сменить PIN' : 'Задать PIN'}</button><button class="text-btn" data-reset-cancel-user="${user.id}" type="button">Сбросить отмены</button>` : ''}
          <button class="text-btn danger-text" data-reissue-user="${user.id}" type="button">Новый QR</button>
        </div>`
      : `<small>${user.role === 'viewer' ? 'Партнёр · полный обзор' : user.role === 'staff' ? 'Бармен' : user.role === 'admin' ? 'Владелец' : 'Клиент'}</small>`;
    return `<div class="user-row ${compact ? 'compact-user-row' : ''}">
      <div><b>${escapeHtml(user.name)}</b><small>${escapeHtml(platformDetails)}${legacyLinked ? ' · архивная связка' : ''}${user.username ? ` · @${escapeHtml(user.username)}` : ''}<br>${escapeHtml(user.qrShortCode || 'QR не создан')} · пиво ${fmtLiters(user.beerPaidLitersTotal)} л · подарок ${fmtLiters(user.beerGiftLitersBalance)} л${crmActivity}${possibleMatchNote}${user.role === 'staff' ? `<br><span class="user-pin-state">${user.pinConfigured ? 'PIN настроен' : 'PIN не задан'}</span>` : ''}</small></div>
      <strong>${user.unlimitedBonus ? '∞' : compactBonus(user.balance)} Б${user.unlimitedBonus ? '<small class="unlimited-mark">безлимит</small>' : ''}</strong>
      ${controls}
    </div>`;
  }).join('') : 'Пользователи не найдены';

  root.querySelectorAll('[data-role-user]').forEach((select) => select.addEventListener('change', async () => {
    try {
      await api(`/api/admin/users/${select.dataset.roleUser}/role`, { method: 'POST', body: JSON.stringify({ role: select.value }) });
      toast('Роль обновлена'); await refreshAdminUsersDirectory();
    } catch (error) { toast(error.message); }
  }));
  root.querySelectorAll('[data-adjust-user]').forEach((button) => button.addEventListener('click', () => adjustAdminBonus(button)));
  root.querySelectorAll('[data-pin-user]').forEach((button) => button.addEventListener('click', async () => {
    const pin = prompt('Новый PIN сотрудника: 4–6 цифр');
    if (pin === null) return;
    if (!/^\d{4,6}$/.test(pin.trim())) return toast('PIN должен содержать 4–6 цифр');
    const confirmPin = prompt('Повторите PIN:');
    if (confirmPin !== pin) return toast('PIN-коды не совпадают');
    try {
      await api(`/api/admin/users/${button.dataset.pinUser}/pin`, { method: 'POST', body: JSON.stringify({ pin }) });
      toast('PIN сотрудника сохранён'); await refreshAdminUsersDirectory();
    } catch (error) { toast(error.message); }
  }));
  root.querySelectorAll('[data-reset-cancel-user]').forEach((button) => button.addEventListener('click', async () => {
    if (!confirm('Сбросить лимит отмен этого сотрудника на текущую смену?')) return;
    try { await api(`/api/admin/users/${button.dataset.resetCancelUser}/cancel-limit/reset`, { method: 'POST', body: '{}' }); toast('Сотруднику снова доступны 3 отмены'); }
    catch (error) { toast(error.message); }
  }));
  root.querySelectorAll('[data-reissue-user]').forEach((button) => button.addEventListener('click', async () => {
    if (!confirm('Перевыпустить личный QR? Старый код останется рабочим как защищённый alias.')) return;
    try { const data = await api(`/api/admin/users/${button.dataset.reissueUser}/reissue-qr`, { method: 'POST', body: '{}' }); toast(`Новый код: ${data.shortCode}`); await refreshAdminUsersDirectory(); }
    catch (error) { toast(error.message); }
  }));
}

const pendingAdminAdjustments = new Map();
function adminAdjustmentKey(clientId) {
  return `${typeof IS_VK !== 'undefined' && IS_VK ? 'vk' : 'telegram'}:${state.profile?.id || ''}:${clientId}`;
}
function adminAdjustmentStorageKey(clientId) {
  return `spaceverse:pending-adjustment:v1:${adminAdjustmentKey(clientId)}`;
}
function getPendingAdminAdjustment(clientId) {
  const scope = adminAdjustmentKey(clientId);
  if (pendingAdminAdjustments.has(scope)) return pendingAdminAdjustments.get(scope);
  try {
    const raw = sessionStorage.getItem(adminAdjustmentStorageKey(clientId));
    if (raw === null) return null;
    if (raw.length > 8192) throw new Error('Invalid pending adjustment');
    const record = JSON.parse(raw);
    if (record?.version !== 1 || record.scope !== scope ||
        !Number.isSafeInteger(record.amount) || record.amount === 0 ||
        typeof record.reason !== 'string' || !record.reason.trim() ||
        typeof record.requestKey !== 'string' || !record.requestKey.trim() || record.requestKey.length > 160) {
      throw new Error('Invalid pending adjustment');
    }
    const command = { amount: record.amount, reason: record.reason, requestKey: record.requestKey };
    pendingAdminAdjustments.set(scope, command);
    return command;
  } catch {
    // Never replace an unreadable or corrupt uncertain command with a new key.
    return { blocked: true };
  }
}
function persistAdminAdjustment(clientId, command) {
  const storageKey = adminAdjustmentStorageKey(clientId);
  const raw = JSON.stringify({ version: 1, scope: adminAdjustmentKey(clientId),
    amount: command.amount, reason: command.reason, requestKey: command.requestKey });
  if (raw.length > 8192) throw new Error('Pending adjustment is too large');
  sessionStorage.setItem(storageKey, raw);
  if (sessionStorage.getItem(storageKey) !== raw) throw new Error('Pending adjustment was not stored');
}
function clearPendingAdminAdjustment(scope) {
  // A confirmed result is authoritative even if storage removal fails. A stale
  // record after reload can only replay the same server-checked command.
  pendingAdminAdjustments.set(scope, null);
  try { sessionStorage.removeItem(`spaceverse:pending-adjustment:v1:${scope}`); } catch {}
}
async function adjustAdminBonus(button) {
  const clientId = String(button.dataset.adjustUser);
  const key = adminAdjustmentKey(clientId);
  let command = getPendingAdminAdjustment(clientId);
  if (button.disabled || command?.inFlight) return;
  if (!state.profile?.id || !roleCanWrite(state.profile.role)) return toast('Нет доступа к корректировке.');
  if (command?.blocked) return toast('Не удалось прочитать сохранённую корректировку. Новая операция заблокирована — проверьте историю операций.');
  const recovering = Boolean(command);
  if (recovering) {
    if (!confirm(`Повторить проверку корректировки ${command.amount} Б для клиента ${clientId}? Причина: ${command.reason}. Новая операция не создаётся.`)) return;
  } else {
    const input = prompt('Изменение бонусов. Плюс — начислить, минус — списать:', '100');
    if (input === null) return;
    const amount = Number(input);
    if (!Number.isSafeInteger(amount) || amount === 0) return toast('Укажите ненулевое целое количество бонусов.');
    const reason = prompt('Причина корректировки:', 'Корректировка владельца')?.trim();
    if (!reason) return;
    command = { amount, reason, requestKey: requestId() };
    try { persistAdminAdjustment(clientId, command); }
    catch { return toast('Не удалось сохранить ключ корректировки в этой вкладке. Операция не отправлена. Сократите причину или проверьте доступность хранилища.'); }
    pendingAdminAdjustments.set(key, command);
  }
  command.inFlight = true;
  button.disabled = true;
  button.textContent = 'Сохранение…';
  try {
    const result = await api(`/api/admin/users/${clientId}/adjust`, {
      method: 'POST', retries: 0,
      body: JSON.stringify({ amount: command.amount, reason: command.reason, requestKey: command.requestKey })
    });
    if (result?.ok !== true || !Number.isSafeInteger(result.balance) || result.balance < 0) {
      throw new Error('Не удалось подтвердить результат.');
    }
    clearPendingAdminAdjustment(key);
    try {
      await refreshAdminUsersDirectory();
      toast(`Баланс изменён: ${fmt(result.balance)} Б`);
    } catch {
      toast(`Корректировка сохранена. Баланс после операции: ${fmt(result.balance)} Б. Список не обновился — обновите его перед новой корректировкой.`);
    }
  } catch (error) {
    // A first, non-retried 4xx is a definite rejection. After an uncertain
    // request, even a later denial must not discard its original command.
    if (!recovering && error.status >= 400 && error.status < 500) {
      clearPendingAdminAdjustment(key);
      toast(error.message);
    } else {
      const recoveryDenial = recovering ? {
        401: 'Войдите прежним аккаунтом.',
        403: 'Нет доступа. Войдите аккаунтом владельца операции.',
        409: 'Конфликт команды. Проверьте журнал; новая операция заблокирована.',
        400: 'Команда отклонена. Проверьте журнал.',
        404: 'Клиент недоступен. Проверьте журнал.'
      }[error.status] : '';
      toast(recoveryDenial
        ? `Результат не подтверждён. ${recoveryDenial} Исходный ключ сохранён. Не закрывайте вкладку.`
        : 'Результат не подтверждён. Нажмите «Повторить». Ключ сохранён для перезагрузки этой вкладки. Не закрывайте её.');
    }
  } finally {
    command.inFlight = false;
    button.disabled = false;
    button.textContent = pendingAdminAdjustments.get(key) ? 'Повторить' : 'Баланс';
    if (key === adminAdjustmentKey(clientId)) {
      $$('[data-adjust-user]').filter(control => String(control.dataset.adjustUser) === clientId).forEach(control => {
        control.disabled = false; control.textContent = button.textContent;
      });
    }
  }
}


$('#openProfileSettings')?.addEventListener('click', () => openProfileSetup(1));
$('#profileAvatar')?.addEventListener('click', () => openProfileSetup(1));
$('#profileAvatar')?.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') openProfileSetup(1); });
$('#profileSetupClose')?.addEventListener('click', () => closeModal('profileSetupModal'));
$('#profileSetupBack')?.addEventListener('click', () => renderProfileSetup(1));
$('#profileSetupNext')?.addEventListener('click', () => renderProfileSetup(2));
$('#saveProfileSettings')?.addEventListener('click', () => saveProfileSettings().catch((error) => toast(error.message)));
$('#openAnimalPicker')?.addEventListener('click', () => { renderAnimalPicker(); openModal('animalPickerModal'); });
$$('#profileSetupModal [data-avatar-source]').forEach((button) => button.addEventListener('click', async () => {
  if (button.disabled) return;
  const source = button.dataset.avatarSource;
  if (IS_VK && source === 'telegram' && !state.profile?.photoUrl) {
    const refresh = window.__PIVNIK_VK_REFRESH_PROFILE__;
    if (typeof refresh !== 'function') {
      toast('Фото VK пока недоступно');
      return;
    }
    button.disabled = true;
    try {
      const hydration = await refresh();
      if (hydration?.profile) applyVkProfileHydration(hydration);
    } catch (error) {
      console.warn('VK profile photo refresh failed:', error);
      toast(error.message || 'Не удалось загрузить фото VK');
    } finally {
      button.disabled = false;
    }
    if (!state.profile?.photoUrl) {
      renderProfileSetup();
      return;
    }
  }
  state.profileDraft = state.profileDraft || profileDraftFromCurrent();
  state.profileDraft.avatarSource = source;
  state.profileDraft.avatarKey = null;
  if (!state.profile?.onboardingComplete) state.profileDraft.privacy.showAvatar = source !== 'telegram';
  renderProfileSetup();
}));
$$('#profileAgeOptions [data-age]').forEach((button) => button.addEventListener('click', () => {
  state.profileDraft = state.profileDraft || profileDraftFromCurrent();
  state.profileDraft.ageGroup = button.dataset.age || '';
  renderProfileSetup();
}));
['privacyPublicProfile','privacyShowName','privacyShowAvatar','privacyShowSpend','privacyShowStats'].forEach((id) => {
  $(`#${id}`)?.addEventListener('change', syncPrivacyDraft);
});

document.addEventListener('click', blockUnacceptedAction, true);

function openAchievementHub() {
  const hasPendingReward = (state.profile?.unannouncedAchievements || []).length > 0;
  if (hasPendingReward) window.setTimeout(maybeShowAchievementCelebration, 0);
  openAchievements();
  if (!state.achievementsLoaded) {
    void loadAchievements().catch((error) => {
      console.warn('Achievement hub refresh skipped:', error);
      const catalog = $('#achievementCatalog');
      if (catalog && !state.achievementsLoaded) catalog.innerHTML = `<div class="achievement-catalog-empty">${escapeHtml(error.message || 'Не удалось загрузить достижения.')}</div>`;
    });
  }
}

$('#openAchievementsButton')?.addEventListener('click', openAchievementHub);
$$('#achievementsModal [data-achievement-tab]').forEach((button) => button.addEventListener('click', () => {
  state.achievementTab = button.dataset.achievementTab;
  renderAchievementCatalog();
}));
$('#ackAchievementButton')?.addEventListener('click', async () => {
  const button = $('#ackAchievementButton');
  const code = button.dataset.achievementCode;
  button.disabled = true;
  try {
    await acknowledgeAchievement(code);
    closeModal('achievementCelebrationModal');
    renderAchievements();
    window.setTimeout(maybeShowAchievementCelebration, 180);
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
});
$('#bootRetry')?.addEventListener('click', () => {
  if (bootInFlight) return;
  state.bootSecondaryStarted = false;
  void boot();
});
$('#bootLite')?.addEventListener('click', enableLiteMode);

$$('.bottom-nav [data-target]').forEach((button) => button.addEventListener('click', () => switchScreen(button.dataset.target)));
$$('[data-close]').forEach((button) => button.addEventListener('click', () => closeModal(button.dataset.close)));
$$('.modal:not(.consent-modal)').forEach((modal) => modal.addEventListener('click', (event) => { if (event.target === modal) closeModal(modal.id); }));
$('#navQrButton')?.addEventListener('click', () => showQr().catch((error) => toast(error.message)));
$('#heroQrButton')?.addEventListener('click', () => showQr().catch((error) => toast(error.message)));
$('#openPromosButton')?.addEventListener('click', () => switchScreen('actions'));
$('#openShopButton')?.addEventListener('click', () => openFrameStore());
$('#openWheelButton')?.addEventListener('click', () => {
  wheelFromPlayground = false;
  openWheel();
});
$('#openSpaceverseBusiness')?.addEventListener('click', openSpaceverseBusinessPage);
$('#spaceverseBusinessBack')?.addEventListener('click', () => window.__PIVNIK_GO_BACK__?.());
$('#openSpaceverseLab')?.addEventListener('click', openSpaceverseLab);
$('#labBack')?.addEventListener('click', () => {
  state.screenHistory = [];
  navigateScreen('client', { fromHistory: true });
});
$('#labGuide')?.addEventListener('click', () => showLabDialog('labWelcome'));
$('#labBusiness')?.addEventListener('click', openSpaceverseBusinessPage);
$('#labPartner')?.addEventListener('click', () => openSpaceverseLeadPage('partner'));
$('#labShop')?.addEventListener('click', () => openFrameStore(true));
$('#labPlayground')?.addEventListener('click', openLabPlayground);
$('#labPantheon')?.addEventListener('click', () => showLabDialog('labPantheonDialog'));
$('#labWheel')?.addEventListener('click', () => {
  wheelFromPlayground = true;
  closeLabDialog();
  openWheel();
});
$('#labLeague')?.addEventListener('click', () => { closeLabDialog(); switchScreen('league'); });
$('#labAchievements')?.addEventListener('click', () => { closeLabDialog(); openAchievementHub(); });
$('#labWelcomeContinue')?.addEventListener('click', closeLabDialog);
$('#labRun')?.addEventListener('click', () => void openLabGame('run'));
$('#labWinterFight')?.addEventListener('click', () => void openLabGame('winter'));
$('#labChessLink')?.addEventListener('click', () => void openLabGame('chess'));
$('#labGameDialog')?.addEventListener('close', (event) => {
  if (!event.currentTarget.open) {
    closeWinterViewport?.();
    setWinterSwipeGuard(false);
    if (winterFromHome) {
      winterFromHome = false;
      if (!IS_VK) tg?.BackButton?.hide();
      if (history.state?.pivnikWinterFight) history.back();
      $('.winter-game-entry')?.focus({ preventScroll: true });
    }
    event.currentTarget.classList.remove('lab-winter-fight');
    $('.lab-game-content', event.currentTarget).replaceChildren();
  }
});
$('#openLeagueSeasons')?.addEventListener('click', () => switchScreen('league-seasons'));
$('#leagueSeasonsBackButton')?.addEventListener('click', () => window.__PIVNIK_GO_BACK__());
$('#retryLeagueSeasons')?.addEventListener('click', () => void loadLeagueSeasons());
$('#retryLeaderboard')?.addEventListener('click', () => void refreshLeagueScreen());
$('#spaceverseLeadChannel')?.addEventListener('change', () => updateSpaceverseLeadContact(true));
$('#spaceverseLeadForm')?.addEventListener('submit', (event) => {
  event.preventDefault();
  submitSpaceverseBusinessLead().catch((error) => {
    const message = $('#spaceverseLeadError');
    message.textContent = error.message;
    message.hidden = false;
  });
});
$('#wheelBackButton')?.addEventListener('click', (event) => {
  if (state.screenHistory?.at(-1) !== 'spaceverse-lab') return;
  event.preventDefault();
  event.stopImmediatePropagation();
  window.__PIVNIK_GO_BACK__();
}, true);
$('#wheelBackButton')?.addEventListener('click', backFromLabSection);
$('#leagueBackButton')?.addEventListener('click', backFromLabSection);
$('#actionsBackButton')?.addEventListener('click', () => switchScreen('client'));
$('#wheelSpinButton')?.addEventListener('click', () => spinWheel().catch((error) => toast(error.message)));
$('#openWheelRulesButton')?.addEventListener('click', () => {
  renderWheelRules();
  openModal('wheelRulesModal');
});
$('#openLeaderboardButton').addEventListener('click', () => switchScreen('league'));
$('#openStatuses').addEventListener('click', () => { renderStatuses(); openModal('statusesModal'); });
$('#openHelpButton').addEventListener('click', () => openModal('helpModal'));
$('#openProfileAvatar')?.addEventListener('click', () => openProfileSetup(1));
$('#openProfileFrames')?.addEventListener('click', () => openProfileSetup(1));
$('#openProfileAchievements')?.addEventListener('click', openAchievementHub);
$('#openProfileStatistics')?.addEventListener('click', () => openModal('profileStatsModal'));
$('#openConnectedServices')?.addEventListener('click', openConnectedServices);
$('#openNotifications')?.addEventListener('click', () => { openModal('notificationsModal'); renderNotificationPreferences().catch((error) => toast(error.message)); });
$('#openProfilePrivacy')?.addEventListener('click', () => openProfileSetup(2));
$('#openDeleteAccount')?.addEventListener('click', () => { if ($('#deleteAccountConfirm')) $('#deleteAccountConfirm').value = ''; if ($('#deleteAccountButton')) $('#deleteAccountButton').disabled = true; openModal('deleteAccountModal'); });
$('#deleteAccountFromConsent')?.addEventListener('click', () => { if ($('#deleteAccountConfirm')) $('#deleteAccountConfirm').value = ''; if ($('#deleteAccountButton')) $('#deleteAccountButton').disabled = true; closeModal('consentModal'); openModal('deleteAccountModal'); });
$$('.history-tabs [data-history-tab]').forEach((button) => button.addEventListener('click', () => {
  state.historyTab = button.dataset.historyTab || 'purchases';
  renderHistoryTab();
}));
$('#saveNotifications')?.addEventListener('click', () => saveNotificationPreferences().catch((error) => toast(error.message)));
$('#deleteAccountConfirm')?.addEventListener('input', (event) => {
  $('#deleteAccountButton').disabled = String(event.target.value || '').trim().toUpperCase() !== 'УДАЛИТЬ';
});
$('#deleteAccountButton')?.addEventListener('click', async () => {
  const button = $('#deleteAccountButton');
  button.disabled = true;
  try { await deleteOwnAccount(); }
  catch (error) { toast(error.message); button.disabled = false; }
});
$('#profileStaffNav')?.addEventListener('click', () => switchScreen('staff'));
$('#profileAdminNav')?.addEventListener('click', () => switchScreen('admin'));
$('#backToProfileFromStaff')?.addEventListener('click', () => switchScreen('profile'));
$('#backToProfileFromAdmin')?.addEventListener('click', () => switchScreen('profile'));
$('#openTermsFromConsent').addEventListener('click', () => openModal('helpModal'));
$('#acceptTerms').addEventListener('click', () => acceptTerms().catch((error) => toast(error.message)));
$('#copyQrCode').addEventListener('click', () => copyQrCode());
$('#refreshButton').addEventListener('click', () => refreshMe().then(() => toast('Данные обновлены')).catch((error) => toast(error.message)));
$('#scanClient').addEventListener('click', scanQr);
$('#manualCodeButton').addEventListener('click', manualCode);
$('#clearClient').addEventListener('click', clearResolvedClient);
$('#saleAmount').addEventListener('input', updateCalculation);
$('#beerLiters').addEventListener('input', () => {
  state.beerVolumeConfirmed = true;
  $$('[data-beer-liters]').forEach((item) => item.classList.remove('active'));
  updateCalculation();
});
$$('[data-beer-liters]').forEach((button) => button.addEventListener('click', () => {
  $('#beerLiters').value = button.dataset.beerLiters;
  state.beerVolumeConfirmed = true;
  $$('[data-beer-liters]').forEach((item) => item.classList.toggle('active', item === button));
  updateCalculation();
}));
$$('.gift-volume').forEach((button) => button.addEventListener('click', () => {
  state.selectedGiftLiters = Number(button.dataset.giftLiters || 0.5);
  $$('.gift-volume').forEach((item) => item.classList.toggle('active', item === button));
  updateCalculation();
}));
$('#bonusToSpend').addEventListener('input', updateCalculation);
$$('.mode').forEach((button) => button.addEventListener('click', () => {
  state.mode = button.dataset.mode;
  $$('.mode').forEach((item) => item.classList.toggle('active', item === button));
  $('#redeemControls').classList.toggle('hidden', state.mode !== 'redeem');
  $('#beerGiftControls').classList.toggle('hidden', state.mode !== 'beerGift');
  $('#shopControls').classList.toggle('hidden', state.mode !== 'shop');
  if (state.mode === 'beerGift') updateResolvedBeer();
  if (state.mode === 'shop') renderShopCatalog();
  hideOperationResult();
  updateCalculation();
}));
$('#createSale').addEventListener('click', () => createSale().catch((error) => toast(error.message)));
$('#sendShopInquiry')?.addEventListener('click', () => submitShopInquiry().catch((error) => toast(error.message)));
$('#saveQrCard')?.addEventListener('click', () => saveQrCardImage().catch((error) => toast(error.message)));
$('#addAppleWallet')?.addEventListener('click', () => openWalletIssuer('apple').catch((error) => toast(error.message)));
$('#addGoogleWallet')?.addEventListener('click', () => openWalletIssuer('google').catch((error) => toast(error.message)));
$('#openAllUsers')?.addEventListener('click', () => openAllUsers().catch((error) => toast(error.message)));
$('#openAllUsersFromCard')?.addEventListener('click', () => openAllUsers().catch((error) => toast(error.message)));
$('#openAllTransactions')?.addEventListener('click', () => openAllTransactions().catch((error) => toast(error.message)));
$('#openAllTransactionsFromCard')?.addEventListener('click', () => openAllTransactions().catch((error) => toast(error.message)));
$('#openAllInquiries')?.addEventListener('click', () => openAllInquiries().catch((error) => toast(error.message)));
$('#openAllInquiriesFromCard')?.addEventListener('click', () => openAllInquiries().catch((error) => toast(error.message)));
$('#openContentAdminQuick')?.addEventListener('click', openContentAdmin);
$('#openBroadcastAdmin')?.addEventListener('click', () => openBroadcastAdmin().catch((error) => toast(error.message)));
$('#broadcastChannel')?.addEventListener('change', () => loadBroadcastPreview().catch((error) => toast(error.message)));
$('#broadcastAudience')?.addEventListener('change', () => loadBroadcastPreview().catch((error) => toast(error.message)));
$('#sendBroadcast')?.addEventListener('click', () => sendAdminBroadcast().catch((error) => toast(error.message)));
$('#userSearch')?.addEventListener('input', filterAdminUsers);
$('#userRoleFilter')?.addEventListener('change', filterAdminUsers);
$('#userStatusFilter')?.addEventListener('change', filterAdminUsers);
$('#adminUsersPrev')?.addEventListener('click', () => loadAdminUsersDirectory(state.adminUsersDirectory.page - 1).catch((error) => toast(error.message)));
$('#adminUsersNext')?.addEventListener('click', () => loadAdminUsersDirectory(state.adminUsersDirectory.page + 1).catch((error) => toast(error.message)));
$('#transactionSearch')?.addEventListener('input', filterAdminTransactions);
$('#transactionModeFilter')?.addEventListener('change', filterAdminTransactions);
$('#inquirySearch')?.addEventListener('input', filterAdminInquiries);
$('#inquiryStatusFilter')?.addEventListener('change', filterAdminInquiries);
$('#saveDraft').addEventListener('click', () => saveDraft().catch((error) => toast(error.message)));
$('#publishDesign').addEventListener('click', () => publishDesign().catch((error) => toast(error.message)));
$('#reloadAdmin')?.addEventListener('click', () => loadAdmin().catch((error) => toast(error.message)));
$('#reloadStaffRecent').addEventListener('click', () => loadStaffRecent().catch((error) => toast(error.message)));
$('#reloadUsers')?.addEventListener('click', () => loadAdmin().catch((error) => toast(error.message)));
$('#reloadContent').addEventListener('click', () => reloadContent().catch((error) => toast(error.message)));
$('#addPromotion').addEventListener('click', () => openContentEditor('promotion'));
$('#addShopItem').addEventListener('click', () => openContentEditor('shop'));
$('#editPromosQuick').addEventListener('click', openContentAdmin);
$('#editShopQuick').addEventListener('click', openContentAdmin);
$('#saveContentItem').addEventListener('click', () => saveContentItem().catch((error) => toast(error.message)));
$('#contentPriceType')?.addEventListener('change', syncContentPriceEditor);
$('#removeContentImage').addEventListener('click', () => {
  if (!state.editingContent) return;
  state.editingContent.imageSrc = '';
  $('#contentImageUrl').value = '';
  $('#contentImageFile').value = '';
  $('#contentImageFileName').textContent = 'Фотография удалена из карточки';
  updateContentImagePreview();
});
$('#contentImageFile').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file || !state.editingContent) return;
  const label = $('#contentImageFileName');
  label.textContent = 'Обрабатываем изображение…';
  try {
    state.editingContent.imageSrc = await imageFileToDataUrl(file);
    state.editingContent.fileName = file.name;
    $('#contentImageUrl').value = '';
    label.textContent = `${file.name} · сохранится как WEBP`;
    updateContentImagePreview();
  } catch (error) {
    event.target.value = '';
    label.textContent = 'JPG, PNG или WEBP · до 6 МБ';
    toast(error.message);
  }
});
$('#saveShift').addEventListener('click', () => saveShift().catch((error) => toast(error.message)));
$('#endShift').addEventListener('click', () => endShift().catch((error) => toast(error.message)));
$('#changeStaffButton').addEventListener('click', () => { renderStaffSession(); openModal('staffLoginModal'); });
$('#activateStaffButton').addEventListener('click', () => activateStaff().catch((error) => toast(error.message)));
$('#clearStaffButton').addEventListener('click', clearStaffSession);
$('#staffPinInput').addEventListener('input', (event) => { event.target.value = event.target.value.replace(/\D/g, '').slice(0, 6); });
$$('[data-design-color], [data-design-text], [data-design-section], [data-design-radius]').forEach((input) => input.addEventListener('input', () => {
  if (input.matches('[data-design-radius]')) $('#radiusValue').textContent = input.value;
  if (state.adminSettings) applyDesign(readDesignForm());
}));
window.addEventListener('error', (event) => {
  if (IS_VK) window.__PIVNIK_VK_DIAGNOSTICS__?.emit('VK_CLIENT_ERROR');
  console.error('Client error:', event.error || event.message);
  const bootScreen = $('#bootScreen');
  if (bootScreen && !bootScreen.classList.contains('hidden')) showBootActions('Ошибка запуска. Нажмите «Повторить» или откройте облегчённый режим.');
});
window.addEventListener('unhandledrejection', (event) => {
  if (IS_VK) window.__PIVNIK_VK_DIAGNOSTICS__?.emit('VK_CLIENT_ERROR');
  console.error('Unhandled promise rejection:', event.reason);
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshTelegramBridge();
});

window.addEventListener('online', updateNetworkBadge);
window.addEventListener('offline', updateNetworkBadge);
updateNetworkBadge();
boot();


// FINAL_PUBLIC_RELEASE_UI_GUARD_20260808
function scrubLegacyStageUi(root = document) {
  root.querySelectorAll?.('.beta-badge').forEach((node) => node.remove());
  const replacements = new Map([
    ['закрытая бета', ''],
    ['ЗАКРЫТАЯ БЕТА', ''],
    ['Правила бета-тестирования', 'Работа приложения'],
    ['Версия документа: бета 0.4', 'Редакция правил: 08.08.2026'],
    ['Награды за 1–3 место появятся после бета-теста.', 'Лига — информационный рейтинг по подтверждённой сумме покупок за текущий месяц.'],
    ['Тестировщик', 'Пионер Пивника'],
    ['Вы вошли в число первых участников закрытого бета-теста.', 'Вы вошли в число первых 30 участников «Пивника».']
  ]);
  const walker = document.createTreeWalker(root.body || root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    let text = node.nodeValue || '';
    for (const [from, to] of replacements) text = text.split(from).join(to);
    if (text !== node.nodeValue) node.nodeValue = text;
  }
}
document.addEventListener('DOMContentLoaded', () => {
  scrubLegacyStageUi(document);
  new MutationObserver(() => scrubLegacyStageUi(document)).observe(document.body, { childList: true, subtree: true, characterData: true });
});
