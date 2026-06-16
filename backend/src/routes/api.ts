import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import {
  SYSTEMS,
  allSimStates,
  setSimState,
} from "../connectors/simulator.ts";
import { flushSystemStore } from "../connectors/stores.ts";
import { pcoil } from "../connectors/pcoil.ts";
import {
  audit,
  getLinks,
  getVersions,
  listAlerts,
  listAudit,
  listFacilities,
  listOutbox,
  listPatients,
  listProviders,
  getPatient,
  outboxStats,
  resolveAlertsForSystem,
} from "../db/ledger.ts";
import {
  createReferral,
  getReferral,
  hasActiveReferral,
  listReferrals,
  updateReferral,
} from "../db/referrals.ts";
import {
  buildPayloadFromSuggestion,
  suggestReferral,
} from "../ai/referralAssistant.ts";
import { activeProvider, llmAvailable } from "../ai/llm.ts";
import { currentHealth, healthWithHistory } from "../health/monitor.ts";
import { allPreflights, preflight } from "../health/preflight.ts";
import {
  enqueueReferralSubmission,
  kickOutbox,
} from "../orchestration/outbox.ts";
import { ensureSagaSteps } from "../orchestration/referralSaga.ts";
import {
  restoreDownstreamFromLedger,
  seedAll,
} from "../data/seed.ts";
import { createBackup, hasBackup, restoreFromBackup, removeBackup } from "../db/backup.ts";
import { reconnect } from "../db/database.ts";
import { fixAllPatients } from "../ai/dataFixer.ts";
import type { SystemId } from "../types.ts";

export const api = Router();

const SYSTEM_IDS = Object.keys(SYSTEMS) as SystemId[];
function isSystem(id: string): id is SystemId {
  return (SYSTEM_IDS as string[]).includes(id);
}

// --------------------------- health & systems -----------------------------

api.get("/health", (_req, res) => {
  res.json({ systems: healthWithHistory() });
});

api.get("/systems", (_req, res) => {
  const sim = allSimStates();
  res.json({
    systems: SYSTEM_IDS.map((id) => ({
      ...SYSTEMS[id],
      sim: sim.find((s) => s.id === id),
      health: currentHealth().find((h) => h.system === id),
    })),
    llmAvailable,
    aiProvider: activeProvider,
  });
});

api.get("/alerts", (req, res) => {
  const onlyOpen = req.query.open === "1" || req.query.open === "true";
  res.json({ alerts: listAlerts(100, onlyOpen) });
});

api.post("/alerts/:system/resolve", (req, res) => {
  const { system } = req.params;
  if (!isSystem(system)) return res.status(400).json({ error: "unknown system" });
  resolveAlertsForSystem(system, `Manually acknowledged by operator.`);
  res.json({ ok: true });
});

// --------------------------- preflight -------------------------------------

api.get("/preflight", (_req, res) => {
  res.json({ operations: allPreflights() });
});

api.get("/preflight/:action", (req, res) => {
  res.json(preflight(req.params.action));
});

// --------------------------- admin / simulator -----------------------------

const simSchema = z.object({
  forced: z.enum(["auto", "up", "degraded", "down"]).optional(),
  latencyMs: z.number().min(0).max(20000).optional(),
  errorRate: z.number().min(0).max(1).optional(),
});

api.post("/admin/systems/:id", (req, res) => {
  const { id } = req.params;
  if (!isSystem(id)) return res.status(400).json({ error: "unknown system" });
  const parsed = simSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues });
  const next = setSimState(id, parsed.data);
  audit({
    actor: "operator",
    action: "sim-change",
    entityType: "system",
    entityId: id,
    system: id,
    status: "info",
    correlationId: null,
    detail: next,
  });
  res.json({ ok: true, sim: next });
});

api.post("/admin/flush/:id", (req, res) => {
  const { id } = req.params;
  if (!isSystem(id)) return res.status(400).json({ error: "unknown system" });
  const wiped = flushSystemStore(id);
  audit({
    actor: "operator",
    action: "flush-system-db",
    entityType: "system",
    entityId: id,
    system: id,
    status: "info",
    correlationId: null,
    detail: { wiped, note: "Volatile system DB wiped. CareFlow Ledger retains all records." },
  });
  res.json({
    ok: true,
    wiped,
    message: `${SYSTEMS[id].name} DB wiped (${wiped} records). The CareFlow Ledger still has ${listPatients().length} patients — nothing lost.`,
  });
});

api.post("/admin/restore", (_req, res) => {
  const result = restoreDownstreamFromLedger();
  audit({
    actor: "operator",
    action: "restore-from-ledger",
    entityType: "system",
    entityId: "athena",
    system: "athena",
    status: "ok",
    correlationId: null,
    detail: result,
  });
  res.json({
    ok: true,
    ...result,
    message: `Restored ${result.patients} patients into Athena from the CareFlow Ledger.`,
  });
});

api.post("/admin/reseed", (_req, res) => {
  seedAll(true);
  res.json({ ok: true, patients: listPatients().length });
});

// --------------------------- backup / AI fix / rollback -------------------

api.get("/admin/backup-status", (_req, res) => {
  res.json(hasBackup());
});

api.post("/admin/backup", (_req, res) => {
  try {
    const result = createBackup();
    audit({
      actor: "operator",
      action: "db-backup",
      entityType: "system",
      entityId: null,
      system: "steadypulse",
      status: "ok",
      correlationId: null,
      detail: result,
    });
    res.json({ ok: true, ...result });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

api.post("/admin/ai-fix", async (_req, res) => {
  try {
    const result = await fixAllPatients();
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

api.post("/admin/rollback", (_req, res) => {
  try {
    const result = restoreFromBackup();
    reconnect();
    restoreDownstreamFromLedger();
    audit({
      actor: "operator",
      action: "db-rollback",
      entityType: "system",
      entityId: null,
      system: "steadypulse",
      status: "ok",
      correlationId: null,
      detail: { message: "Database restored from backup" },
    });
    res.json({ ok: true, ...result, message: "Database restored from backup. Athena re-hydrated." });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// --------------------------- patients --------------------------------------

api.get("/patients", (_req, res) => {
  res.json({ patients: listPatients() });
});

api.get("/patients/:id", async (req, res) => {
  const patient = getPatient(req.params.id);
  if (!patient) return res.status(404).json({ error: "not found" });
  let orders: unknown[] = [];
  let live = true;
  let liveError: string | null = null;
  try {
    const result = await pcoil.getPatientWithOrders(patient.id);
    orders = result.orders;
  } catch (err) {
    live = false;
    liveError = err instanceof Error ? err.message : String(err);
  }
  res.json({
    patient,
    orders,
    live,
    liveError,
    versions: getVersions("patient", patient.id),
    links: getLinks("patient", patient.id),
  });
});

// --------------------------- providers / facilities ------------------------

api.get("/providers", (_req, res) => res.json({ providers: listProviders() }));
api.get("/facilities", (_req, res) => res.json({ facilities: listFacilities() }));

// --------------------------- AI referral drafting --------------------------

const draftSchema = z.object({ patientId: z.string() });

api.post("/ai/suggest", async (req, res) => {
  const parsed = draftSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues });
  const patient = getPatient(parsed.data.patientId);
  if (!patient) return res.status(404).json({ error: "patient not found" });
  const suggestion = await suggestReferral(
    patient.id,
    patient.name,
    patient.data,
  );
  res.json({ suggestion });
});

/** Generate an AI draft AND persist it as a pending-review referral. */
api.post("/ai/draft", async (req, res) => {
  const parsed = draftSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues });
  const patient = getPatient(parsed.data.patientId);
  if (!patient) return res.status(404).json({ error: "patient not found" });

  const dup = hasActiveReferral(patient.id);
  if (dup.active) {
    return res.status(409).json({
      error: `Patient already has an active referral (${dup.referralId}, status: ${dup.status}). Complete or discard it first.`,
      existingReferralId: dup.referralId,
      existingStatus: dup.status,
    });
  }

  const suggestion = await suggestReferral(patient.id, patient.name, patient.data);
  const payload = buildPayloadFromSuggestion(patient.id, patient.name, suggestion);
  const referral = createReferral(payload, "pending_review", "ai-agent");
  ensureSagaSteps(referral.id);
  audit({
    actor: "ai-agent",
    action: "ai-draft",
    entityType: "referral",
    entityId: referral.id,
    system: "steadypulse",
    status: "ok",
    correlationId: referral.id,
    detail: { source: suggestion.source, confidence: suggestion.confidence },
  });
  res.json({ referral, suggestion });
});

// --------------------------- manual referral creation ----------------------

const manualSchema = z.object({
  patientId: z.string(),
  providerId: z.string().nullable().optional(),
  facilityId: z.string().nullable().optional(),
  urgency: z.enum(["routine", "urgent", "stat"]).default("routine"),
  clinicalNotes: z.string().default(""),
  diagnosisCodes: z
    .array(z.object({ code: z.string(), description: z.string() }))
    .default([]),
  procedureCodes: z
    .array(z.object({ code: z.string(), description: z.string() }))
    .default([]),
});

/** Create a referral entirely by hand (no AI), still human-reviewed before submit. */
api.post("/referrals", (req, res) => {
  const parsed = manualSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues });
  const patient = getPatient(parsed.data.patientId);
  if (!patient) return res.status(404).json({ error: "patient not found" });

  const dup = hasActiveReferral(patient.id);
  if (dup.active) {
    return res.status(409).json({
      error: `Patient already has an active referral (${dup.referralId}, status: ${dup.status}). Complete or discard it first.`,
      existingReferralId: dup.referralId,
      existingStatus: dup.status,
    });
  }

  const providers = listProviders();
  const facilities = listFacilities();
  const provider = providers.find((p) => p.id === parsed.data.providerId) ?? null;
  const facility = facilities.find((f) => f.id === parsed.data.facilityId) ?? null;

  const referral = createReferral(
    {
      patientId: patient.id,
      patientName: patient.name,
      diagnosisCodes: parsed.data.diagnosisCodes,
      procedureCodes: parsed.data.procedureCodes,
      providerId: provider?.id ?? null,
      providerName: provider?.name ?? null,
      facilityId: facility?.id ?? null,
      facilityName: facility?.name ?? null,
      urgency: parsed.data.urgency,
      clinicalNotes: parsed.data.clinicalNotes,
    },
    "pending_review",
    "coordinator",
  );
  ensureSagaSteps(referral.id);
  audit({
    actor: "coordinator",
    action: "manual-draft",
    entityType: "referral",
    entityId: referral.id,
    system: "steadypulse",
    status: "ok",
    correlationId: referral.id,
    detail: { note: "Referral created manually by coordinator." },
  });
  res.json({ referral });
});

// --------------------------- referrals -------------------------------------

api.get("/referrals", (_req, res) => res.json({ referrals: listReferrals() }));

api.get("/referrals/:id", (req, res) => {
  const referral = getReferral(req.params.id);
  if (!referral) return res.status(404).json({ error: "not found" });
  res.json({
    referral,
    steps: listReferrals().find((r) => r.id === referral.id)?.steps ?? [],
    audit: listAudit(100, referral.id),
    versions: getVersions("referral", referral.id),
    links: getLinks("referral", referral.id),
  });
});

const patchSchema = z.object({
  diagnosisCodes: z.array(z.object({ code: z.string(), description: z.string() })).optional(),
  procedureCodes: z.array(z.object({ code: z.string(), description: z.string() })).optional(),
  providerId: z.string().nullable().optional(),
  facilityId: z.string().nullable().optional(),
  urgency: z.enum(["routine", "urgent", "stat"]).optional(),
  clinicalNotes: z.string().optional(),
});

api.patch("/referrals/:id", (req, res) => {
  const referral = getReferral(req.params.id);
  if (!referral) return res.status(404).json({ error: "not found" });
  const parsed = patchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues });
  const providers = listProviders();
  const facilities = listFacilities();
  const p = { ...referral.payload };
  const d = parsed.data;
  if (d.diagnosisCodes) p.diagnosisCodes = d.diagnosisCodes;
  if (d.procedureCodes) p.procedureCodes = d.procedureCodes;
  if (d.urgency) p.urgency = d.urgency;
  if (d.clinicalNotes !== undefined) p.clinicalNotes = d.clinicalNotes;
  if (d.providerId !== undefined) {
    p.providerId = d.providerId;
    p.providerName = providers.find((x) => x.id === d.providerId)?.name ?? null;
  }
  if (d.facilityId !== undefined) {
    p.facilityId = d.facilityId;
    p.facilityName = facilities.find((x) => x.id === d.facilityId)?.name ?? null;
  }
  const updated = updateReferral(
    referral.id,
    { payload: p },
    "human-edit",
    "coordinator",
  );
  res.json({ referral: updated });
});

/**
 * Human-in-the-loop approval. This is the ONLY path that submits a referral
 * downstream — and it goes through the durable outbox so it survives outages.
 */
api.post("/referrals/:id/approve", (req, res) => {
  const referral = getReferral(req.params.id);
  if (!referral) return res.status(404).json({ error: "not found" });
  if (!["pending_review", "ai_suggested", "draft", "failed", "auth_denied"].includes(referral.status)) {
    return res
      .status(409)
      .json({ error: `cannot approve from status '${referral.status}'` });
  }
  const correlationId = referral.id;
  updateReferral(referral.id, { status: "approved" }, "human-approved", "coordinator");
  ensureSagaSteps(referral.id);
  audit({
    actor: "coordinator",
    action: "approve-referral",
    entityType: "referral",
    entityId: referral.id,
    system: "steadypulse",
    status: "ok",
    correlationId,
    detail: { note: "Human approved referral; submitting via resilient outbox." },
  });
  const outboxItem = enqueueReferralSubmission(referral.id, correlationId);
  updateReferral(referral.id, { status: "submitting" }, "submitting", "coordinator");
  kickOutbox();
  res.json({ ok: true, referralId: referral.id, outboxItem });
});

// --------------------------- audit / outbox --------------------------------

api.get("/audit", (req, res) => {
  const limit = Number(req.query.limit ?? 200);
  const correlationId = req.query.correlationId as string | undefined;
  res.json({ audit: listAudit(limit, correlationId) });
});

api.get("/outbox", (_req, res) => {
  res.json({ items: listOutbox(100), stats: outboxStats() });
});

// --------------------------- misc ------------------------------------------

api.get("/summary", (_req, res) => {
  res.json({
    patients: listPatients().length,
    providers: listProviders().length,
    facilities: listFacilities().length,
    referrals: listReferrals().length,
    openAlerts: listAlerts(100, true).length,
    outbox: outboxStats(),
    llmAvailable,
    aiProvider: activeProvider,
  });
});
