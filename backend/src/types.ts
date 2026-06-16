// ---------------------------------------------------------------------------
// Shared domain types for the CareFlow Orchestration Platform
// ---------------------------------------------------------------------------

/** The downstream systems CareFlow orchestrates. */
export type SystemId =
  | "athena" // patient + order system of record (has its own DB)
  | "availity" // payer authorization system (has its own DB)
  | "pcoil" // patient/order integration layer (sources from Athena)
  | "mulesoft" // integration bus (calls Availity + Salesforce)
  | "salesforce"; // specialist / provider master data

export type SystemStatus = "up" | "degraded" | "down";

export interface SystemDescriptor {
  id: SystemId;
  name: string;
  /** Human description of what the system provides. */
  role: string;
  /** Systems this one depends on (calls downstream). */
  dependsOn: SystemId[];
}

/** Live, simulator-controlled behaviour of a downstream system. */
export interface SystemSimState {
  id: SystemId;
  /** Operator-forced state. "auto" lets the simulator behave normally (up). */
  forced: SystemStatus | "auto";
  /** Injected base latency in ms. */
  latencyMs: number;
  /** Probability [0..1] that a call fails even when "up". */
  errorRate: number;
}

export type CircuitState = "closed" | "open" | "half-open";

export interface HealthSnapshot {
  system: SystemId;
  name: string;
  status: SystemStatus;
  circuit: CircuitState;
  latencyMs: number | null;
  lastCheckedAt: string;
  lastError: string | null;
  /** Rolling success ratio over the recent window [0..1]. */
  successRatio: number;
  consecutiveFailures: number;
}

export type AlertSeverity = "info" | "warning" | "critical";

export interface Alert {
  id: string;
  ts: string;
  severity: AlertSeverity;
  system: SystemId | "steadypulse";
  type: string;
  message: string;
  resolved: 0 | 1;
  resolvedAt: string | null;
  correlationId: string | null;
}

export type EntityType =
  | "patient"
  | "provider"
  | "facility"
  | "order"
  | "referral";

export interface AuditEntry {
  id: string;
  ts: string;
  actor: string;
  action: string;
  entityType: EntityType | "system";
  entityId: string | null;
  system: SystemId | "steadypulse" | null;
  status: "ok" | "error" | "queued" | "info";
  correlationId: string | null;
  detail: unknown;
}

export type OutboxStatus = "pending" | "processing" | "done" | "failed";

export interface OutboxItem {
  id: string;
  createdAt: string;
  targetSystem: SystemId;
  operation: string;
  payload: unknown;
  status: OutboxStatus;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  nextAttemptAt: string;
  correlationId: string | null;
  referralId: string | null;
}

export type ReferralStatus =
  | "draft" // created locally, no AI yet
  | "ai_suggested" // AI populated suggestions
  | "pending_review" // awaiting human approval
  | "approved" // human approved, ready to submit
  | "submitting" // saga running
  | "queued" // a downstream is down; held in outbox for replay
  | "auth_approved" // Availity approved prior-auth
  | "auth_denied" // Availity denied
  | "completed" // auth approved + written back to Athena
  | "failed"; // hard failure

export interface SagaStep {
  id: string;
  referralId: string;
  name: string;
  system: SystemId;
  status: "pending" | "running" | "ok" | "queued" | "error" | "skipped";
  startedAt: string | null;
  finishedAt: string | null;
  attempts: number;
  detail: string | null;
}

export class SystemUnavailableError extends Error {
  constructor(
    public system: SystemId,
    public reason: string,
  ) {
    super(`[${system}] unavailable: ${reason}`);
    this.name = "SystemUnavailableError";
  }
}
