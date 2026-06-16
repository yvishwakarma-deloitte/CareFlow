/**
 * The CareFlow Ledger schema.
 *
 * This is the single, persistent, consistent store that mirrors and links
 * records originating in Athena, Availity, PCOIL, MuleSoft and Salesforce.
 *
 * Design goals (directly answering the "persistent, reliably linked records"
 * pain point):
 *   - Records are NEVER destructively wiped. Updates create a new version row
 *     in `entity_versions`, preserving full history (data versioning).
 *   - Every state change is recorded in `audit_log` (audit trail) with a
 *     correlation id so a single referral can be traced across all systems.
 *   - `entity_links` reliably ties together the same logical entity as it
 *     exists in different systems (e.g. patient in Athena <-> in CareFlow).
 *   - `outbox` is a transactional write-behind queue: when a downstream is
 *     down, the intended write is durably persisted here and replayed on
 *     recovery, so nothing is lost when Availity/Athena flush or fail.
 */
export const SCHEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS patients (
  id            TEXT PRIMARY KEY,
  source_system TEXT NOT NULL,
  mrn           TEXT,
  name          TEXT NOT NULL,
  data          TEXT NOT NULL,          -- JSON clinical profile
  version       INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS providers (
  id            TEXT PRIMARY KEY,
  source_system TEXT NOT NULL,
  npi           TEXT,
  name          TEXT NOT NULL,
  specialty     TEXT,
  data          TEXT NOT NULL,          -- JSON
  version       INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS facilities (
  id            TEXT PRIMARY KEY,
  source_system TEXT NOT NULL,
  name          TEXT NOT NULL,
  data          TEXT NOT NULL,          -- JSON
  version       INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id            TEXT PRIMARY KEY,
  patient_id    TEXT NOT NULL,
  source_system TEXT NOT NULL,
  description   TEXT,
  data          TEXT NOT NULL,          -- JSON
  version       INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS referrals (
  id            TEXT PRIMARY KEY,
  patient_id    TEXT NOT NULL,
  provider_id   TEXT,
  facility_id   TEXT,
  status        TEXT NOT NULL,
  payload       TEXT NOT NULL,          -- JSON full referral draft
  auth_id       TEXT,                   -- Availity authorization id
  athena_status TEXT,                   -- write-back status in Athena
  version       INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

-- Full version history for every entity (data versioning).
CREATE TABLE IF NOT EXISTS entity_versions (
  id            TEXT PRIMARY KEY,
  entity_type   TEXT NOT NULL,
  entity_id     TEXT NOT NULL,
  version       INTEGER NOT NULL,
  snapshot      TEXT NOT NULL,          -- JSON snapshot at this version
  change_reason TEXT,
  actor         TEXT,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_versions_entity
  ON entity_versions (entity_type, entity_id, version);

-- Reliable cross-system linkage of the same logical entity.
CREATE TABLE IF NOT EXISTS entity_links (
  id              TEXT PRIMARY KEY,
  entity_type     TEXT NOT NULL,
  careflow_id     TEXT NOT NULL,        -- canonical id in the ledger
  system          TEXT NOT NULL,        -- which downstream system
  external_id     TEXT NOT NULL,        -- id in that system
  created_at      TEXT NOT NULL,
  UNIQUE (entity_type, system, external_id)
);
CREATE INDEX IF NOT EXISTS idx_links_careflow
  ON entity_links (entity_type, careflow_id);

CREATE TABLE IF NOT EXISTS audit_log (
  id             TEXT PRIMARY KEY,
  ts             TEXT NOT NULL,
  actor          TEXT NOT NULL,
  action         TEXT NOT NULL,
  entity_type    TEXT,
  entity_id      TEXT,
  system         TEXT,
  status         TEXT NOT NULL,
  correlation_id TEXT,
  detail         TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log (ts DESC);
CREATE INDEX IF NOT EXISTS idx_audit_corr ON audit_log (correlation_id);

-- Transactional outbox / write-behind queue.
CREATE TABLE IF NOT EXISTS outbox (
  id              TEXT PRIMARY KEY,
  created_at      TEXT NOT NULL,
  target_system   TEXT NOT NULL,
  operation       TEXT NOT NULL,
  payload         TEXT NOT NULL,
  status          TEXT NOT NULL,        -- pending | processing | done | failed
  attempts        INTEGER NOT NULL DEFAULT 0,
  max_attempts    INTEGER NOT NULL DEFAULT 50,
  last_error      TEXT,
  next_attempt_at TEXT NOT NULL,
  correlation_id  TEXT,
  referral_id     TEXT
);
CREATE INDEX IF NOT EXISTS idx_outbox_status ON outbox (status, next_attempt_at);

CREATE TABLE IF NOT EXISTS alerts (
  id             TEXT PRIMARY KEY,
  ts             TEXT NOT NULL,
  severity       TEXT NOT NULL,
  system         TEXT NOT NULL,
  type           TEXT NOT NULL,
  message        TEXT NOT NULL,
  resolved       INTEGER NOT NULL DEFAULT 0,
  resolved_at    TEXT,
  correlation_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_alerts_ts ON alerts (ts DESC);

CREATE TABLE IF NOT EXISTS health_checks (
  id         TEXT PRIMARY KEY,
  ts         TEXT NOT NULL,
  system     TEXT NOT NULL,
  status     TEXT NOT NULL,
  latency_ms INTEGER,
  detail     TEXT
);
CREATE INDEX IF NOT EXISTS idx_health_system_ts ON health_checks (system, ts DESC);

CREATE TABLE IF NOT EXISTS saga_steps (
  id          TEXT PRIMARY KEY,
  referral_id TEXT NOT NULL,
  name        TEXT NOT NULL,
  system      TEXT NOT NULL,
  status      TEXT NOT NULL,
  started_at  TEXT,
  finished_at TEXT,
  attempts    INTEGER NOT NULL DEFAULT 0,
  detail      TEXT,
  seq         INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_saga_referral ON saga_steps (referral_id, seq);
`;
