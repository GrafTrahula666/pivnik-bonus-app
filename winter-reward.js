import { Worker, workerData, parentPort } from 'node:worker_threads';
import { issueRunTicket, readRunTicket } from './run-leaderboard.js';

export const WINTER_CHAPTER_ONE_REWARD = 'pivnik-winter-2026-chapter-1';
const rewards = new Map([
  [1, { code: WINTER_CHAPTER_ONE_REWARD, boss: 'Снеговиком' }],
  [2, { code: 'pivnik-winter-2026-chapter-2', boss: 'Дедом Морозом' }],
  [3, { code: 'pivnik-winter-2026-chapter-3', boss: 'Ёлкой' }]
]);
// Separate tickets for each route. Starting at the tree still requires both of its phases.
function target(id, { chapter = 1, fromSave = false }) {
  const reward = rewards.get(chapter);
  if (!reward || typeof fromSave !== 'boolean' || (fromSave && chapter !== 3)) throw invalid();
  return { ...reward, owner: reward.code + (fromSave ? ':tree:' : ':') + id };
}
const seedOf = ticket => Buffer.from(ticket.split('.')[2], 'base64url').readUInt32BE();
const invalid = () => Object.assign(new Error('Прохождение не подтверждено.'), { statusCode: 422 });
const busy = () => Object.assign(new Error('Повторите проверку чуть позже.'), { statusCode: 503 });

export async function beginWinter(pool, secret, id, options = {}) {
  const { code, owner } = target(id, options);
  const prior = await pool.query('SELECT 1 FROM reward_grants WHERE code = $1 AND user_id = $2::bigint', [code, id]);
  if (prior.rowCount) return { claimed: true };
  const ticket = issueRunTicket(secret, owner);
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
  const { code, boss, owner } = target(id, body);
  const run = readRunTicket(secret, body.ticket, owner);
  // Tickets issued before the higher jump shipped have unversioned controls.
  const { ticks, mode, hero, controls, restart, version = 3, chapter = 1, fromSave = false } = body;
  if (version !== 4 && !(version === 3 && chapter === 1)) throw invalid();
  if (chapter === 3 && hero === 8) throw invalid();
  if (!run || !Number.isInteger(ticks) || ticks < 1 || ticks > 108000 ||
      ticks > (Date.now() - run.startedAt + 1500) * 0.06 ||
      !['normal', 'hardcore'].includes(mode) || !Number.isInteger(hero) || hero < 1 || hero > 9 ||
      !Array.isArray(controls) || controls.length > ticks || !Number.isInteger(restart) ||
      restart < 0 || restart >= ticks) throw invalid();
  if (!await verifyReplay({ ticks, mode, hero, controls, restart, version, chapter, fromSave, seed: seedOf(body.ticket) })) throw invalid();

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
    const reward = await grantReward(db, id, code, 50, 'winter-game', 'Новогодний переполох · Победа над ' + boss);
    await db.query('COMMIT');
    return { granted: reward.granted, amount: reward.amount, balance: reward.balanceAfter ?? Number(wallet.rows[0].balance) };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
}

export async function replayWinter({ ticks, mode, hero, controls, restart, seed, version = 3, chapter = 1, fromSave = false }) {
  if (!rewards.has(chapter) || (version !== 4 && !(version === 3 && chapter === 1)) ||
      (chapter === 3 && hero === 8) || typeof fromSave !== 'boolean' ||
      (fromSave && (chapter !== 3 || restart !== 0))) return false;
  const { createChapter, step } = await import('./minigames/pivnik-winter/rooftops.mjs');
  const fresh = (phase = 0) => {
    const state = createChapter(mode, seed, phase, hero, chapter);
    state.version = version;
    return state;
  };
  let state = fresh(fromSave ? 0 : -1), index = 0, move = 0, crossed = false;
  for (let t = 0; t < ticks; t++) {
    if (t && restart === t) {
      if (!crossed || state.stats.roadTicks !== t) return false;
      state = fresh();
      move = 0;
    }
    if (state.status !== 'fight' || (chapter === 3 && state.phase >= 2)) return false;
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
  if (index !== controls.length || (!crossed && !fromSave) || state.phase !== 2) return false;
  // The tree is defeated on the transition tick, before the movie or Vitalik's first move.
  return chapter === 3
    ? state.status === 'fight' && state.coup && state.events.includes('phase')
    : state.status === 'win';
}

if (parentPort && workerData?.winter) {
  replayWinter(workerData.winter).then(value => parentPort.postMessage(value));
}
