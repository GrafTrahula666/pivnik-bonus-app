import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { getUserEarnedAchievementState } from '../achievements.js';
import { getVisitProgress, removeVisitProgress, updateVisitProgress } from '../pivnik-visits.js';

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
  const mark = () => submit('mark');
  // Simulate older distinct days and a gap in visit history without modifying
  // the production clock or exposing a client-supplied date.
  const moveTodayToPast = (distance) => db.query(
    'UPDATE pivnik_visits SET visit_day = visit_day - $1::integer WHERE user_id = 1 AND visit_day = (NOW() AT TIME ZONE \'Europe/Moscow\')::date',
    [distance]
  );

  assert.deepEqual(await getVisitProgress(db, 1), { visits: 0, markedToday: false, delivered: [] });
  await assert.rejects(submit('deliver', { milestone: 10, ageVerified: true }), { statusCode: 409 });
  await assert.rejects(submit('mark', { qrToken: 'NoGuest_1234567890' }), { statusCode: 404 });

  for (let day = 1; day <= 25; day++) {
    if (day > 1) await moveTodayToPast(day * 2);
    if (day === 5) {
      await assert.rejects(mark(), /wallet missing/);
      assert.equal((await getVisitProgress(db, 1)).visits, 4);
      assert.equal((await db.query('SELECT code FROM reward_grants')).rows.length, 0);
      await db.exec('INSERT INTO wallets (user_id, balance) VALUES (1, 0)');
    }
    assert.equal((await mark()).visits, day);
    assert.deepEqual(await mark(), { visits: day, markedToday: true, delivered: [], changed: false });
  }
  assert.equal(Number((await db.query('SELECT balance FROM wallets')).rows[0].balance), 200);
  assert.deepEqual((await db.query('SELECT frame_id FROM user_frames ORDER BY frame_id')).rows.map((row) => row.frame_id),
    ['visit-aurora', 'visit-frost']);
  assert.equal((await db.query('SELECT reward_code FROM transactions')).rows.length, 2);
  assert.ok((await getUserEarnedAchievementState(db, 1)).earned.some(({ code }) => code === 'pivnik-visit-companion'));

  for (const milestone of [10, 20, 25]) {
    await assert.rejects(submit('deliver', { milestone }), { statusCode: 400 });
    assert.equal((await submit('deliver', { milestone, ageVerified: true })).changed, true);
    assert.equal((await submit('deliver', { milestone, ageVerified: true })).changed, false);
  }
  assert.deepEqual((await getVisitProgress(db, 1)).delivered.sort((a, b) => a - b), [10, 20, 25]);
  await removeVisitProgress(db, 1);
  assert.equal((await getVisitProgress(db, 1)).visits, 0);
  assert.equal((await db.query('SELECT * FROM user_frames')).rows.length, 0);
});
