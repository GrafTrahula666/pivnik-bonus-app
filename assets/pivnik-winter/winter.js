import { VISIT_REWARDS } from './visit-rewards.js?v=2';
import { mountStandings } from './standings.js?v=1';

const root = '/assets/pivnik-winter/';
const byId = (id) => document.getElementById(id);
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const useMotion = () => !motion.matches && !document.hidden
  && !(navigator.deviceMemory <= 2 || navigator.hardwareConcurrency <= 2);
const easing = 'cubic-bezier(.5,0,.4,1)';
const ornaments = [
  { title: 'Колесо', target: 'openWheelButton', x: 30, y: 21.6, color: '#ffd18d' },
  { title: 'Игры', target: 'labPlayground', x: 74.6, y: 33.6, color: '#94ccff' },
  { title: 'Лига', target: 'labLeague', x: 26.8, y: 50.4, color: '#ffa9cb' },
  { title: 'Достижения', target: 'labAchievements', x: 74, y: 62, color: '#e1bdff' },
  { title: 'Магазин', target: 'labShop', x: 30.5, y: 81, color: '#83ebc0' }
];
function move(element, target) {
  target.append(element);
}

function button(name, className, action) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = name;
  element.addEventListener('click', action);
  return element;
}

function animate(element, frames, options) {
  return useMotion() && element.animate ? element.animate(frames, options) : null;
}

function numberOfVisits(count) {
  const last = count % 10;
  const tens = count % 100;
  const noun = tens >= 11 && tens <= 14 ? 'визитов'
    : last === 1 ? 'визит' : last >= 2 && last <= 4 ? 'визита' : 'визитов';
  return count + ' ' + noun;
}

let stylesheet;
function loadStylesheet() {
  stylesheet ||= new Promise((resolve, reject) => {
    const style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = root + 'winter.css?v=7';
    style.onload = resolve;
    style.onerror = reject;
    document.head.append(style);
  });
  return stylesheet;
}

async function demonstrationProgress(params) {
  if (params.get('demo') !== '1' || params.get('winter-demo') !== '1'
      || window.Telegram?.WebApp?.initData) return null;
  try {
    const response = await fetch('/api/health', { cache: 'no-store' });
    if (!response.ok || (await response.json()).environment !== 'development') return null;
    const count = Number(params.get('visits') ?? 2);
    return { visits: Number.isSafeInteger(count) && count >= 0 ? count : 2, delivered: [] };
  } catch {
    return null;
  }
}

export async function mountVisitProgress({ renderFrame, fetchProgress, fetchLeaderboard, onUpdated, onError, selectedFrame, applyFrame }) {
  await loadStylesheet();
  const shell = byId('appShell');
  const stage = shell.querySelector('.winter-home');
  const menu = shell.querySelector('.profile-menu');
  const demo = await demonstrationProgress(new URLSearchParams(location.search));
  let visits = null;
  let markedToday = false;
  let applyingFrame = false;
  let request;
  let opening = false;
  const dialog = document.createElement('dialog');
  dialog.className = 'winter-visit-dialog';
  dialog.setAttribute('aria-labelledby', 'winterVisitTitle');
  dialog.innerHTML = `
    <div class="winter-visit-top"></div>
    <h1 id="winterVisitTitle">Путь Пивника</h1>
    <div class="winter-visit-summary">
      <small></small><strong></strong><progress aria-label="Прогресс до награды"></progress><span></span>
    </div>
    <ol class="winter-visit-rewards"></ol>
    <p>Первая подтверждённая покупка по вашему бонусному аккаунту за сутки считается визитом. Сутки считаются по Москве. Визиты копятся бессрочно.</p>
    <div class="winter-visit-dock"></div>
    <section class="winter-board winter-visit-board" aria-labelledby="winterVisitBoardTitle" hidden>
      <h2 id="winterVisitBoardTitle">Рейтинг по визитам</h2>
    </section>`;
  shell.append(dialog);
  const board = dialog.querySelector('.winter-visit-board');
  board.hidden = Boolean(demo);
  const refreshLeaderboard = mountStandings(board, {
    fetchPage: fetchLeaderboard,
    countLabel: 'Участников',
    empty: 'Пока нет участников с подтверждёнными визитами.',
    describeVisits(count) {
      const reached = VISIT_REWARDS.findLast((reward) => count >= reward.visits);
      return { level: reached ? 'Рубеж · ' + numberOfVisits(reached.visits) : 'Начало пути', count: numberOfVisits(count) };
    }
  });
  const summary = dialog.querySelector('.winter-visit-summary');
  const list = dialog.querySelector('.winter-visit-rewards');
  const rowViews = VISIT_REWARDS.map((reward) => {
    const row = document.createElement('li');
    const note = reward.achievement ? '3 литра пива, рамка VIP и ' + reward.bonus + ' бонусов · 18+' : '';
    row.innerHTML = `<span class="winter-visit-number" aria-label="${numberOfVisits(reward.visits)}">${reward.visits}</span>
      <div><b>${reward.title}${reward.pickup && !reward.achievement ? ' · 18+' : ''}</b>
      ${note ? '<small>' + note + '</small>' : ''}<small class="winter-pickup-state"></small></div>
      <span class="winter-visit-check" aria-label="Рубеж пройден" hidden>✓</span>`;
    if (reward.frame) {
      const details = document.createElement('details');
      details.className = 'winter-frame-details';
      const label = document.createElement('summary');
      label.textContent = 'Примерить рамку';
      const preview = document.createElement('div');
      preview.className = 'winter-frame-preview';
      preview.dataset.frame = reward.frame;
      preview.setAttribute('role', 'img');
      preview.setAttribute('aria-label', 'Предпросмотр рамки «' + (reward.frameTitle || reward.title) + '»');
      const status = document.createElement('small');
      status.className = 'winter-frame-status';
      status.setAttribute('role', 'status');
      const choose = button('Применить', 'winter-choose-frame', async () => {
        if (applyingFrame || demo || visits < reward.visits || selectedFrame() === reward.frame) return;
        applyingFrame = true;
        status.textContent = 'Применяем…';
        updateFrameActions();
        try {
          await applyFrame(reward.frame);
          for (const status of dialog.querySelectorAll('.winter-frame-status')) status.textContent = '';
        } catch (error) {
          status.textContent = error.message || 'Не удалось применить рамку.';
        } finally {
          applyingFrame = false;
          updateFrameActions();
        }
      });
      choose.hidden = true;
      details.append(label, preview, choose, status);
      row.querySelector('div').append(details);
    }
    list.append(row);
    return { reward, row };
  });

  function render(progress) {
    const previous = visits;
    visits = progress.visits;
    markedToday = progress.markedToday === true;
    const next = VISIT_REWARDS.find((reward) => reward.visits > visits);
    const countLabel = next ? visits + ' из ' + numberOfVisits(next.visits) : numberOfVisits(visits);
    summary.querySelector('small').textContent = next ? 'До следующей награды' : 'Все награды открыты';
    summary.querySelector('strong').textContent = next ? 'Ещё ' + numberOfVisits(next.visits - visits) : numberOfVisits(visits);
    summary.querySelector('span').textContent = markedToday ? countLabel + ' · Сегодня засчитано' : countLabel;
    const bar = summary.querySelector('progress');
    bar.max = next?.visits ?? 25;
    bar.value = visits;
    if (entry) entry.querySelector('small').textContent = countLabel + (next ? ' · ' + (next.frame && !next.achievement ? 'Шапочка' : next.title) : '');
    for (const { reward, row } of rowViews) {
      const earned = visits >= reward.visits;
      row.classList.toggle('earned', earned);
      row.classList.toggle('next', reward === next);
      row.querySelector('.winter-visit-check').hidden = !earned;
      row.querySelector('.winter-pickup-state').textContent = reward.pickup && earned && !demo
        ? (progress.delivered.includes(reward.visits) ? 'Выдано' : 'Забрать у сотрудника') : '';
    }
    updateFrameActions();
    if (previous !== null && !demo && VISIT_REWARDS.some((reward) => reward.visits > previous && reward.visits <= visits)) {
      onUpdated();
    }
  }

  function updateFrameActions() {
    for (const { reward, row } of rowViews) {
      if (!reward.frame) continue;
      const choose = row.querySelector('.winter-choose-frame');
      const status = row.querySelector('.winter-frame-status');
      const unlocked = visits !== null && visits >= reward.visits;
      const active = selectedFrame() === reward.frame;
      choose.hidden = !unlocked || Boolean(demo);
      choose.disabled = applyingFrame || active;
      choose.textContent = active ? 'На аватаре' : 'Применить';
      if (!unlocked) status.textContent = 'Нужно визитов: ' + reward.visits;
      else if (active && !applyingFrame) status.textContent = '';
    }
  }

  function refresh() {
    request ||= Promise.resolve().then(() => demo || fetchProgress()).then(render)
      .finally(() => { request = null; });
    return request;
  }

  let pendingAction;
  let historyEntry = false;
  function close() {
    if (dialog.open) dialog.close();
  }
  const back = button('← Назад', 'winter-back', close);
  dialog.querySelector('.winter-visit-top').append(back);
  if (demo) {
    const caption = document.createElement('span');
    caption.textContent = 'Демонстрация';
    dialog.querySelector('.winter-visit-top').append(caption);
  }
  dialog.querySelector('.winter-visit-dock').append(button('Показать QR', 'winter-visit-qr', () => {
    pendingAction = () => byId('heroQrButton').click();
    close();
  }));
  window.addEventListener('popstate', () => {
    if (!dialog.open || history.state?.pivnikWinterVisits) return;
    historyEntry = false;
    close();
  });
  const telegramBack = window.Telegram?.WebApp?.BackButton;
  dialog.addEventListener('close', () => {
    shell.classList.remove('winter-paused');
    telegramBack?.hide?.();
    if (historyEntry && history.state?.pivnikWinterVisits) history.back();
    historyEntry = false;
    const action = pendingAction;
    pendingAction = null;
    action?.();
    const opener = stage?.getClientRects().length ? entry : profileEntry;
    opener?.focus({ preventScroll: true });
    if (opener) animate(opener, [{ opacity: .48, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], {
      duration: 290,
      easing: 'ease-out'
    });
  });
  async function open(event) {
    if (dialog.open || opening) return;
    opening = true;
    const source = event.currentTarget.getBoundingClientRect();
    try {
      await refresh();
    } catch (error) {
      onError(error);
      if (visits === null) return;
    } finally {
      opening = false;
    }
    for (const frame of dialog.querySelectorAll('.winter-frame-preview')) {
      frame.innerHTML = renderFrame(frame.dataset.frame);
    }
    dialog.showModal();
    if (!demo) void refreshLeaderboard();
    shell.classList.add('winter-paused');
    history.pushState({ ...history.state, pivnikWinterVisits: true }, '');
    historyEntry = true;
    telegramBack?.show?.();
    const target = summary.getBoundingClientRect();
    const dx = (source.left + source.width / 2) - (target.left + target.width / 2);
    const dy = (source.top + source.height / 2) - (target.top + target.height / 2);
    animate(summary, [
      { transform: `translate(${dx}px,${dy}px) scale(.86)`, opacity: .45 },
      { transform: 'none', opacity: 1 }
    ], { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' });
    animate(summary.querySelector('progress'), [
      { transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }
    ], { duration: 330, delay: 200, fill: 'backwards' });
    list.querySelectorAll('li').forEach((row, index) => animate(row, [
      { opacity: 0, transform: 'translateY(12px)' },
      { opacity: 1, transform: 'none' }
    ], { duration: 260, delay: 185 + index * 42, fill: 'backwards', easing: 'ease-out' }));
  }

  const entry = stage ? button('', 'winter-visit-entry', open) : null;
  if (entry) {
    entry.innerHTML = '<span><b>Путь Пивника</b><small>Награды за визиты</small></span><i aria-hidden="true">›</i>';
    stage.querySelector('.winter-dock').before(entry);
  }
  const profileEntry = button('', '', open);
  profileEntry.innerHTML = '<span aria-hidden="true">✦</span><div><b>Путь Пивника</b><small>Награды за визиты</small></div><i aria-hidden="true">›</i>';
  menu?.prepend(profileEntry);
  void refresh().catch(() => {});
  const qrModal = byId('qrModal');
  if (qrModal) {
    let wasOpen = qrModal.classList.contains('open');
    new MutationObserver(() => {
      const open = qrModal.classList.contains('open');
      if (wasOpen && !open) void refresh().catch(() => {});
      wasOpen = open;
    }).observe(qrModal, { attributes: true, attributeFilter: ['class'] });
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refresh().catch(() => {});
  });
  return refresh;
}

// The sprite contains 96 whole 72px frames. Blend neighbours at their native
// resolution so fractional CSS pixels never sample a strip of the next frame.
function animateEarth(canvas, shell, home) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const atlas = new Image();
  let elapsed = 0, last = null, handle = 0;
  function paint() {
    const frame = elapsed * 96 / 80000;
    const i = Math.floor(frame);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, 72, 72);
    ctx.drawImage(atlas, 0, i * 72, 72, 72, 0, 0, 72, 72);
    ctx.globalAlpha = frame - i;
    ctx.drawImage(atlas, 0, ((i + 1) % 96) * 72, 72, 72, 0, 0, 72, 72);
  }
  function tick(now) {
    if (last === null) last = now;
    if (now - last >= 32) {
      elapsed = (elapsed + Math.min(now - last, 80)) % 80000;
      last = now;
      paint();
    }
    handle = requestAnimationFrame(tick);
  }
  function update() {
    const running = useMotion() && home.classList.contains('active') && !shell.classList.contains('winter-paused');
    if (running && !handle) handle = requestAnimationFrame(tick);
    if (!running && handle) {
      cancelAnimationFrame(handle);
      handle = 0;
      last = null;
    }
  }
  atlas.onload = () => {
    paint();
    const observer = new MutationObserver(update);
    for (const target of [shell, home]) observer.observe(target, { attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', update);
    update();
  };
  atlas.src = root + 'earth.webp';
}

export async function mountWinter() {
  const shell = byId('appShell');
  const home = document.querySelector('.client-home[data-screen="client"]');
  const lab = byId('spaceverseLabScreen');
  const profile = document.querySelector('.bottom-nav [data-target="profile"]');
  const qr = byId('heroQrButton');
  const avatar = byId('profileAvatar');
  const labEntry = byId('openSpaceverseLab');
  const wheelEntry = byId('openWheelButton');
  if (![shell, home, lab, profile, qr, avatar, labEntry, wheelEntry].every(Boolean)) {
    throw new Error('Нет обязательных элементов главной Пивника');
  }

  await loadStylesheet();

  const stage = document.createElement('div');
  stage.className = 'winter-home';
  stage.innerHTML = `
    <div class="winter-header"><strong class="winter-wordmark">ПИВНИК</strong></div>
    <div class="winter-id">
      <div class="winter-avatar"></div>
      <div class="winter-profile-copy">
        <button type="button" class="winter-profile-name" aria-label="Открыть профиль"></button>
        <div class="winter-status"></div>
      </div>
      <button type="button" class="winter-wheel-mini" aria-label="Колесо Пивника">
        <span aria-hidden="true" class="winter-wheel-symbol"></span>
        <span class="winter-wheel-count" hidden>1</span>
      </button>
    </div>
    <button class="winter-wallet" type="button"><small>бонусов</small><span>История ›</span></button>
    <div class="winter-liters"><div><span>До подарка</span></div></div>
    <div class="winter-scene">
      <div class="winter-landscape" aria-hidden="true">
        <canvas class="winter-earth" width="72" height="72"></canvas>
        <span class="winter-lights"></span>
      </div>
      <span class="winter-meteor" aria-hidden="true"></span>
    </div>
    <nav class="winter-dock" aria-label="Быстрые действия"></nav>`;
  const slot = (selector) => stage.querySelector(selector);
  const refresh = button('↻', 'winter-refresh', () => byId('refreshButton').click());
  refresh.setAttribute('aria-label', 'Обновить данные');
  const network = byId('networkBadge');
  const networkLabel = document.createElement('span');
  networkLabel.className = 'winter-network';
  function syncNetwork() {
    networkLabel.textContent = network.textContent;
  }
  new MutationObserver(syncNetwork).observe(network, { childList: true, subtree: true, characterData: true });
  syncNetwork();
  slot('.winter-header').append(networkLabel, refresh);
  move(avatar, slot('.winter-avatar'));
  move(byId('clientName'), slot('.winter-profile-name'));
  move(byId('openStatuses'), slot('.winter-status'));
  const percent = document.createElement('span');
  percent.className = 'winter-percent';
  const status = byId('profileStatus');
  function syncPercent() {
    const rate = status.textContent.match(/[0-9]+(?:[.,][0-9]+)?%/);
    percent.textContent = rate ? ' · ' + rate[0] + ' бонусами' : '';
  }
  new MutationObserver(syncPercent).observe(status, { childList: true, subtree: true, characterData: true });
  syncPercent();
  slot('#statusName').after(percent);
  slot('.winter-wallet').prepend(byId('clientBalance'));
  move(byId('beerProgressText'), slot('.winter-liters > div'));
  move(byId('beerProgressBar'), slot('.winter-liters'));
  const gift = byId('beerGiftReady');
  if (gift) move(gift, slot('.winter-liters'));
  qr.textContent = 'Показать QR';
  slot('.winter-dock').append(qr);
  slot('.winter-profile-name').addEventListener('click', () => profile.click());
  avatar.setAttribute('aria-label', 'Открыть профиль');
  function enterProfile(event) {
    if (event.type === 'keydown' && !['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    profile.click();
  }
  slot('.winter-avatar').addEventListener('click', enterProfile, true);
  slot('.winter-avatar').addEventListener('keydown', enterProfile, true);
  slot('.winter-wallet').addEventListener('click', () => {
    profile.click();
    requestAnimationFrame(() => document.querySelector('.profile-history-card')?.scrollIntoView());
  });
  const mini = slot('.winter-wheel-mini');
  mini.addEventListener('click', () => wheelEntry.click());
  function wheelBadge() {
    const free = wheelEntry.dataset.freeSpin === 'true';
    stage.querySelectorAll('.winter-wheel-count').forEach(badge => { badge.hidden = !free; });
    const badge = lab.querySelector('.winter-wheel-count');
    if (badge) badge.hidden = !free;
    mini.setAttribute('aria-label', free ? 'Колесо Пивника, одно бесплатное вращение' : 'Колесо Пивника');
  }
  new MutationObserver(wheelBadge).observe(wheelEntry, { attributes: true, attributeFilter: ['data-free-spin'] });
  wheelBadge();

  const tree = document.createElement('div');
  tree.className = 'winter-tree';
  tree.innerHTML = '<div class="winter-tree-art"></div><div class="winter-lab-links"></div>';
  const treeArt = tree.querySelector('.winter-tree-art');
  const toolStrip = lab.querySelector('.lab-tools');
  tree.prepend(toolStrip);
  const title = document.createElement('span');
  title.className = 'winter-lab-title';
  title.textContent = 'PIVNIK Lab';
  toolStrip.insertBefore(title, toolStrip.querySelector('#labGuide'));
  tree.querySelector('.winter-lab-links').append(
    button('Для бизнеса', '', () => byId('labBusiness').click()),
    button('Стать партнёром', '', () => byId('labPartner').click())
  );
  let inFlight = false;
  async function fly(element, frames, duration, onFinish) {
    if (inFlight) return;
    const animation = animate(element, frames, { duration, easing });
    if (!animation) {
      onFinish();
      return;
    }
    inFlight = true;
    const stop = () => animation.cancel();
    document.addEventListener('visibilitychange', stop, { once: true });
    try {
      await animation.finished;
      onFinish();
    } catch (error) {
      if (error.name !== 'AbortError') throw error;
    } finally {
      inFlight = false;
      document.removeEventListener('visibilitychange', stop);
    }
  }
  for (const { title: name, target, x, y, color } of ornaments) {
    const spot = button('', 'winter-ornament', () => {
      if (inFlight) return;
      animate(tree, [{ boxShadow: 'inset 0 0 0 transparent' },
        { boxShadow: 'inset 0 0 100px ' + color + '88', backgroundColor: color + '38' }
      ], { duration: 560, easing });
      treeArt.style.transformOrigin = `${x}% ${y}%`;
      void fly(treeArt, [{ transform: 'scale(1)' }, { transform: 'scale(4)', opacity: 0 }], 560, () => {
        if (lab.classList.contains('active') && !document.querySelector('dialog[open], .modal.open')) {
          byId(target)?.click();
        }
      });
    });
    spot.style.setProperty('--x', x + '%');
    spot.style.setProperty('--y', y + '%');
    spot.style.setProperty('--ornament', color);
    const label = document.createElement('span');
    label.textContent = name;
    if (target === 'openWheelButton') {
      const badge = document.createElement('i');
      badge.className = 'winter-wheel-count';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = '1';
      label.append(badge);
    }
    spot.append(label);
    treeArt.append(spot);
  }
  lab.classList.add('winter-lab');
  lab.append(tree);
  wheelBadge();
  const avatarStep = byId('profileSetupBack');
  if (avatarStep) avatarStep.textContent = '← К аватару';
  const guide = byId('labWelcome');
  guide.querySelector('h2').textContent = 'Пивник Лаб';
  const list = guide.querySelector('dl');
  const rows = [...list.children];
  const planets = ['Сатурн', 'Земля', 'Экзопланета', 'Звезда', 'Зелёная планета'];
  list.replaceChildren();
  ornaments.forEach(({ title }, index) => {
    const row = document.createElement('div');
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = planets[index];
    description.textContent = title;
    row.append(term, description);
    list.append(row);
  });
  list.append(...rows.slice(-2));
  const hall = button('Лига и достижения', 'lab-secondary', () => {
    guide.close();
    byId('labPantheon').click();
  });
  byId('labWelcomeContinue').before(hall);
  byId('labPantheonTitle').textContent = 'Лига и достижения';

  const scene = slot('.winter-scene');
  const enterLab = () => {
    void fly(scene, [{ transform: 'scale(1)' }, { transform: 'scale(3.6)', opacity: 0 }], 630, () => {
      if (home.classList.contains('active') && !document.querySelector('.modal.open, dialog[open]')) labEntry.click();
    });
  };
  scene.append(button('', 'winter-tree-hit', enterLab));
  scene.querySelector('button').setAttribute('aria-label', 'Подлететь к ёлке');
  const game = button('', 'winter-game-entry', () => byId('labWinterFight').click());
  game.innerHTML = `
    <strong>Новогодний<br>переполох</strong>
    <small>Участвуйте в ивенте<br>от бара «Пивник»</small>
    <span class="winter-game-cta" aria-hidden="true">ЖМИ <span>→</span></span>`;
  game.setAttribute('aria-label', 'Играть в «Новогодний переполох»');
  scene.append(game);
  slot('.winter-dock').append(button('Пивник Лаб', 'winter-lab-entry', enterLab));
  home.prepend(stage);
  animateEarth(slot('.winter-earth'), shell, home);
  home.classList.add('winter-home-screen');
  shell.classList.add('pivnik-winter');
  document.querySelector('#labPlaygroundTitle').textContent = 'Игры';
  document.querySelector('#labPlaygroundDialog .lab-sheet-kicker').textContent = 'Пивник Лаб';

  function syncOverlay() {
    shell.classList.toggle('winter-paused', Boolean(document.querySelector('.modal.open, dialog[open]')));
  }
  const overlays = new MutationObserver(syncOverlay);
  document.querySelectorAll('.modal, dialog').forEach(overlay => {
    overlays.observe(overlay, { attributes: true, attributeFilter: ['class', 'open'] });
  });
  syncOverlay();
  function syncMotion() {
    shell.classList.toggle('winter-static', !useMotion());
  }
  document.addEventListener('visibilitychange', syncMotion);
  if (motion.addEventListener) motion.addEventListener('change', syncMotion);
  else motion.addListener(syncMotion);
  syncMotion();
}
