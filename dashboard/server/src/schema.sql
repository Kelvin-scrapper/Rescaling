-- Rescaling dashboard schema. Safe to run on every start (IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS operators (
  id   TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

-- Every individual deployment (camera handover). Kept forever, so a day's log
-- builds up across syncs even though the API only returns the newest 500 rows per call.
CREATE TABLE IF NOT EXISTS deployments (
  id             TEXT PRIMARY KEY,
  day            DATE NOT NULL,
  operator_id    TEXT NOT NULL,
  device_serial  TEXT,
  handed_over_at TIMESTAMPTZ,
  local_time     TEXT,
  business_name  TEXT,
  first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS deployments_day_idx ON deployments (day, operator_id);
CREATE INDEX IF NOT EXISTS deployments_device_idx ON deployments (day, device_serial);

-- Rescaling's own per-operator count for a day (complete, but counts repeats).
CREATE TABLE IF NOT EXISTS deployment_counts (
  day         DATE NOT NULL,
  operator_id TEXT NOT NULL,
  deployments INTEGER NOT NULL,
  synced_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (day, operator_id)
);

-- Per-day status from the API: total deployments, and whether the API cut the log at 500.
CREATE TABLE IF NOT EXISTS deployment_days (
  day       DATE PRIMARY KEY,
  total     INTEGER NOT NULL,
  truncated BOOLEAN NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Shift performance per operator per day (Rescaling processes these ~2 days late).
CREATE TABLE IF NOT EXISTS operator_shifts (
  day            DATE NOT NULL,
  operator_id    TEXT NOT NULL,
  cameras        INTEGER,
  shifts         INTEGER,
  recorded_hours NUMERIC,
  approved_hours NUMERIC,
  waiting_hours  NUMERIC,
  refused_hours  NUMERIC,
  reviewed_hours NUMERIC,
  yield          NUMERIC,
  synced_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (day, operator_id)
);

CREATE TABLE IF NOT EXISTS sync_runs (
  id          SERIAL PRIMARY KEY,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  ok          BOOLEAN,
  message     TEXT
);
