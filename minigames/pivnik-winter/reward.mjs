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
  let session, proof, checkpoint, submission, loading, ready, enabled = false;
  function enroll() {
    if (loading) return loading;
    loading = new Promise(resolve => { ready = resolve; });
    hint.textContent = '…';
    tell('enroll');
    return loading;
  }
  function submit() {
    retry.hidden = true;
    status.textContent = 'Проверяем прохождение…';
    tell('claim', { proof: submission });
  }
  retry.addEventListener('click', submit);
  return {
    message(m) {
      if (m.type === 'init' && m.rewards && !enabled) {
        enabled = true;
        enroll();
      } else if (m.type === 'enroll-reply' && loading) {
        session = m.error ? null : { ...m, at: Date.now() };
        hint.textContent = !session ? '↻' : session.claimed ? '➜' : '· +50 Б';
        hint.parentElement.title = session?.ticket ? '50 бонусов за первую победу в главе I' : '';
        ready();
        loading = null;
      } else if (m.type === 'claim-reply' && submission) {
        if (m.error) {
          status.textContent = m.refused ? 'Прохождение не подтверждено' : 'Нет связи с сервером наград';
          retry.hidden = !!m.refused;
          return;
        }
        session = { claimed: true };
        hint.textContent = '➜';
        hint.parentElement.title = '';
        status.textContent = m.granted ? '+50 бонусов за первую победу!' : '50 бонусов уже получены';
        submission = null;
      }
    },
    async prepare() {
      if (!enabled || session?.claimed) return true;
      if (!session || Date.now() - session.at > 300000) await enroll();
      return !!session;
    },
    start(phase, fromCheckpoint, hero, mode) {
      status.hidden = retry.hidden = true;
      submission = null;
      if (phase === -1 && session?.ticket) {
        proof = { ticket: session.ticket, version: RULES.version, hero, mode, ticks: 0, last: 0, controls: [], restart: 0 };
        checkpoint = null;
      } else if (fromCheckpoint && checkpoint && proof) {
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
    win() {
      if (!enabled) return;
      status.hidden = false;
      if (proof) {
        submission = proof;
        submit();
      } else status.textContent = '50 бонусов уже получены';
    }
  };
}
