import { chatJson } from "./llm.ts";
import { llmAvailable } from "./llm.ts";
import { CLINICAL_RULES } from "./clinicalRules.ts";
import {
  audit,
  listPatients,
  upsertPatient,
  type PatientRecord,
} from "../db/ledger.ts";
import { createBackup, restoreFromBackup, removeBackup } from "../db/backup.ts";
import { reconnect } from "../db/database.ts";
import { restoreDownstreamFromLedger } from "../data/seed.ts";
import { bus } from "../events/bus.ts";

// ── Condition → expected medication map for rule-engine fallback ──────────

const CONDITION_MEDICATIONS: Record<string, string[]> = {
  "type 2 diabetes": ["Metformin 500mg BID"],
  diabetes: ["Metformin 500mg BID"],
  hyperglycemia: ["Metformin 500mg BID"],
  hypertension: ["Lisinopril 10mg daily"],
  "coronary artery disease": ["Atorvastatin 40mg daily", "Aspirin 81mg daily"],
  cad: ["Atorvastatin 40mg daily", "Aspirin 81mg daily"],
  angina: ["Nitroglycerin 0.4mg SL PRN"],
  copd: ["Tiotropium 18mcg inhaler daily", "Albuterol PRN"],
  dyspnea: ["Albuterol PRN"],
  "chronic kidney disease": ["Empagliflozin 10mg daily"],
  ckd: ["Empagliflozin 10mg daily"],
  obesity: ["Lifestyle modification counseling"],
  "low back pain": ["Naproxen 500mg BID", "Physical therapy referral"],
  radiculopathy: ["Gabapentin 300mg TID"],
  sciatica: ["Gabapentin 300mg TID"],
  "breast mass": [],
};

const AGE_VACCINATIONS: Record<string, string[]> = {
  "65+": ["Influenza (annual)", "Pneumococcal PCV20", "Shingrix", "COVID-19 bivalent", "Tdap"],
  "50-64": ["Influenza (annual)", "COVID-19 bivalent", "Shingrix", "Tdap"],
  "18-49": ["Influenza (annual)", "COVID-19 bivalent", "Tdap", "HPV"],
};

function getAge(dob: string | undefined): number | null {
  if (!dob) return null;
  const birth = new Date(dob);
  if (isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  if (
    now.getMonth() < birth.getMonth() ||
    (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate())
  ) {
    age--;
  }
  return age;
}

function normalizePhone(phone: string | undefined): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 11 && digits[0] === "1") {
    return `(${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return phone;
}

function normalizeDate(date: string | undefined): string {
  if (!date) return "";
  const d = new Date(date);
  if (isNaN(d.getTime())) return date;
  return d.toISOString().split("T")[0];
}

// ── Rule-engine fallback fixer ───────────────────────────────────────────

export function ruleEngineFixPatientData(
  patient: PatientRecord,
): Record<string, unknown> {
  const data = JSON.parse(JSON.stringify(patient.data)) as Record<string, unknown>;

  const conditions = [...((data.conditions as string[]) ?? [])];
  const medications = [...((data.medications as string[]) ?? [])];
  const allergies = [...((data.allergies as string[]) ?? [])];
  const vaccinations = [...((data.vaccinations as string[]) ?? [])];

  // Fix date formatting
  if (data.dob) data.dob = normalizeDate(data.dob as string);

  // Fix phone formatting
  if (data.phone) data.phone = normalizePhone(data.phone as string);

  // Fix address — ensure all fields present
  if (data.address && typeof data.address === "object") {
    const addr = data.address as Record<string, string>;
    data.address = {
      line: addr.line ?? "",
      city: addr.city ?? "",
      state: addr.state ?? "",
      zip: addr.zip ?? "",
    };
  } else {
    data.address = { line: "", city: "", state: "", zip: "" };
  }

  // Add missing medications based on conditions
  const medLower = medications.map((m) => m.toLowerCase());
  for (const cond of conditions) {
    const condKey = cond.toLowerCase();
    for (const [keyword, meds] of Object.entries(CONDITION_MEDICATIONS)) {
      if (condKey.includes(keyword)) {
        for (const med of meds) {
          if (!medLower.some((m) => m.includes(med.split(" ")[0].toLowerCase()))) {
            medications.push(med);
            medLower.push(med.toLowerCase());
          }
        }
      }
    }
  }
  data.conditions = conditions;
  data.medications = medications;
  data.allergies = allergies;

  // Add age-appropriate vaccinations
  const age = getAge(data.dob as string);
  if (age !== null) {
    const bracket =
      age >= 65 ? "65+" : age >= 50 ? "50-64" : "18-49";
    const recommended = AGE_VACCINATIONS[bracket] ?? [];
    const vacLower = vaccinations.map((v) => v.toLowerCase());
    for (const vac of recommended) {
      const vacBase = vac.split(" ")[0].toLowerCase();
      if (!vacLower.some((v) => v.toLowerCase().includes(vacBase))) {
        vaccinations.push(vac);
        vacLower.push(vac.toLowerCase());
      }
    }
    data.vaccinations = vaccinations;
  }

  // Add sex if missing
  if (!data.sex) data.sex = "Unknown";

  return data;
}

// ── LLM-powered fixer ────────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are a clinical data quality specialist for a healthcare system. You receive a patient record and must fix/complete it.

Rules:
1. Fill any missing fields with clinically appropriate values based on the patient's conditions, age, and sex.
2. Ensure medications match the patient's conditions (e.g., a diabetic should have Metformin or similar).
3. Normalize date formats to YYYY-MM-DD.
4. Normalize phone numbers to (XXX) XXX-XXXX format.
5. Ensure address has all fields: line, city, state, zip.
6. Add age-appropriate vaccinations if missing (Influenza, COVID-19, Pneumococcal for 65+, Shingrix for 50+, Tdap).
7. Ensure allergies is present (empty array if none known).
8. Do NOT remove any existing valid data — only add missing data and fix formatting.
9. Do NOT invent conditions the patient doesn't have.

Return ONLY a JSON object with the corrected "data" field contents:
{
  "dob": "YYYY-MM-DD",
  "sex": "M" or "F",
  "address": { "line": "...", "city": "...", "state": "...", "zip": "..." },
  "phone": "(XXX) XXX-XXXX",
  "conditions": ["..."],
  "medications": ["..."],
  "allergies": ["..."],
  "vaccinations": ["..."]
}`;

async function llmFixPatientData(
  patient: PatientRecord,
): Promise<Record<string, unknown> | null> {
  const userPrompt = `Patient: ${patient.name} (ID: ${patient.id}, MRN: ${patient.mrn ?? "N/A"})

Current data:
${JSON.stringify(patient.data, null, 2)}

Analyze this record, fix any issues, fill missing fields, and return the corrected data JSON.`;

  const result = await chatJson(SYSTEM_PROMPT, userPrompt);
  if (!result || typeof result !== "object") return null;

  const fixed = result as Record<string, unknown>;

  // Validate the LLM output has the expected shape
  if (!fixed.conditions || !Array.isArray(fixed.conditions)) return null;
  if (!fixed.medications || !Array.isArray(fixed.medications)) return null;

  return fixed;
}

// ── Single patient fix ───────────────────────────────────────────────────

export async function fixPatientData(
  patient: PatientRecord,
): Promise<{ fixed: Record<string, unknown>; source: "llm" | "rule-engine" }> {
  if (llmAvailable) {
    const llmResult = await llmFixPatientData(patient);
    if (llmResult) {
      return { fixed: llmResult, source: "llm" };
    }
  }
  return { fixed: ruleEngineFixPatientData(patient), source: "rule-engine" };
}

// ── Diff computation ─────────────────────────────────────────────────────

interface FieldDiff {
  field: string;
  before: unknown;
  after: unknown;
}

function computeDiff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): FieldDiff[] {
  const diffs: FieldDiff[] = [];
  const allKeys = new Set([...Object.keys(before), ...Object.keys(after)]);

  for (const key of allKeys) {
    const b = JSON.stringify(before[key] ?? null);
    const a = JSON.stringify(after[key] ?? null);
    if (b !== a) {
      diffs.push({ field: key, before: before[key] ?? null, after: after[key] ?? null });
    }
  }
  return diffs;
}

// ── Orchestrator: backup → fix all → hydrate (or rollback) ──────────────

export interface PatientFixResult {
  patientId: string;
  patientName: string;
  source: "llm" | "rule-engine";
  diffs: FieldDiff[];
  status: "fixed" | "unchanged" | "error";
  error?: string;
}

export interface FixAllResult {
  success: boolean;
  source: "llm" | "rule-engine";
  backup: { path: string; ts: string };
  patients: PatientFixResult[];
  totalFixed: number;
  totalUnchanged: number;
  totalErrors: number;
  rolledBack: boolean;
  error?: string;
}

export async function fixAllPatients(): Promise<FixAllResult> {
  const backup = createBackup();
  const patients = listPatients();
  const results: PatientFixResult[] = [];
  let hadError = false;
  let fixSource: "llm" | "rule-engine" = "rule-engine";

  console.log(
    `[${new Date().toISOString()}] [AI-FIX] Starting data fix for ${patients.length} patients (backup: ${backup.path})`,
  );

  bus.emitEvent({
    type: "audit",
    payload: {
      id: "fix-start",
      ts: new Date().toISOString(),
      action: "ai-data-fix-start",
      actor: "ai-fixer",
      entityType: "system",
      entityId: null,
      system: "steadypulse",
      status: "info",
      correlationId: null,
      detail: { message: `Fixing ${patients.length} patients...`, total: patients.length },
    },
  });

  for (const patient of patients) {
    try {
      const { fixed, source } = await fixPatientData(patient);
      fixSource = source;
      const diffs = computeDiff(
        patient.data as Record<string, unknown>,
        fixed,
      );

      if (diffs.length === 0) {
        results.push({
          patientId: patient.id,
          patientName: patient.name,
          source,
          diffs: [],
          status: "unchanged",
        });
        continue;
      }

      upsertPatient(
        {
          id: patient.id,
          sourceSystem: patient.sourceSystem,
          mrn: patient.mrn,
          name: patient.name,
          data: fixed,
        },
        "ai-fixer",
        "ai-data-fix",
      );

      audit({
        actor: "ai-fixer",
        action: "ai-data-fix",
        entityType: "patient",
        entityId: patient.id,
        system: "steadypulse",
        status: "ok",
        correlationId: null,
        detail: {
          source,
          changedFields: diffs.map((d) => d.field),
          diffCount: diffs.length,
        },
      });

      results.push({
        patientId: patient.id,
        patientName: patient.name,
        source,
        diffs,
        status: "fixed",
      });

      console.log(
        `[${new Date().toISOString()}] [AI-FIX] Fixed ${patient.name}: ${diffs.length} fields changed (${source})`,
      );
    } catch (err: any) {
      hadError = true;
      results.push({
        patientId: patient.id,
        patientName: patient.name,
        source: "rule-engine",
        diffs: [],
        status: "error",
        error: err.message ?? String(err),
      });
      console.error(
        `[${new Date().toISOString()}] [AI-FIX] Error fixing ${patient.name}: ${err.message}`,
      );
    }
  }

  // If any patient errored, roll back
  if (hadError) {
    console.log(
      `[${new Date().toISOString()}] [AI-FIX] Errors detected — rolling back to backup`,
    );
    restoreFromBackup();
    reconnect();
    restoreDownstreamFromLedger();

    audit({
      actor: "ai-fixer",
      action: "ai-data-fix-rollback",
      entityType: "system",
      entityId: null,
      system: "steadypulse",
      status: "error",
      correlationId: null,
      detail: { reason: "Errors during fix, restored from backup" },
    });

    return {
      success: false,
      source: fixSource,
      backup,
      patients: results,
      totalFixed: results.filter((r) => r.status === "fixed").length,
      totalUnchanged: results.filter((r) => r.status === "unchanged").length,
      totalErrors: results.filter((r) => r.status === "error").length,
      rolledBack: true,
      error: "Some patients failed to fix. Database has been restored from backup.",
    };
  }

  // Re-hydrate Athena store from fixed ledger
  restoreDownstreamFromLedger();

  console.log(
    `[${new Date().toISOString()}] [AI-FIX] Complete — ${results.filter((r) => r.status === "fixed").length} fixed, ${results.filter((r) => r.status === "unchanged").length} unchanged`,
  );

  bus.emitEvent({
    type: "audit",
    payload: {
      id: "fix-done",
      ts: new Date().toISOString(),
      action: "ai-data-fix-complete",
      actor: "ai-fixer",
      entityType: "system",
      entityId: null,
      system: "steadypulse",
      status: "ok",
      correlationId: null,
      detail: {
        message: `Fixed ${results.filter((r) => r.status === "fixed").length} patients`,
        source: fixSource,
      },
    },
  });

  return {
    success: true,
    source: fixSource,
    backup,
    patients: results,
    totalFixed: results.filter((r) => r.status === "fixed").length,
    totalUnchanged: results.filter((r) => r.status === "unchanged").length,
    totalErrors: 0,
    rolledBack: false,
  };
}
