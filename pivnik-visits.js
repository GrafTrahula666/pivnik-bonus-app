import { VISIT_REWARDS } from './assets/pivnik-winter/visit-rewards.js';
import { resolvePersonalQrRecord } from './qr-resolver.js';
import { createAchievementTransactionPersistence } from './achievement-transaction-persistence.js';

const localDay = "(statement_timestamp() AT TIME ZONE 'Europe/Moscow')::date";

function rejection(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

export async function getVisitProgress(db, userId) {
  const { rows: [row] } = await db.query(
    `SELECT COUNT(*)::integer AS visits,
            COALESCE(BOOL_OR(visit_day = ${localDay}), false) AS marked_today,
            ARRAY(SELECT milestone FROM pivnik_visit_pickups WHERE user_id = $1) AS delivered
     FROM pivnik_visits WHERE user_id = $1`,
    [userId]
  );
  return { visits: row.visits, markedToday: row.marked_today, delivered: row.delivered };
}

async function grantMilestone(db, userId, reward) {
  if (reward.frame) {
    await db.query(
      `INSERT INTO user_frames (user_id, frame_id, acquired_source)
       VALUES ($1, $2, 'pivnik-visits') ON CONFLICT (user_id, frame_id) DO NOTHING`,
      [userId, reward.frame]
    );
  }
  if (!reward.bonus) return;
  const code = reward.achievement ? `achievement:${reward.achievement}` : `pivnik-visits:${reward.visits}`;
  const grant = await db.query(
    `INSERT INTO reward_grants (code, user_id, amount, source, achievement_code)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT (code, user_id) DO NOTHING RETURNING code`,
    [code, userId, reward.bonus, reward.achievement ? 'achievement' : 'pivnik-visits', reward.achievement ?? null]
  );
  if (!grant.rows.length) return;
  const { rows: [wallet] } = await db.query(
    'UPDATE wallets SET balance = balance + $2, updated_at = NOW() WHERE user_id = $1 RETURNING balance',
    [userId, reward.bonus]
  );
  if (!wallet) throw new Error('Visit reward wallet missing');
  const persist = createAchievementTransactionPersistence({
    query: db.query.bind(db), scopedWritesEnabled: false
  });
  await persist({ transaction: {
    request_key: `pivnik-visits:${userId}:${reward.visits}`,
    client_id: userId,
    mode: 'achievement',
    beer_gift_earned_ml: 0,
    status: 'completed',
    bonus_earned: reward.bonus,
    balance_after: wallet.balance,
    reason: `Путь Пивника · ${reward.title}`,
    reward_code: code
  } });
}

export async function updateVisitProgress(pool, { qrToken, staffId, action, milestone, ageVerified }) {
  if (!['status', 'mark', 'deliver'].includes(action)) throw rejection(400, 'Неизвестное действие.');
  const reward = VISIT_REWARDS.find((item) => item.pickup && item.visits === milestone);
  if (action === 'deliver' && (!reward || ageVerified !== true)) {
    throw rejection(400, 'Проверьте возраст гостя и выберите подарок.');
  }
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const resolved = await resolvePersonalQrRecord(db, qrToken);
    if (!resolved) throw rejection(404, 'Личный QR-код не найден.');
    // Share the account lock with wallet and loyalty operations. Resolve the QR
    // again after the lock so concurrent cancellation or rotation wins.
    const { rows: [user] } = await db.query(
      `SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL
       AND merged_into_user_id IS NULL FOR UPDATE`, [resolved.id]
    );
    const currentQr = await resolvePersonalQrRecord(db, qrToken);
    if (!user || String(currentQr?.id) !== String(user.id)) throw rejection(404, 'Личный QR-код не найден.');
    let changed = false;
    if (action === 'mark') {
      const inserted = await db.query(
        `INSERT INTO pivnik_visits (user_id, visit_day, staff_id) VALUES ($1, ${localDay}, $2)
         ON CONFLICT DO NOTHING RETURNING visit_day`, [user.id, staffId]
      );
      changed = inserted.rows.length > 0;
    }
    const progress = await getVisitProgress(db, user.id);
    if (action === 'mark' && changed) {
      const reached = VISIT_REWARDS.find((item) => item.visits === progress.visits);
      if (reached) await grantMilestone(db, user.id, reached);
    }
    if (action === 'deliver') {
      if (progress.visits < milestone) throw rejection(409, 'Подарок пока недоступен.');
      const delivered = await db.query(
        `INSERT INTO pivnik_visit_pickups (user_id, milestone, staff_id) VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING RETURNING milestone`, [user.id, milestone, staffId]
      );
      changed = delivered.rows.length > 0;
      if (changed) progress.delivered.push(milestone);
    }
    await db.query('COMMIT');
    return { ...progress, changed };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

export async function removeVisitProgress(db, userId) {
  // A standalone legacy server can still be started without gateway migrations.
  const { rows: [schema] } = await db.query("SELECT to_regclass('pivnik_visits') AS visits");
  if (!schema.visits) return;
  await db.query('DELETE FROM pivnik_visit_pickups WHERE user_id = $1', [userId]);
  await db.query('DELETE FROM pivnik_visits WHERE user_id = $1', [userId]);
  await db.query('UPDATE pivnik_visit_pickups SET staff_id = NULL WHERE staff_id = $1', [userId]);
  await db.query('UPDATE pivnik_visits SET staff_id = NULL WHERE staff_id = $1', [userId]);
  await db.query("DELETE FROM user_frames WHERE user_id = $1 AND acquired_source = 'pivnik-visits'", [userId]);
}
