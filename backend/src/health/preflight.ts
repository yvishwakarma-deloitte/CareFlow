import { SYSTEMS } from "../connectors/simulator.ts";
import type { SystemId } from "../types.ts";
import { currentHealth } from "./monitor.ts";

/**
 * The systems each business action depends on. Pre-flight uses this to warn
 * staff BEFORE they start work that would fail downstream — the heart of the
 * "notify before creating records that will fail" requirement.
 */
const ACTION_DEPENDENCIES: Record<string, SystemId[]> = {
  "create-patient": ["pcoil", "athena"],
  "find-specialist": ["mulesoft", "salesforce"],
  "eligibility-check": ["pcoil", "athena"],
  "submit-referral": ["mulesoft", "availity", "athena"],
  "follow-up": ["mulesoft", "availity"],
};

const ACTION_LABELS: Record<string, string> = {
  "create-patient": "Create patient",
  "find-specialist": "Find specialist",
  "eligibility-check": "Eligibility check",
  "submit-referral": "Submit referral",
  "follow-up": "Auth follow-up",
};

export const ALL_ACTIONS = Object.keys(ACTION_DEPENDENCIES);

export function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

export function allPreflights(): (PreflightResult & { label: string })[] {
  return ALL_ACTIONS.map((a) => ({ ...preflight(a), label: actionLabel(a) }));
}

export interface PreflightResult {
  action: string;
  ok: boolean;
  canProceed: boolean;
  blocking: { system: SystemId; name: string; status: string }[];
  degraded: { system: SystemId; name: string; status: string }[];
  message: string;
}

export function preflight(action: string): PreflightResult {
  const deps = ACTION_DEPENDENCIES[action] ?? [];
  const health = currentHealth();
  const blocking: PreflightResult["blocking"] = [];
  const degraded: PreflightResult["degraded"] = [];

  for (const dep of deps) {
    const h = health.find((x) => x.system === dep)!;
    if (h.status === "down") {
      blocking.push({ system: dep, name: SYSTEMS[dep].name, status: h.status });
    } else if (h.status === "degraded") {
      degraded.push({ system: dep, name: SYSTEMS[dep].name, status: h.status });
    }
  }

  const ok = blocking.length === 0 && degraded.length === 0;
  // We still let users proceed when a system is down because the saga will
  // durably queue the work — but we warn loudly.
  const canProceed = true;

  let message: string;
  if (blocking.length > 0) {
    message = `${blocking
      .map((b) => b.name)
      .join(", ")} ${blocking.length > 1 ? "are" : "is"} down. You can still draft and approve, but submission will be safely queued and auto-completed when service is restored.`;
  } else if (degraded.length > 0) {
    message = `${degraded
      .map((d) => d.name)
      .join(", ")} ${degraded.length > 1 ? "are" : "is"} degraded. Expect slower processing.`;
  } else {
    message = "All required systems are healthy. Safe to proceed.";
  }

  return { action, ok, canProceed, blocking, degraded, message };
}
