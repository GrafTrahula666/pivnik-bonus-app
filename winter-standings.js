import { WINTER_CHAPTER_ONE_REWARD } from './winter-reward.js';

const PAGE_SIZE = 25;

export async function getWinterStandings(db, { visits, offset, viewerId, displayName }) {
  const activity = visits
    ? 'SELECT user_id, COUNT(*)::integer AS visits FROM pivnik_visits GROUP BY user_id'
    : "SELECT user_id, created_at FROM reward_grants WHERE code = $3 AND source = 'winter-game'";
  const order = visits ? 'activity.visits DESC' : 'activity.created_at';
  const params = [PAGE_SIZE, offset];
  if (!visits) params.push(WINTER_CHAPTER_ONE_REWARD);

  const { rows: [board] } = await db.query(
    `WITH activity AS (${activity}), ranked AS (
       SELECT u.id::text AS user_id, u.first_name, u.last_name,
              u.profile_public, u.show_name, u.show_stats,
              ${visits ? 'activity.visits,' : ''}
              ROW_NUMBER() OVER (ORDER BY ${order}, u.id) AS position
       FROM activity JOIN users u ON u.id = activity.user_id
       WHERE u.deleted_at IS NULL AND u.merged_into_user_id IS NULL
     ), page AS (
       SELECT * FROM ranked ORDER BY position LIMIT $1 OFFSET $2
     )
     SELECT (SELECT COUNT(*)::integer FROM ranked) AS total,
            COALESCE((SELECT JSON_AGG(page ORDER BY position) FROM page), '[]'::json) AS entries`,
    params
  );

  const entries = board.entries.map((row) => {
    const isMe = row.user_id === viewerId;
    const showStats = isMe || (row.profile_public !== false && row.show_stats !== false);
    const showName = showStats && row.show_name !== false;
    const entry = { name: showName ? displayName(row) : 'Скрытый гость' };
    if (isMe) entry.name = 'Вы';
    if (visits) {
      entry.rank = Number(row.position);
      entry.visits = showStats ? row.visits : null;
    }
    return entry;
  });
  const next = offset + entries.length;
  return { entries, total: board.total, nextOffset: entries.length && next < board.total ? next : null };
}
