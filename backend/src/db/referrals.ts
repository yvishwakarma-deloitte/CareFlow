import { randomUUID } from "node:crypto";
import { bus } from "../events/bus.ts";
import type { ReferralStatus } from "../types.ts";
import { db, nowIso } from "./database.ts";
import { listSagaSteps, recordVersion } from "./ledger.ts";

export interface ReferralPayload {
  patientId: string;
  patientName: string;
  diagnosisCodes: { code: string; description: string }[];
  procedureCodes: { code: string; description: string }[];
  providerId: string | null;
  providerName: string | null;
  facilityId: string | null;
  facilityName: string | null;
  urgency: "routine" | "urgent" | "stat";
  clinicalNotes: string;
  aiRationale?: string;
  confidence?: number;
}

export interface ReferralRecord {
  id: string;
  patientId: string;
  providerId: string | null;
  facilityId: string | null;
  status: ReferralStatus;
  payload: ReferralPayload;
  authId: string | null;
  athenaStatus: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

function rowToReferral(r: Record<string, unknown>): ReferralRecord {
  return {
    id: r.id as string,
    patientId: r.patient_id as string,
    providerId: (r.provider_id as string) ?? null,
    facilityId: (r.facility_id as string) ?? null,
    status: r.status as ReferralStatus,
    payload: JSON.parse(r.payload as string) as ReferralPayload,
    authId: (r.auth_id as string) ?? null,
    athenaStatus: (r.athena_status as string) ?? null,
    version: r.version as number,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

export function createReferral(
  payload: ReferralPayload,
  status: ReferralStatus,
  actor = "ai-agent",
): ReferralRecord {
  const id = `ref_${randomUUID().slice(0, 8)}`;
  const ts = nowIso();
  db.prepare(
    `INSERT INTO referrals
      (id, patient_id, provider_id, facility_id, status, payload, auth_id, athena_status, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, 1, ?, ?)`,
  ).run(
    id,
    payload.patientId,
    payload.providerId,
    payload.facilityId,
    status,
    JSON.stringify(payload),
    ts,
    ts,
  );
  recordVersion("referral", id, 1, { status, payload }, "created", actor);
  const rec = getReferral(id)!;
  bus.emitEvent({ type: "referral", payload: rec });
  return rec;
}

export function updateReferral(
  id: string,
  patch: Partial<{
    status: ReferralStatus;
    payload: ReferralPayload;
    authId: string | null;
    athenaStatus: string | null;
  }>,
  reason = "update",
  actor = "system",
): ReferralRecord {
  const current = getReferral(id);
  if (!current) throw new Error(`referral ${id} not found`);
  const next: ReferralRecord = {
    ...current,
    status: patch.status ?? current.status,
    payload: patch.payload ?? current.payload,
    authId: patch.authId !== undefined ? patch.authId : current.authId,
    athenaStatus:
      patch.athenaStatus !== undefined
        ? patch.athenaStatus
        : current.athenaStatus,
    version: current.version + 1,
    updatedAt: nowIso(),
  };
  db.prepare(
    `UPDATE referrals SET patient_id=?, provider_id=?, facility_id=?, status=?, payload=?, auth_id=?, athena_status=?, version=?, updated_at=? WHERE id=?`,
  ).run(
    next.payload.patientId,
    next.payload.providerId,
    next.payload.facilityId,
    next.status,
    JSON.stringify(next.payload),
    next.authId,
    next.athenaStatus,
    next.version,
    next.updatedAt,
    id,
  );
  recordVersion(
    "referral",
    id,
    next.version,
    { status: next.status, payload: next.payload, authId: next.authId, athenaStatus: next.athenaStatus },
    reason,
    actor,
  );
  bus.emitEvent({ type: "referral", payload: next });
  return next;
}

export function getReferral(id: string): ReferralRecord | null {
  const r = db.prepare("SELECT * FROM referrals WHERE id=?").get(id) as
    | Record<string, unknown>
    | undefined;
  return r ? rowToReferral(r) : null;
}

export function listReferrals(): (ReferralRecord & { steps: ReturnType<typeof listSagaSteps> })[] {
  return (
    db.prepare("SELECT * FROM referrals ORDER BY created_at DESC").all() as Array<
      Record<string, unknown>
    >
  ).map((r) => {
    const rec = rowToReferral(r);
    return { ...rec, steps: listSagaSteps(rec.id) };
  });
}

const TERMINAL_STATUSES: ReferralStatus[] = ["completed", "failed", "auth_denied"];

export function hasActiveReferral(patientId: string): { active: boolean; referralId: string | null; status: string | null } {
  const row = db
    .prepare(
      `SELECT id, status FROM referrals
       WHERE patient_id = ? AND status NOT IN ('completed', 'failed', 'auth_denied')
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(patientId) as Record<string, unknown> | undefined;
  if (!row) return { active: false, referralId: null, status: null };
  return { active: true, referralId: row.id as string, status: row.status as string };
}
