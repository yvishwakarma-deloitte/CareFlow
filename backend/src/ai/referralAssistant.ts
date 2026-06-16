import { listFacilities, listProviders } from "../db/ledger.ts";
import type { ReferralPayload } from "../db/referrals.ts";
import { CLINICAL_RULES, DEFAULT_RULE } from "./clinicalRules.ts";
import type { ClinicalRule } from "./clinicalRules.ts";
import { activeProvider, chatJson, llmAvailable } from "./llm.ts";

export interface PatientClinicalProfile {
  conditions?: string[];
  medications?: string[];
  allergies?: string[];
  vaccinations?: string[];
  [k: string]: unknown;
}

export interface ReferralSuggestion {
  source: "gemini" | "openai" | "rule-engine";
  specialty: string;
  diagnosisCodes: { code: string; description: string }[];
  procedureCodes: { code: string; description: string }[];
  providerId: string | null;
  providerName: string | null;
  facilityId: string | null;
  facilityName: string | null;
  urgency: "routine" | "urgent" | "stat";
  clinicalNotes: string;
  aiRationale: string;
  confidence: number;
}

function pickRule(conditions: string[]): ClinicalRule {
  const hay = conditions.join(" ").toLowerCase();
  for (const rule of CLINICAL_RULES) {
    if (rule.match.some((m) => hay.includes(m))) return rule;
  }
  return DEFAULT_RULE;
}

function pickProviderAndFacility(specialty: string) {
  const providers = listProviders();
  const provider =
    providers.find(
      (p) => (p.specialty ?? "").toLowerCase() === specialty.toLowerCase(),
    ) ?? null;
  const facilities = listFacilities();
  let facility = null;
  if (provider) {
    const facId = (provider.data as Record<string, unknown>).facilityId as
      | string
      | undefined;
    facility = facilities.find((f) => f.id === facId) ?? facilities[0] ?? null;
  } else {
    facility = facilities[0] ?? null;
  }
  return { provider, facility };
}

function ruleEngineSuggest(
  patientName: string,
  profile: PatientClinicalProfile,
): ReferralSuggestion {
  const conditions = profile.conditions ?? [];
  const rule = pickRule(conditions);
  const { provider, facility } = pickProviderAndFacility(rule.specialty);

  const matched = rule === DEFAULT_RULE ? 0 : 1;
  const confidence = matched
    ? provider
      ? 0.9
      : 0.75
    : 0.5;

  const notes = [
    `Patient ${patientName} presents with: ${conditions.join(", ") || "no active conditions recorded"}.`,
    profile.medications?.length
      ? `Current medications: ${profile.medications.join(", ")}.`
      : "",
    profile.allergies?.length
      ? `Allergies: ${profile.allergies.join(", ")}.`
      : "No known drug allergies.",
    `Recommend ${rule.specialty} referral. ${rule.rationale}`,
  ]
    .filter(Boolean)
    .join(" ");

  return {
    source: "rule-engine",
    specialty: rule.specialty,
    diagnosisCodes: rule.diagnosis,
    procedureCodes: rule.procedures,
    providerId: provider?.id ?? null,
    providerName: provider?.name ?? null,
    facilityId: facility?.id ?? null,
    facilityName: facility?.name ?? null,
    urgency: rule.urgency,
    clinicalNotes: notes,
    aiRationale: rule.rationale,
    confidence,
  };
}

/**
 * Suggest a complete referral draft from a patient's clinical profile. Uses the
 * LLM if configured, otherwise the deterministic clinical rule engine. The
 * output is always a human-reviewable draft — never auto-submitted.
 */
export async function suggestReferral(
  patientId: string,
  patientName: string,
  profile: PatientClinicalProfile,
): Promise<ReferralSuggestion> {
  const fallback = ruleEngineSuggest(patientName, profile);

  if (llmAvailable) {
    const providers = listProviders().map((p) => ({
      id: p.id,
      name: p.name,
      specialty: p.specialty,
      facilityId: (p.data as Record<string, unknown>).facilityId,
    }));
    const facilities = listFacilities().map((f) => ({ id: f.id, name: f.name }));
    const sys =
      "You are a referral-coordination assistant for a health insurer. Given a patient's clinical profile and the available in-network providers/facilities, propose a specialist referral. Respond ONLY as JSON with keys: specialty, diagnosisCodes (array of {code,description}), procedureCodes (array of {code,description}), providerId, facilityId, urgency (routine|urgent|stat), clinicalNotes, aiRationale, confidence (0..1). Choose providerId/facilityId from the provided lists. This is decision-support only; a clinician will review.";
    const user = JSON.stringify({
      patient: { id: patientId, name: patientName, ...profile },
      availableProviders: providers,
      availableFacilities: facilities,
    });
    const out = (await chatJson(sys, user)) as Partial<ReferralSuggestion> | null;
    if (out && out.specialty) {
      const provider = listProviders().find((p) => p.id === out.providerId);
      const facility = listFacilities().find((f) => f.id === out.facilityId);
      return {
        source: activeProvider === "openai" ? "openai" : "gemini",
        specialty: out.specialty,
        diagnosisCodes: out.diagnosisCodes ?? fallback.diagnosisCodes,
        procedureCodes: out.procedureCodes ?? fallback.procedureCodes,
        providerId: provider?.id ?? fallback.providerId,
        providerName: provider?.name ?? fallback.providerName,
        facilityId: facility?.id ?? fallback.facilityId,
        facilityName: facility?.name ?? fallback.facilityName,
        urgency: out.urgency ?? fallback.urgency,
        clinicalNotes: out.clinicalNotes ?? fallback.clinicalNotes,
        aiRationale: out.aiRationale ?? fallback.aiRationale,
        confidence: typeof out.confidence === "number" ? out.confidence : 0.85,
      };
    }
  }

  return fallback;
}

export function buildPayloadFromSuggestion(
  patientId: string,
  patientName: string,
  s: ReferralSuggestion,
): ReferralPayload {
  return {
    patientId,
    patientName,
    diagnosisCodes: s.diagnosisCodes,
    procedureCodes: s.procedureCodes,
    providerId: s.providerId,
    providerName: s.providerName,
    facilityId: s.facilityId,
    facilityName: s.facilityName,
    urgency: s.urgency,
    clinicalNotes: s.clinicalNotes,
    aiRationale: s.aiRationale,
    confidence: s.confidence,
  };
}
