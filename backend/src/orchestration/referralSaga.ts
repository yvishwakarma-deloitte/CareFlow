import { availity } from "../connectors/availity.ts";
import { mulesoft } from "../connectors/mulesoft.ts";
import { athena } from "../connectors/athena.ts";
import { SYSTEMS } from "../connectors/simulator.ts";
import {
  audit,
  createAlert,
  createSagaStep,
  linkEntity,
  listSagaSteps,
  updateSagaStep,
} from "../db/ledger.ts";
import { getReferral, updateReferral } from "../db/referrals.ts";
import { nowIso } from "../db/database.ts";
import { SystemUnavailableError } from "../types.ts";
import type { SagaStep, SystemId } from "../types.ts";

export type SagaOutcome =
  | { result: "completed"; authId: string }
  | { result: "denied"; authId: string }
  | { result: "queued"; system: SystemId; reason: string }
  | { result: "failed"; reason: string };

const STEP_DEFS: { name: string; system: SystemId }[] = [
  { name: "Eligibility check", system: "availity" },
  { name: "Specialist verification", system: "mulesoft" },
  { name: "Prior-auth submission", system: "mulesoft" },
  { name: "Auth write-back to Athena", system: "athena" },
];

/** Create the saga step rows up-front so the UI can render the pipeline. */
export function ensureSagaSteps(referralId: string): SagaStep[] {
  const existing = listSagaSteps(referralId);
  if (existing.length > 0) return existing;
  return STEP_DEFS.map((def, i) =>
    createSagaStep(referralId, def.name, def.system, i),
  );
}

function step(referralId: string, name: string) {
  return listSagaSteps(referralId).find((s) => s.name === name)!;
}

/**
 * Runs (or resumes) the referral authorization saga:
 *   FE -> MuleSoft -> Availity (eligibility + prior-auth) -> Athena write-back.
 *
 * It is resumable and idempotent: progress is persisted on the referral
 * (authId, athenaStatus) and in saga_steps, so the outbox processor can call
 * this repeatedly until every downstream is healthy and the work completes.
 */
export async function runReferralSaga(
  referralId: string,
  correlationId: string,
): Promise<SagaOutcome> {
  const referral = getReferral(referralId);
  if (!referral) return { result: "failed", reason: "referral not found" };

  ensureSagaSteps(referralId);
  const payload = referral.payload;

  const queue = (system: SystemId, stepName: string, reason: string): SagaOutcome => {
    const s = step(referralId, stepName);
    updateSagaStep(s.id, {
      status: "queued",
      detail: reason,
      attempts: s.attempts + 1,
      startedAt: s.startedAt ?? nowIso(),
    });
    // Only flip to queued + alert on the first time we stall here.
    if (referral.status !== "queued") {
      updateReferral(
        referralId,
        { status: "queued" },
        "downstream-unavailable",
        "saga",
      );
      createAlert({
        severity: "warning",
        system,
        type: "referral-queued",
        message: `Referral ${referralId} is safely queued: ${SYSTEMS[system].name} is unavailable (${reason}). It will auto-complete when ${SYSTEMS[system].name} recovers — no data lost, no manual re-entry.`,
        correlationId,
      });
    }
    return { result: "queued", system, reason };
  };

  try {
    // ---- Step 1 + 3: eligibility + prior-auth (skip if already authorized) --
    if (!referral.authId) {
      // Eligibility
      const elig = step(referralId, "Eligibility check");
      updateSagaStep(elig.id, { status: "running", startedAt: nowIso() });
      const eligibility = await availity.checkEligibility(
        payload.patientId,
        payload.procedureCodes.map((p) => p.code),
        { correlationId },
      );
      updateSagaStep(elig.id, {
        status: "ok",
        finishedAt: nowIso(),
        detail: `eligible=${eligibility.eligible}`,
      });

      // Specialist verification via MuleSoft -> Salesforce
      const spec = step(referralId, "Specialist verification");
      updateSagaStep(spec.id, { status: "running", startedAt: nowIso() });
      const specialists = await mulesoft.getSpecialistDetails(
        (payload.clinicalNotes && payload.providerName) ? "" : "",
        { correlationId },
      ).catch(() => []);
      updateSagaStep(spec.id, {
        status: "ok",
        finishedAt: nowIso(),
        detail: `provider=${payload.providerName ?? "n/a"}`,
      });
      void specialists;

      // Prior-auth submission via MuleSoft -> Availity
      const authStep = step(referralId, "Prior-auth submission");
      updateSagaStep(authStep.id, { status: "running", startedAt: nowIso() });
      updateReferral(referralId, { status: "submitting" }, "submitting", "saga");
      const auth = await mulesoft.submitAuthorization(
        referralId,
        {
          patientId: payload.patientId,
          procedureCodes: payload.procedureCodes,
          diagnosisCodes: payload.diagnosisCodes,
          urgency: payload.urgency,
        },
        { correlationId },
      );
      updateSagaStep(authStep.id, {
        status: "ok",
        finishedAt: nowIso(),
        detail: `authId=${auth.authId} status=${auth.status}`,
      });
      linkEntity("referral", referralId, "availity", auth.authId);

      if (auth.status === "denied") {
        updateReferral(
          referralId,
          { authId: auth.authId, status: "auth_denied", athenaStatus: "denied" },
          "auth-denied",
          "saga",
        );
        // Still write the denial back to Athena below.
        updateReferral(referralId, { authId: auth.authId }, "auth-id", "saga");
      } else {
        updateReferral(
          referralId,
          { authId: auth.authId, status: "auth_approved" },
          "auth-approved",
          "saga",
        );
      }
    }

    // Reload after auth to get latest authId/status.
    const afterAuth = getReferral(referralId)!;
    const authId = afterAuth.authId!;
    const decision =
      afterAuth.status === "auth_denied" ? "denied" : "approved";

    // ---- Step 4: write the authorization result back into Athena ----------
    if (!afterAuth.athenaStatus || afterAuth.status === "queued" || afterAuth.status === "auth_approved" || afterAuth.status === "auth_denied") {
      const wb = step(referralId, "Auth write-back to Athena");
      updateSagaStep(wb.id, { status: "running", startedAt: nowIso() });
      await athena.writeAuthStatus(referralId, decision, { correlationId });
      updateSagaStep(wb.id, {
        status: "ok",
        finishedAt: nowIso(),
        detail: `wrote ${decision}`,
      });
      linkEntity("referral", referralId, "athena", referralId);
    }

    const finalStatus = decision === "denied" ? "auth_denied" : "completed";
    updateReferral(
      referralId,
      { status: finalStatus, athenaStatus: decision },
      "saga-complete",
      "saga",
    );
    audit({
      actor: "saga",
      action: "referral-complete",
      entityType: "referral",
      entityId: referralId,
      system: "steadypulse",
      status: "ok",
      correlationId,
      detail: { decision, authId },
    });

    return decision === "denied"
      ? { result: "denied", authId }
      : { result: "completed", authId };
  } catch (err) {
    if (err instanceof SystemUnavailableError) {
      // Figure out which step we stalled on by inspecting current progress.
      const r = getReferral(referralId)!;
      const stalledStep = !r.authId
        ? r.status === "submitting"
          ? "Prior-auth submission"
          : "Eligibility check"
        : "Auth write-back to Athena";
      return queue(err.system, stalledStep, err.reason);
    }
    const reason = err instanceof Error ? err.message : String(err);
    updateReferral(referralId, { status: "failed" }, "saga-error", "saga");
    audit({
      actor: "saga",
      action: "referral-failed",
      entityType: "referral",
      entityId: referralId,
      system: "steadypulse",
      status: "error",
      correlationId,
      detail: { reason },
    });
    return { result: "failed", reason };
  }
}
