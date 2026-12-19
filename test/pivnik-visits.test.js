import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { getUserEarnedAchievementState } from '../achievements.js';
import { getVisitProgress, recordVisitForPurchase, removeVisitProgress, updateVisitProgress } from '../pivnik-visits.js';

test('Pivnik visit rewards are atomic, one per Moscow day, and offered once per milestone', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE users (
      id BIGINT PRIMARY KEY, qr_token TEXT, qr_short_code TEXT,
      merged_into_user_id BIGINT, deleted_at TIMESTAMPTZ
    );
    CREATE TABLE qr_aliases (user_id BIGINT, source_user_id BIGINT, qr_token TEXT, qr_short_code TEXT);
    CREATE TABLE wallets (user_id BIGINT PRIMARY KEY, balance BIGINT, updated_at TIMESTAMPTZ);
    CREATE TABLE user_frames (user_id BIGINT, frame_id TEXT, acquired_source TEXT, PRIMARY KEY (user_id, frame_id));
    CREATE TABLE reward_grants (
      code TEXT, user_id BIGINT, amount BIGINT, source TEXT,
      achievement_code TEXT, achievement_period TEXT, announced_at TIMESTAMPTZ,
      reward_beer_ml BIGINT DEFAULT 0, created_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (code, user_id)
    );
    CREATE TABLE transactions (
      request_key TEXT PRIMARY KEY, client_id BIGINT, mode TEXT, status TEXT,
      bonus_earned BIGINT, beer_gift_earned_ml BIGINT, balance_after BIGINT,
      reason TEXT, reward_code TEXT, completed_at TIMESTAMPTZ
    );
    INSERT INTO users VALUES (1, 'VisitTestQR_123456789', 'PVK-ABCD-EFGH', NULL, NULL),
                             (2, NULL, NULL, NULL, NULL);
  `);
  const migration = await readFile(new URL('../migrations/027_pivnik_visits.sql', import.meta.url), 'utf8');
  await db.exec(migration);
  await db.exec(migration);

  const pool = { connect: async () => ({ query: db.query.bind(db), release() {} }) };
  const submit = (action, opts = {}) => updateVisitProgress(pool, {
    qrToken: 'VisitTestQR_123456789', staffId: 2, action, ...opts
  });
  async function purchase(purchasedAt) {
    await db.exec('BEGIN');
    try {
      await recordVisitForPurchase(db, { userId: 1, staffId: 2, purchasedAt });
      await db.exec('COMMIT');
    } catch (error) {
      await db.exec('ROLLBACK');
      throw error;
    }
  }

  assert.deepEqual(await getVisitProgress(db, 1), { visits: 0, markedToday: false, delivered: [] });
  await assert.rejects(submit('deliver', { milestone: 10, ageVerified: true, receiptConfirmed: true }), { statusCode: 409 });
  await assert.rejects(submit('status', { qrToken: 'NoGuest_1234567890' }), { statusCode: 404 });
  await assert.rejects(submit('mark'), { statusCode: 400 });
  await purchase('2026-12-13T20:59:59Z');
  assert.equal((await getVisitProgress(db, 1)).visits, 0);

  const firstDay = Date.parse('2026-12-13T21:00:00Z');
  for (let day = 1; day <= 25; day++) {
    // Different dates can be separated by a gap. Times are supplied by the
    // trusted purchase writer and include the Moscow midnight boundary.
    const date = firstDay + (day - 1) * 2 * 86_400_000;
    if (day === 5) {
      await assert.rejects(purchase(new Date(date)), /wallet missing/);
      assert.equal((await getVisitProgress(db, 1)).visits, 4);
      assert.equal((await db.query('SELECT code FROM reward_grants')).rows.length, 0);
      await db.exec('INSERT INTO wallets (user_id, balance) VALUES (1, 0)');
    }
    await purchase(new Date(date));
    await purchase(new Date(date + 86_399_999));
    assert.equal((await getVisitProgress(db, 1)).visits, day);
  }
  assert.equal(Number((await db.query('SELECT balance FROM wallets')).rows[0].balance), 200);
  assert.deepEqual((await db.query('SELECT frame_id FROM user_frames ORDER BY frame_id')).rows.map((row) => row.frame_id),
    ['visit-aurora', 'visit-frost']);
  assert.equal((await db.query('SELECT reward_code FROM transactions')).rows.length, 2);
  assert.ok((await getUserEarnedAchievementState(db, 1)).earned.some(({ code }) => code === 'pivnik-visit-companion'));

  for (const milestone of [10, 20, 25]) {
    await assert.rejects(submit('deliver', { milestone }), { statusCode: 400 });
    await assert.rejects(submit('deliver', { milestone, ageVerified: true }), { statusCode: 400 });
    const checked = { milestone, ageVerified: true, receiptConfirmed: true };
    assert.equal((await submit('deliver', checked)).changed, true);
    assert.equal((await submit('deliver', checked)).changed, false);
  }
  assert.deepEqual((await getVisitProgress(db, 1)).delivered.sort((a, b) => a - b), [10, 20, 25]);
  await removeVisitProgress(db, 1);
  assert.equal((await getVisitProgress(db, 1)).visits, 0);
  assert.equal((await db.query('SELECT * FROM user_frames')).rows.length, 0);
});
