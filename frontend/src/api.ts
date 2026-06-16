export type SystemStatus = "up" | "degraded" | "down";

export interface HealthSystem {
  system: string;
  name: string;
  status: SystemStatus;
  circuit: "closed" | "open" | "half-open";
  latencyMs: number | null;
  lastCheckedAt: string;
  lastError: string | null;
  successRatio: number;
  consecutiveFailures: number;
  role: string;
  dependsOn: string[];
  history: { ts: string; status: string; latencyMs: number | null }[];
}

export interface Alert {
  id: string;
  ts: string;
  severity: "info" | "warning" | "critical";
  system: string;
  type: string;
  message: string;
  resolved: 0 | 1;
}

export interface SagaStep {
  id: string;
  name: string;
  system: string;
  status: string;
  detail: string | null;
}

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

export interface Referral {
  id: string;
  patientId: string;
  status: string;
  payload: ReferralPayload;
  authId: string | null;
  athenaStatus: string | null;
  createdAt: string;
  updatedAt: string;
  steps?: SagaStep[];
}

export interface Patient {
  id: string;
  name: string;
  mrn: string | null;
  sourceSystem: string;
  data: {
    dob?: string;
    sex?: string;
    address?: { line: string; city: string; state: string; zip: string };
    phone?: string;
    conditions?: string[];
    medications?: string[];
    allergies?: string[];
    vaccinations?: string[];
  };
  version: number;
}

export interface OutboxItem {
  id: string;
  targetSystem: string;
  operation: string;
  status: string;
  attempts: number;
  lastError: string | null;
  referralId: string | null;
  nextAttemptAt: string;
}

async function j<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json() as Promise<T>;
}

export const api = {
  summary: () => fetch("/api/summary").then(j<any>),
  health: () => fetch("/api/health").then(j<{ systems: HealthSystem[] }>),
  systems: () => fetch("/api/systems").then(j<any>),
  alerts: (open = false) =>
    fetch(`/api/alerts?open=${open ? 1 : 0}`).then(j<{ alerts: Alert[] }>),
  patients: () => fetch("/api/patients").then(j<{ patients: Patient[] }>),
  patient: (id: string) => fetch(`/api/patients/${id}`).then(j<any>),
  providers: () => fetch("/api/providers").then(j<{ providers: any[] }>),
  facilities: () => fetch("/api/facilities").then(j<{ facilities: any[] }>),
  referrals: () => fetch("/api/referrals").then(j<{ referrals: Referral[] }>),
  referral: (id: string) => fetch(`/api/referrals/${id}`).then(j<any>),
  outbox: () =>
    fetch("/api/outbox").then(
      j<{ items: OutboxItem[]; stats: Record<string, number> }>,
    ),
  audit: (limit = 60) => fetch(`/api/audit?limit=${limit}`).then(j<any>),
  preflight: (action: string) => fetch(`/api/preflight/${action}`).then(j<any>),
  preflightAll: () => fetch(`/api/preflight`).then(j<{ operations: any[] }>),

  aiDraft: (patientId: string) =>
    fetch("/api/ai/draft", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ patientId }),
    }).then(j<{ referral: Referral; suggestion: any }>),

  createManualReferral: (body: {
    patientId: string;
    providerId: string | null;
    facilityId: string | null;
    urgency: string;
    clinicalNotes: string;
    diagnosisCodes: { code: string; description: string }[];
    procedureCodes: { code: string; description: string }[];
  }) =>
    fetch("/api/referrals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(j<{ referral: Referral }>),

  patchReferral: (id: string, patch: Partial<ReferralPayload>) =>
    fetch(`/api/referrals/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }).then(j<{ referral: Referral }>),

  approve: (id: string) =>
    fetch(`/api/referrals/${id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }).then(j<any>),

  setSystem: (
    id: string,
    body: { forced?: string; latencyMs?: number; errorRate?: number },
  ) =>
    fetch(`/api/admin/systems/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then(j<any>),

  flush: (id: string) =>
    fetch(`/api/admin/flush/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }).then(j<any>),

  restore: () =>
    fetch("/api/admin/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }).then(j<any>),

  backupStatus: () => fetch("/api/admin/backup-status").then(j<any>),

  backup: () =>
    fetch("/api/admin/backup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }).then(j<any>),

  aiFix: () =>
    fetch("/api/admin/ai-fix", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }).then(j<any>),

  rollback: () =>
    fetch("/api/admin/rollback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }).then(j<any>),
};
