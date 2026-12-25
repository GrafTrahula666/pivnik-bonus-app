import { Worker, workerData, parentPort } from 'node:worker_threads';
import { issueRunTicket, readRunTicket } from './run-leaderboard.js';

export const WINTER_CHAPTER_ONE_REWARD = 'pivnik-winter-2026-chapter-1';
const owner = id => WINTER_CHAPTER_ONE_REWARD + ':' + id;
const seedOf = ticket => Buffer.from(ticket.split('.')[2], 'base64url').readUInt32BE();
const invalid = () => Object.assign(new Error('Прохождение не подтверждено.'), { statusCode: 422 });
const busy = () => Object.assign(new Error('Повторите проверку чуть позже.'), { statusCode: 503 });

export async function beginWinter(pool, secret, id) {
  const prior = await pool.query('SELECT 1 FROM reward_grants WHERE code = $1 AND user_id = $2::bigint', [WINTER_CHAPTER_ONE_REWARD, id]);
  if (prior.rowCount) return { claimed: true };
  const ticket = issueRunTicket(secret, owner(id));
  return { ticket, seed: seedOf(ticket) };
}

// Verify the exact fixed-step controls in a bounded worker, outside the HTTP event loop.
let running = 0;
async function verifyReplay(proof) {
  if (running >= 2) throw busy();
  running++;
  try {
    const worker = new Worker(new URL(import.meta.url), { workerData: { winter: proof }, env: {} });
    try {
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(busy()), 8000);
        worker.once('message', value => { clearTimeout(timer); resolve(value === true); });
        worker.once('error', () => { clearTimeout(timer); reject(busy()); });
        worker.once('exit', () => { clearTimeout(timer); reject(busy()); });
      });
    } finally { await worker.terminate(); }
  } finally { running--; }
}

export async function claimWinter(pool, secret, id, body, grantReward) {
  if (typeof body?.ticket !== 'string' || body.ticket.length > 200) throw invalid();
  const run = readRunTicket(secret, body.ticket, owner(id));
  // Tickets issued before the higher jump shipped have unversioned controls.
  const { ticks, mode, hero, controls, restart, version = 3 } = body;
  if (version !== 3 && version !== 4) throw invalid();
  if (!run || !Number.isInteger(ticks) || ticks < 1 || ticks > 108000 ||
      ticks > (Date.now() - run.startedAt + 1500) * 0.06 ||
      !['normal', 'hardcore'].includes(mode) || !Number.isInteger(hero) || hero < 1 || hero > 9 ||
      !Array.isArray(controls) || controls.length > ticks || !Number.isInteger(restart) ||
      restart < 0 || restart >= ticks) throw invalid();
  if (!await verifyReplay({ ticks, mode, hero, controls, restart, version, seed: seedOf(body.ticket) })) throw invalid();

  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    // Keep ownership stable even when two linked accounts are being merged.
    const active = await db.query(
      'SELECT id FROM users WHERE id=$1::bigint AND deleted_at IS NULL AND merged_into_user_id IS NULL FOR UPDATE', [id]
    );
    if (!active.rowCount) throw invalid();
    const wallet = await db.query('SELECT balance FROM wallets WHERE user_id=$1::bigint FOR UPDATE', [id]);
    if (!wallet.rowCount) throw new Error('Winter reward wallet missing');
    const reward = await grantReward(db, id, WINTER_CHAPTER_ONE_REWARD, 50, 'winter-game', 'Новогодний переполох · Победа над Снеговиком');
    await db.query('COMMIT');
    return { granted: reward.granted, amount: reward.amount, balance: reward.balanceAfter ?? Number(wallet.rows[0].balance) };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
}

export async function replayWinter({ ticks, mode, hero, controls, restart, seed, version = 3 }) {
  if (version !== 3 && version !== 4) return false;
  const { createFight, step } = await import('./minigames/pivnik-winter/fight.mjs');
  const { startStreet } = await import('./minigames/pivnik-winter/street.mjs');
  const fresh = () => {
    const state = createFight(mode, seed, 0, hero);
    state.version = version;
    return state;
  };
  let state = startStreet(fresh()), index = 0, move = 0, crossed = false;
  for (let t = 0; t < ticks; t++) {
    if (t && restart === t) {
      if (!crossed || state.stats.roadTicks !== t) return false;
      state = fresh();
      move = 0;
    }
    if (state.status !== 'fight') return false;
    const input = { move };
    const row = controls[index];
    if (row && row[0] === t) {
      if (!Array.isArray(row) || row.length < 5 || row.length > 17 ||
          (row.length - 5) % 3 || !row.every(Number.isFinite)) return false;
      const [, axis, flags, dash, angle] = row;
      if (Math.abs(axis) > 1 || !Number.isInteger(flags) || flags < 0 || flags > 15 ||
          ![-1, 0, 1].includes(dash) || Math.abs(angle) > 7) return false;
      input.move = move = axis;
      input.jump = !!(flags & 1);
      input.rise = !!(flags & 2);
      input.drop = !!(flags & 4);
      input.dash = dash;
      if (flags & 8) input.super = { angle };
      for (let i = 5; i < row.length; i += 3) {
        const x = row[i], y = row[i + 1], hold = row[i + 2];
        if (mode !== 'hardcore' || x < 0 || x > 960 || y < 0 || y > 540 ||
            !Number.isInteger(hold) || hold < 0 || hold > t) return false;
        if (i === 5) input.fire = { x, y, hold };
        else (input.extraFire ??= []).push({ x, y, hold });
      }
      index++;
    }
    step(state, input);
    if (!state.road && state.stats.roadTicks > 0) crossed = true;
  }
  return index === controls.length && crossed && state.phase === 2 && state.status === 'win';
}

if (parentPort && workerData?.winter) {
  replayWinter(workerData.winter).then(value => parentPort.postMessage(value));
}
