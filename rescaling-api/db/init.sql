-- Schema for rescaling-api. Safe to re-run: it is applied on every container
-- start (IF NOT EXISTS throughout).

-- ---------- People who use the dashboard ----------
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  -- Admin: everything, incl. "Sync now". Viewer: read-only dashboards.
  role TEXT NOT NULL CHECK (role IN ('Admin', 'Viewer')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deactivated_at TIMESTAMPTZ
);

-- When each person last signed in (added after the first release).
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

-- Activity log shown to Admins: sign-ins (and failures), sign-outs, account
-- changes and manual syncs. user_email is kept as text so entries survive
-- account changes and record failed attempts for unknown emails.
CREATE TABLE IF NOT EXISTS audit_log (
  id SERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_email TEXT,
  action TEXT NOT NULL,
  detail TEXT,
  ip TEXT
);
CREATE INDEX IF NOT EXISTS audit_log_at_idx ON audit_log (at DESC);
CREATE INDEX IF NOT EXISTS audit_log_user_idx ON audit_log (user_id, at DESC);

-- Revoked JWTs (by jti) are recorded here so logout can work with stateless tokens.
CREATE TABLE IF NOT EXISTS token_blacklist (
  jti TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);

-- ---------- Data synced from Rescaling ----------
-- Field operators (camera deployers), keyed by Rescaling's id.
CREATE TABLE IF NOT EXISTS operators (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

-- Every individual deployment (camera handover). Kept forever, so a day's log
-- builds up across syncs even though Rescaling only returns the newest 500
-- rows per request.
CREATE TABLE IF NOT EXISTS deployments (
  id TEXT PRIMARY KEY,
  day DATE NOT NULL,
  operator_id TEXT NOT NULL,
  device_serial TEXT,
  handed_over_at TIMESTAMPTZ,
  local_time TEXT,
  business_name TEXT,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS deployments_day_operator_idx ON deployments (day, operator_id);
CREATE INDEX IF NOT EXISTS deployments_day_device_idx ON deployments (day, device_serial);

-- Rescaling's own per-operator count for a day. Complete even when the log is
-- cut at 500, but it counts a device deployed twice as two.
CREATE TABLE IF NOT EXISTS deployment_counts (
  day DATE NOT NULL,
  operator_id TEXT NOT NULL,
  deployments INTEGER NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (day, operator_id)
);

-- Per-day totals from Rescaling, and whether it cut that day's log at 500.
CREATE TABLE IF NOT EXISTS deployment_days (
  day DATE PRIMARY KEY,
  total INTEGER NOT NULL,
  truncated BOOLEAN NOT NULL,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Shift performance per operator per day (Rescaling processes shifts ~2 days late).
CREATE TABLE IF NOT EXISTS operator_shifts (
  day DATE NOT NULL,
  operator_id TEXT NOT NULL,
  cameras INTEGER,
  shifts INTEGER,
  recorded_hours NUMERIC,
  approved_hours NUMERIC,
  waiting_hours NUMERIC,
  refused_hours NUMERIC,
  reviewed_hours NUMERIC,
  yield NUMERIC,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (day, operator_id)
);

-- Footage per camera per shift (Rescaling's shift catalogue). Used to tell
-- whether a deployment produced footage and when a camera last came back.
-- Kept forever, so history builds up beyond the re-synced window.
CREATE TABLE IF NOT EXISTS device_shifts (
  id TEXT PRIMARY KEY,
  day DATE NOT NULL,
  device_serial TEXT NOT NULL,
  operator_name TEXT,
  card_upload_id TEXT,
  recorded_hours NUMERIC,
  approved_hours NUMERIC,
  refused_hours NUMERIC,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS device_shifts_day_device_idx ON device_shifts (day, device_serial);
CREATE INDEX IF NOT EXISTS device_shifts_device_idx ON device_shifts (device_serial, day);

-- Rescaling's per-person camera return figures (all time), refreshed every sync.
CREATE TABLE IF NOT EXISTS operator_return_stats (
  operator_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  roles TEXT,
  reports_to TEXT,
  handovers INTEGER,
  out_now INTEGER,            -- cameras awaiting upload right now
  out_median_days NUMERIC,    -- median days those have been waiting
  back INTEGER,
  back_median_days NUMERIC,   -- median days from handover to upload
  not_back INTEGER,           -- deployments with no later upload
  unknown_device INTEGER,
  last_heard_at TIMESTAMPTZ,  -- last contact from their phone
  out_of_touch BOOLEAN,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per sync run, for the "last synced" indicator and troubleshooting.
CREATE TABLE IF NOT EXISTS sync_runs (
  id SERIAL PRIMARY KEY,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  ok BOOLEAN,
  message TEXT
);

-- deployed_at fix: handovers saved before the dashboard read Rescaling's
-- deployed_at have no timestamp. Rebuild it (to the minute) from the day and
-- local Nairobi time; the next sync fills exact times for rows Rescaling still lists.
UPDATE deployments
SET handed_over_at = ((day::text || ' ' || local_time)::timestamp AT TIME ZONE 'Africa/Nairobi')
WHERE handed_over_at IS NULL AND local_time ~ '^[0-9]{1,2}:[0-9]{2}$';
