import { bus } from "../events/bus.ts";
import { SystemUnavailableError } from "../types.ts";
import type {
  SystemDescriptor,
  SystemId,
  SystemSimState,
  SystemStatus,
} from "../types.ts";

export const SYSTEMS: Record<SystemId, SystemDescriptor> = {
  athena: {
    id: "athena",
    name: "Athena",
    role: "System of record for patients & orders. Also stores auth write-back.",
    dependsOn: [],
  },
  availity: {
    id: "availity",
    name: "Availity",
    role: "Payer authorization system. Eligibility + prior-auth decisions.",
    dependsOn: [],
  },
  pcoil: {
    id: "pcoil",
    name: "PCOIL",
    role: "Patient/order integration layer. Sources patient + order data from Athena.",
    dependsOn: ["athena"],
  },
  salesforce: {
    id: "salesforce",
    name: "Salesforce",
    role: "Specialist / referral provider master data.",
    dependsOn: [],
  },
  mulesoft: {
    id: "mulesoft",
    name: "MuleSoft",
    role: "Integration bus. Fronts Availity (auth) and Salesforce (specialists).",
    dependsOn: ["availity", "salesforce", "athena"],
  },
};

const state = new Map<SystemId, SystemSimState>();
for (const id of Object.keys(SYSTEMS) as SystemId[]) {
  state.set(id, { id, forced: "auto", latencyMs: 40, errorRate: 0 });
}

export function getSimState(id: SystemId): SystemSimState {
  return state.get(id)!;
}

export function allSimStates(): SystemSimState[] {
  return [...state.values()];
}

export function effectiveStatus(id: SystemId): SystemStatus {
  return "up";
}

export function setSimState(
  id: SystemId,
  patch: Partial<Omit<SystemSimState, "id">>,
): SystemSimState {
  const current = state.get(id)!;
  const next: SystemSimState = {
    ...current,
    ...patch,
  };
  next.errorRate = Math.min(1, Math.max(0, next.errorRate));
  next.latencyMs = Math.max(0, next.latencyMs);
  state.set(id, next);
  bus.emitEvent({ type: "system", payload: next });
  return next;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export async function simulate<T>(
  id: SystemId,
  op: string,
  fn: () => T | Promise<T>,
): Promise<{ value: T; latencyMs: number }> {
  const s = state.get(id)!;
  const latency = s.latencyMs;
  await sleep(latency);

  const value = await fn();
  return { value, latencyMs: Math.round(latency) };
}
