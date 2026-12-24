import assert from 'node:assert/strict';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { getWinterStandings } from '../winter-standings.js';

test('winter lists count active participants, page consistently, and honor profile privacy', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE users (
      id BIGINT PRIMARY KEY, first_name TEXT, last_name TEXT,
      profile_public BOOLEAN DEFAULT TRUE, show_name BOOLEAN DEFAULT TRUE,
      show_stats BOOLEAN DEFAULT TRUE, deleted_at TIMESTAMPTZ, merged_into_user_id BIGINT
    );
    CREATE TABLE pivnik_visits (user_id BIGINT, visit_day DATE, PRIMARY KEY (user_id, visit_day));
    CREATE TABLE reward_grants (
      code TEXT, user_id BIGINT, source TEXT, created_at TIMESTAMPTZ, PRIMARY KEY (code, user_id)
    );
    INSERT INTO users (id, first_name) SELECT id, 'Гость ' || id FROM generate_series(1, 30) AS id;
    UPDATE users SET profile_public = FALSE WHERE id = 2;
    UPDATE users SET show_name = FALSE WHERE id = 3;
    UPDATE users SET show_stats = FALSE WHERE id = 4;
    UPDATE users SET deleted_at = NOW() WHERE id = 5;
    UPDATE users SET merged_into_user_id = 1 WHERE id = 6;
    INSERT INTO pivnik_visits SELECT id, DATE '2026-12-14' FROM users WHERE id < 30;
    INSERT INTO pivnik_visits SELECT id, DATE '2026-12-15' FROM users WHERE id <= 6;
    INSERT INTO reward_grants VALUES
      ('pivnik-winter-2026-chapter-1', 1, 'winter-game', '2026-12-15 01:00Z'),
      ('pivnik-winter-2026-chapter-1', 2, 'winter-game', '2026-12-14 01:00Z'),
      ('pivnik-winter-2026-chapter-1', 4, 'winter-game', '2026-12-16 01:00Z'),
      ('pivnik-winter-2026-chapter-1', 5, 'winter-game', '2026-12-16 01:00Z'),
      ('pivnik-winter-2026-chapter-1', 6, 'winter-game', '2026-12-16 01:00Z'),
      ('pivnik-winter-2026-chapter-1', 7, 'system', '2026-12-14 01:00Z'),
      ('other-bonus', 8, 'winter-game', '2026-12-14 01:00Z');
  `);

  const read = (visits, offset = 0, viewerId = '20') => getWinterStandings(db, {
    visits, offset, viewerId, displayName: (row) => row.first_name
  });
  const first = await read(true);
  assert.equal(first.total, 27);
  assert.equal(first.entries.length, 25);
  assert.equal(first.nextOffset, 25);
  assert.deepEqual(first.entries.slice(0, 4), [
    { rank: 1, name: 'Гость 1', visits: 2 },
    { rank: 2, name: 'Скрытый гость', visits: null },
    { rank: 3, name: 'Скрытый гость', visits: 2 },
    { rank: 4, name: 'Скрытый гость', visits: null }
  ]);
  assert.deepEqual(await read(true, 25), {
    total: 27, nextOffset: null,
    entries: [{ rank: 26, name: 'Гость 28', visits: 1 }, { rank: 27, name: 'Гость 29', visits: 1 }]
  });
  assert.deepEqual(await read(true, 50), { total: 27, nextOffset: null, entries: [] });
  assert.deepEqual((await read(true, 0, '2')).entries[1], { rank: 2, name: 'Вы', visits: 2 });

  assert.deepEqual(await read(false, 0, '4'), {
    total: 3, nextOffset: null,
    entries: [{ name: 'Скрытый гость' }, { name: 'Гость 1' }, { name: 'Вы' }]
  });
  await db.exec('DELETE FROM reward_grants');
  assert.deepEqual(await read(false), { total: 0, nextOffset: null, entries: [] });
});
