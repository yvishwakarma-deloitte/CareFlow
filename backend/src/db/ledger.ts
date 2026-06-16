import { randomUUID } from "node:crypto";
import { bus } from "../events/bus.ts";
import type {
  Alert,
  AlertSeverity,
  AuditEntry,
  EntityType,
  OutboxItem,
  OutboxStatus,
  SagaStep,
  SystemId,
} from "../types.ts";
import { db, nowIso } from "./database.ts";

function parse<T>(value: unknown): T {
  if (typeof value !== "string") return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return value as unknown as T;
  }
}

// ---------------------------------------------------------------------------
// Generic entity store with automatic versioning
// ---------------------------------------------------------------------------

const ENTITY_TABLES: Record<EntityType, string> = {
  patient: "patients",
  provider: "providers",
  facility: "facilities",
  order: "orders",
  referral: "referrals",
};

/**
 * Persist a snapshot of an entity into the version-history table. Called on
 * every create/update so we keep an immutable trail and can never lose data.
 */
export function recordVersion(
  entityType: EntityType,
  entityId: string,
  version: number,
  snapshot: unknown,
  changeReason: string,
  actor: string,
): void {
  db.prepare(
    `INSERT INTO entity_versions
      (id, entity_type, entity_id, version, snapshot, change_reason, actor, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    randomUUID(),
    entityType,
    entityId,
    version,
    JSON.stringify(snapshot),
    changeReason,
    actor,
    nowIso(),
  );
}

export function getVersions(entityType: EntityType, entityId: string) {
  const rows = db
    .prepare(
      `SELECT * FROM entity_versions
       WHERE entity_type = ? AND entity_id = ?
       ORDER BY version DESC`,
    )
    .all(entityType, entityId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: r.id as string,
    version: r.version as number,
    changeReason: r.change_reason as string,
    actor: r.actor as string,
    createdAt: r.created_at as string,
    snapshot: parse(r.snapshot),
  }));
}

// ---------------------------------------------------------------------------
// Cross-system entity links
// ---------------------------------------------------------------------------

export function linkEntity(
  entityType: EntityType,
  careflowId: string,
  system: SystemId,
  externalId: string,
): void {
  db.prepare(
    `INSERT OR IGNORE INTO entity_links
      (id, entity_type, careflow_id, system, external_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(randomUUID(), entityType, careflowId, system, externalId, nowIso());
}

export function getLinks(entityType: EntityType, careflowId: string) {
  return db
    .prepare(
      `SELECT system, external_id FROM entity_links
       WHERE entity_type = ? AND careflow_id = ?`,
    )
    .all(entityType, careflowId)
    .map((r) => ({
      system: (r as Record<string, unknown>).system as SystemId,
      externalId: (r as Record<string, unknown>).external_id as string,
    }));
}

// ---------------------------------------------------------------------------
// Patients
// ---------------------------------------------------------------------------

export interface PatientRecord {
  id: string;
  sourceSystem: string;
  mrn: string | null;
  name: string;
  data: Record<string, unknown>;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export function upsertPatient(
  p: {
    id: string;
    sourceSystem: string;
    mrn?: string | null;
    name: string;
    data: Record<string, unknown>;
  },
  actor = "system",
  reason = "sync",
): PatientRecord {
  const existing = db
    .prepare("SELECT * FROM patients WHERE id = ?")
    .get(p.id) as Record<string, unknown> | undefined;
  const ts = nowIso();
  const version = existing ? (existing.version as number) + 1 : 1;
  if (existing) {
    db.prepare(
      `UPDATE patients SET source_system=?, mrn=?, name=?, data=?, version=?, updated_at=? WHERE id=?`,
    ).run(
      p.sourceSystem,
      p.mrn ?? null,
      p.name,
      JSON.stringify(p.data),
      version,
      ts,
      p.id,
    );
  } else {
    db.prepare(
      `INSERT INTO patients (id, source_system, mrn, name, data, version, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      p.id,
      p.sourceSystem,
      p.mrn ?? null,
      p.name,
      JSON.stringify(p.data),
      version,
      ts,
      ts,
    );
  }
  recordVersion("patient", p.id, version, p, reason, actor);
  return getPatient(p.id)!;
}

export function getPatient(id: string): PatientRecord | null {
  const r = db.prepare("SELECT * FROM patients WHERE id = ?").get(id) as
    | Record<string, unknown>
    | undefined;
  if (!r) return null;
  return {
    id: r.id as string,
    sourceSystem: r.source_system as string,
    mrn: (r.mrn as string) ?? null,
    name: r.name as string,
    data: parse(r.data),
    version: r.version as number,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

export function listPatients(): PatientRecord[] {
  return (
    db.prepare("SELECT * FROM patients ORDER BY name").all() as Array<
      Record<string, unknown>
    >
  ).map((r) => ({
    id: r.id as string,
    sourceSystem: r.source_system as string,
    mrn: (r.mrn as string) ?? null,
    name: r.name as string,
    data: parse(r.data),
    version: r.version as number,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  }));
}

// ---------------------------------------------------------------------------
// Providers + facilities
// ---------------------------------------------------------------------------

export function upsertProvider(p: {
  id: string;
  sourceSystem: string;
  npi?: string;
  name: string;
  specialty?: string;
  data: Record<string, unknown>;
}) {
  const existing = db.prepare("SELECT version FROM providers WHERE id=?").get(
    p.id,
  ) as Record<string, unknown> | undefined;
  const ts = nowIso();
  const version = existing ? (existing.version as number) + 1 : 1;
  db.prepare(
    `INSERT INTO providers (id, source_system, npi, name, specialty, data, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       source_system=excluded.source_system, npi=excluded.npi, name=excluded.name,
       specialty=excluded.specialty, data=excluded.data, version=excluded.version,
       updated_at=excluded.updated_at`,
  ).run(
    p.id,
    p.sourceSystem,
    p.npi ?? null,
    p.name,
    p.specialty ?? null,
    JSON.stringify(p.data),
    version,
    ts,
    ts,
  );
  recordVersion("provider", p.id, version, p, "sync", "system");
}

export function listProviders() {
  return (
    db.prepare("SELECT * FROM providers ORDER BY name").all() as Array<
      Record<string, unknown>
    >
  ).map((r) => ({
    id: r.id as string,
    sourceSystem: r.source_system as string,
    npi: (r.npi as string) ?? null,
    name: r.name as string,
    specialty: (r.specialty as string) ?? null,
    data: parse<Record<string, unknown>>(r.data),
  }));
}

export function getProvider(id: string) {
  return listProviders().find((p) => p.id === id) ?? null;
}

export function upsertFacility(f: {
  id: string;
  sourceSystem: string;
  name: string;
  data: Record<string, unknown>;
}) {
  const existing = db.prepare("SELECT version FROM facilities WHERE id=?").get(
    f.id,
  ) as Record<string, unknown> | undefined;
  const ts = nowIso();
  const version = existing ? (existing.version as number) + 1 : 1;
  db.prepare(
    `INSERT INTO facilities (id, source_system, name, data, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       source_system=excluded.source_system, name=excluded.name, data=excluded.data,
       version=excluded.version, updated_at=excluded.updated_at`,
  ).run(f.id, f.sourceSystem, f.name, JSON.stringify(f.data), version, ts, ts);
  recordVersion("facility", f.id, version, f, "sync", "system");
}

export function listFacilities() {
  return (
    db.prepare("SELECT * FROM facilities ORDER BY name").all() as Array<
      Record<string, unknown>
    >
  ).map((r) => ({
    id: r.id as string,
    sourceSystem: r.source_system as string,
    name: r.name as string,
    data: parse<Record<string, unknown>>(r.data),
  }));
}

export function getFacility(id: string) {
  return listFacilities().find((f) => f.id === id) ?? null;
}

// ---------------------------------------------------------------------------
// Audit trail
// ---------------------------------------------------------------------------

export function audit(
  entry: Omit<AuditEntry, "id" | "ts"> & { ts?: string },
): AuditEntry {
  const full: AuditEntry = {
    id: randomUUID(),
    ts: entry.ts ?? nowIso(),
    actor: entry.actor,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    system: entry.system,
    status: entry.status,
    correlationId: entry.correlationId,
    detail: entry.detail,
  };
  db.prepare(
    `INSERT INTO audit_log
      (id, ts, actor, action, entity_type, entity_id, system, status, correlation_id, detail)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    full.id,
    full.ts,
    full.actor,
    full.action,
    full.entityType,
    full.entityId,
    full.system,
    full.status,
    full.correlationId,
    JSON.stringify(full.detail ?? null),
  );
  bus.emitEvent({ type: "audit", payload: full });
  return full;
}

export function listAudit(limit = 200, correlationId?: string): AuditEntry[] {
  const rows = correlationId
    ? (db
        .prepare(
          "SELECT * FROM audit_log WHERE correlation_id = ? ORDER BY ts DESC LIMIT ?",
        )
        .all(correlationId, limit) as Array<Record<string, unknown>>)
    : (db
        .prepare("SELECT * FROM audit_log ORDER BY ts DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>);
  return rows.map((r) => ({
    id: r.id as string,
    ts: r.ts as string,
    actor: r.actor as string,
    action: r.action as string,
    entityType: r.entity_type as AuditEntry["entityType"],
    entityId: (r.entity_id as string) ?? null,
    system: r.system as AuditEntry["system"],
    status: r.status as AuditEntry["status"],
    correlationId: (r.correlation_id as string) ?? null,
    detail: parse(r.detail),
  }));
}

// ---------------------------------------------------------------------------
// Alerts
// ---------------------------------------------------------------------------

export function createAlert(a: {
  severity: AlertSeverity;
  system: SystemId | "steadypulse";
  type: string;
  message: string;
  correlationId?: string | null;
}): Alert {
  const alert: Alert = {
    id: randomUUID(),
    ts: nowIso(),
    severity: a.severity,
    system: a.system,
    type: a.type,
    message: a.message,
    resolved: 0,
    resolvedAt: null,
    correlationId: a.correlationId ?? null,
  };
  db.prepare(
    `INSERT INTO alerts (id, ts, severity, system, type, message, resolved, resolved_at, correlation_id)
     VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?)`,
  ).run(
    alert.id,
    alert.ts,
    alert.severity,
    alert.system,
    alert.type,
    alert.message,
    alert.correlationId,
  );
  bus.emitEvent({ type: "alert", payload: alert });
  return alert;
}

export function resolveAlertsForSystem(
  system: SystemId,
  resolutionMessage: string,
): void {
  const open = db
    .prepare("SELECT id FROM alerts WHERE system = ? AND resolved = 0")
    .all(system) as Array<Record<string, unknown>>;
  if (open.length === 0) return;
  const ts = nowIso();
  db.prepare(
    "UPDATE alerts SET resolved = 1, resolved_at = ? WHERE system = ? AND resolved = 0",
  ).run(ts, system);
  createAlert({
    severity: "info",
    system,
    type: "recovered",
    message: resolutionMessage,
  });
}

export function listAlerts(limit = 100, onlyOpen = false): Alert[] {
  const rows = onlyOpen
    ? (db
        .prepare(
          "SELECT * FROM alerts WHERE resolved = 0 ORDER BY ts DESC LIMIT ?",
        )
        .all(limit) as Array<Record<string, unknown>>)
    : (db
        .prepare("SELECT * FROM alerts ORDER BY ts DESC LIMIT ?")
        .all(limit) as Array<Record<string, unknown>>);
  return rows.map((r) => ({
    id: r.id as string,
    ts: r.ts as string,
    severity: r.severity as AlertSeverity,
    system: r.system as Alert["system"],
    type: r.type as string,
    message: r.message as string,
    resolved: r.resolved as 0 | 1,
    resolvedAt: (r.resolved_at as string) ?? null,
    correlationId: (r.correlation_id as string) ?? null,
  }));
}

// ---------------------------------------------------------------------------
// Health checks (history)
// ---------------------------------------------------------------------------

export function recordHealthCheck(
  system: SystemId,
  status: string,
  latencyMs: number | null,
  detail: string | null,
): void {
  db.prepare(
    `INSERT INTO health_checks (id, ts, system, status, latency_ms, detail)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(randomUUID(), nowIso(), system, status, latencyMs, detail);
}

export function recentHealthHistory(system: SystemId, limit = 30) {
  return (
    db
      .prepare(
        "SELECT ts, status, latency_ms FROM health_checks WHERE system = ? ORDER BY ts DESC LIMIT ?",
      )
      .all(system, limit) as Array<Record<string, unknown>>
  )
    .map((r) => ({
      ts: r.ts as string,
      status: r.status as string,
      latencyMs: (r.latency_ms as number) ?? null,
    }))
    .reverse();
}

// ---------------------------------------------------------------------------
// Outbox (write-behind queue)
// ---------------------------------------------------------------------------

export function enqueueOutbox(item: {
  targetSystem: SystemId;
  operation: string;
  payload: unknown;
  correlationId?: string | null;
  referralId?: string | null;
  maxAttempts?: number;
}): OutboxItem {
  const row: OutboxItem = {
    id: randomUUID(),
    createdAt: nowIso(),
    targetSystem: item.targetSystem,
    operation: item.operation,
    payload: item.payload,
    status: "pending",
    attempts: 0,
    maxAttempts: item.maxAttempts ?? 50,
    lastError: null,
    nextAttemptAt: nowIso(),
    correlationId: item.correlationId ?? null,
    referralId: item.referralId ?? null,
  };
  db.prepare(
    `INSERT INTO outbox
      (id, created_at, target_system, operation, payload, status, attempts, max_attempts, last_error, next_attempt_at, correlation_id, referral_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    row.id,
    row.createdAt,
    row.targetSystem,
    row.operation,
    JSON.stringify(row.payload),
    row.status,
    row.attempts,
    row.maxAttempts,
    row.lastError,
    row.nextAttemptAt,
    row.correlationId,
    row.referralId,
  );
  bus.emitEvent({ type: "outbox", payload: { action: "enqueued", item: row } });
  return row;
}

function rowToOutbox(r: Record<string, unknown>): OutboxItem {
  return {
    id: r.id as string,
    createdAt: r.created_at as string,
    targetSystem: r.target_system as SystemId,
    operation: r.operation as string,
    payload: parse(r.payload),
    status: r.status as OutboxStatus,
    attempts: r.attempts as number,
    maxAttempts: r.max_attempts as number,
    lastError: (r.last_error as string) ?? null,
    nextAttemptAt: r.next_attempt_at as string,
    correlationId: (r.correlation_id as string) ?? null,
    referralId: (r.referral_id as string) ?? null,
  };
}

export function dueOutboxItems(now = Date.now()): OutboxItem[] {
  return (
    db
      .prepare(
        `SELECT * FROM outbox
         WHERE status IN ('pending') AND next_attempt_at <= ?
         ORDER BY created_at ASC`,
      )
      .all(new Date(now).toISOString()) as Array<Record<string, unknown>>
  ).map(rowToOutbox);
}

export function listOutbox(limit = 100): OutboxItem[] {
  return (
    db
      .prepare("SELECT * FROM outbox ORDER BY created_at DESC LIMIT ?")
      .all(limit) as Array<Record<string, unknown>>
  ).map(rowToOutbox);
}

export function updateOutbox(
  id: string,
  patch: Partial<
    Pick<
      OutboxItem,
      "status" | "attempts" | "lastError" | "nextAttemptAt"
    >
  >,
): void {
  const current = db.prepare("SELECT * FROM outbox WHERE id = ?").get(id) as
    | Record<string, unknown>
    | undefined;
  if (!current) return;
  const merged = {
    status: patch.status ?? (current.status as OutboxStatus),
    attempts: patch.attempts ?? (current.attempts as number),
    lastError:
      patch.lastError !== undefined
        ? patch.lastError
        : ((current.last_error as string) ?? null),
    nextAttemptAt: patch.nextAttemptAt ?? (current.next_attempt_at as string),
  };
  db.prepare(
    `UPDATE outbox SET status=?, attempts=?, last_error=?, next_attempt_at=? WHERE id=?`,
  ).run(
    merged.status,
    merged.attempts,
    merged.lastError,
    merged.nextAttemptAt,
    id,
  );
  bus.emitEvent({
    type: "outbox",
    payload: { action: "updated", id, ...merged },
  });
}

/**
 * Pull every pending outbox item forward to "now" so it retries on the next
 * drain. Called when a downstream recovers, giving near-instant auto-completion
 * of queued work instead of waiting out the backoff timer.
 */
export function expediteAllOutbox(): number {
  const res = db
    .prepare(
      "UPDATE outbox SET next_attempt_at = ? WHERE status = 'pending'",
    )
    .run(nowIso());
  return Number(res.changes);
}

export function outboxStats() {
  const rows = db
    .prepare("SELECT status, COUNT(*) AS c FROM outbox GROUP BY status")
    .all() as Array<Record<string, unknown>>;
  const stats: Record<string, number> = {
    pending: 0,
    processing: 0,
    done: 0,
    failed: 0,
  };
  for (const r of rows) stats[r.status as string] = r.c as number;
  return stats;
}

// ---------------------------------------------------------------------------
// Saga steps
// ---------------------------------------------------------------------------

export function createSagaStep(
  referralId: string,
  name: string,
  system: SystemId,
  seq: number,
): SagaStep {
  const step: SagaStep = {
    id: randomUUID(),
    referralId,
    name,
    system,
    status: "pending",
    startedAt: null,
    finishedAt: null,
    attempts: 0,
    detail: null,
  };
  db.prepare(
    `INSERT INTO saga_steps (id, referral_id, name, system, status, started_at, finished_at, attempts, detail, seq)
     VALUES (?, ?, ?, ?, ?, NULL, NULL, 0, NULL, ?)`,
  ).run(step.id, referralId, name, system, step.status, seq);
  return step;
}

export function updateSagaStep(
  id: string,
  patch: Partial<Pick<SagaStep, "status" | "detail" | "attempts">> & {
    startedAt?: string;
    finishedAt?: string;
  },
): void {
  const current = db.prepare("SELECT * FROM saga_steps WHERE id=?").get(id) as
    | Record<string, unknown>
    | undefined;
  if (!current) return;
  db.prepare(
    `UPDATE saga_steps SET status=?, detail=?, attempts=?, started_at=?, finished_at=? WHERE id=?`,
  ).run(
    patch.status ?? (current.status as string),
    patch.detail ?? ((current.detail as string) ?? null),
    patch.attempts ?? (current.attempts as number),
    patch.startedAt ?? ((current.started_at as string) ?? null),
    patch.finishedAt ?? ((current.finished_at as string) ?? null),
    id,
  );
}

export function listSagaSteps(referralId: string): SagaStep[] {
  return (
    db
      .prepare("SELECT * FROM saga_steps WHERE referral_id = ? ORDER BY seq ASC")
      .all(referralId) as Array<Record<string, unknown>>
  ).map((r) => ({
    id: r.id as string,
    referralId: r.referral_id as string,
    name: r.name as string,
    system: r.system as SystemId,
    status: r.status as SagaStep["status"],
    startedAt: (r.started_at as string) ?? null,
    finishedAt: (r.finished_at as string) ?? null,
    attempts: r.attempts as number,
    detail: (r.detail as string) ?? null,
  }));
}

export { ENTITY_TABLES };
