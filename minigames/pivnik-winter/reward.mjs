import { RULES } from './rules.mjs';

// Sparse changes in movement plus one-tick actions. No frames, positions or scores.
export function recordTick(proof, input) {
  const move = Math.round(input.move * 1000) / 1000 || 0;
  input.move = move;
  const flags = (input.jump ? 1 : 0) | (input.rise ? 2 : 0) |
    (input.drop ? 4 : 0) | (input.super ? 8 : 0);
  const t = proof.ticks++;
  if (!flags && !input.dash && !input.fire && move === proof.last) return;
  proof.last = move;
  const row = [t, move, flags, input.dash || 0, input.super?.angle || 0];
  if (input.fire) {
    for (const shot of [input.fire, ...(input.extraFire || [])])
      row.push(shot.x, shot.y, shot.hold);
  }
  proof.controls.push(row);
}

export function winterReward(tell) {
  const hint = document.getElementById('prize-hint');
  const status = document.getElementById('prize');
  const retry = document.getElementById('claim-again');
  const bosses = ['', 'Снеговика', 'Деда Мороза', 'Ёлку'];
  const sessions = new Map(), pending = new Map(), claimed = new Set();
  let chapter = 1, serial = 0, proof, checkpoint, submission, request, enabled = false;
  let treeNotice = '';

  function updateHint() {
    const available = enabled && !claimed.has(chapter);
    const offer = chapter === 3 ? '· +50 за Ёлку' : '· +50 Б';
    hint.parentElement.classList.toggle('tree-offer', available && chapter === 3);
    hint.textContent = !available ? '➜' : pending.has(chapter) ? '…' : offer;
    hint.parentElement.title = available ? 'Победи ' + bosses[chapter] + ' впервые и получи 50 бонусов' : '';
  }
  function enroll(fromSave) {
    const key = fromSave ? 'tree' : chapter;
    const session = sessions.get(key);
    if (!enabled || claimed.has(chapter) || (session && Date.now() - session.at < 300000))
      return Promise.resolve(true);
    if (pending.has(key)) return pending.get(key).promise;
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    const requestId = ++serial;
    const timer = setTimeout(() => {
      pending.delete(key);
      updateHint();
      resolve(false);
    }, 15000);
    pending.set(key, { chapter, requestId, promise, resolve, timer });
    updateHint();
    tell('enroll', { chapter, fromSave, requestId });
    return promise;
  }
  function submit() {
    if (!submission) return;
    retry.hidden = true;
    status.textContent = 'Проверяем прохождение…';
    request = ++serial;
    tell('claim', { proof: submission, requestId: request });
  }
  retry.addEventListener('click', submit);
  return {
    message(m) {
      if (m.type === 'init' && m.rewards && !enabled) {
        enabled = true;
        enroll(false);
      } else if (m.type === 'enroll-reply') {
        const key = m.fromSave ? 'tree' : m.chapter ?? 1;
        const entry = pending.get(key);
        if (!entry || entry.requestId !== m.requestId || entry.chapter !== (m.chapter ?? 1)) return;
        clearTimeout(entry.timer);
        pending.delete(key);
        if (m.claimed) claimed.add(entry.chapter);
        if (m.ticket) sessions.set(key, { seed: m.seed, ticket: m.ticket, at: Date.now() });
        updateHint();
        entry.resolve(!!(m.ticket || m.claimed));
      } else if (m.type === 'claim-reply' && submission && request === m.requestId) {
        if (m.error) {
          status.textContent = m.refused ? 'Прохождение не подтверждено' : 'Нет связи с сервером наград';
          retry.hidden = !!m.refused;
          return;
        }
        const boss = submission.chapter;
        claimed.add(boss);
        updateHint();
        status.textContent = m.granted
          ? '+50 бонусов за ' + bosses[boss] + '!'
          : '50 бонусов за ' + bosses[boss] + ' уже получены';
        if (boss === 3 && m.granted) treeNotice = status.textContent;
        submission = null;
      }
    },
    select(value) {
      chapter = value;
      updateHint();
      if (enabled) enroll(false);
    },
    prepare(fromSave = false) {
      return enroll(fromSave);
    },
    start(phase, fromCheckpoint, hero, mode, practice = false) {
      status.hidden = retry.hidden = true;
      treeNotice = '';
      submission = null;
      const fromSave = chapter === 3 && phase === 0;
      const session = sessions.get(fromSave ? 'tree' : chapter);
      if (practice || !enabled || claimed.has(chapter)) {
        proof = null;
      } else if ((phase === -1 || fromSave) && session) {
        proof = { ticket: session.ticket, chapter, fromSave, version: RULES.version, hero, mode,
          ticks: 0, last: 0, controls: [], restart: 0 };
        checkpoint = null;
      } else if (fromCheckpoint && checkpoint && proof?.chapter === chapter) {
        proof.controls.length = checkpoint.length;
        proof.ticks = proof.restart = checkpoint.tick;
        proof.last = 0;
      } else proof = null;
      return proof ? session.seed : undefined;
    },
    tick(input) {
      if (proof) recordTick(proof, input);
      return input;
    },
    reachedBoss() {
      if (proof) checkpoint = { tick: proof.ticks, length: proof.controls.length };
    },
    get treeNotice() { return treeNotice; },
    win() {
      if (!enabled) return;
      if (proof) {
        status.hidden = false;
        submission = proof;
        proof = null;
        submit();
      } else if (claimed.has(chapter)) {
        status.hidden = false;
        status.textContent = '50 бонусов за ' + bosses[chapter] + ' уже получены';
      }
    }
  };
}
