CREATE TABLE IF NOT EXISTS pivnik_visits (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  visit_day DATE NOT NULL,
  staff_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  marked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, visit_day)
);

CREATE TABLE IF NOT EXISTS pivnik_visit_pickups (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  milestone INTEGER NOT NULL CHECK (milestone IN (10, 20, 25)),
  staff_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  delivered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, milestone)
);
