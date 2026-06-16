import { randomUUID } from "node:crypto";
import { callSystem } from "./base.ts";
import { availityStore } from "./stores.ts";

type Opts = { correlationId?: string | null };

/** Availity is the payer system: eligibility + prior-authorization decisions. */
export const availity = {
  async checkEligibility(
    patientId: string,
    procedureCodes: string[],
    opts: Opts = {},
  ) {
    return callSystem(
      "availity",
      "checkEligibility",
      () => {
        // Deterministic-ish mock: most patients are eligible.
        const eligible = true;
        return {
          patientId,
          eligible,
          coverageActive: true,
          procedureCodes,
          checkedAt: new Date().toISOString(),
        };
      },
      opts,
    );
  },

  async submitPriorAuth(
    referralId: string,
    payload: Record<string, unknown>,
    opts: Opts = {},
  ) {
    return callSystem(
      "availity",
      "submitPriorAuth",
      () => {
        const authId = `AUTH-${randomUUID().slice(0, 8).toUpperCase()}`;
        // Simple decision rule: "stat" urgency auto-approves, otherwise approve
        // unless the procedure list is empty.
        const procedures = (payload.procedureCodes as unknown[]) ?? [];
        const status: "approved" | "denied" =
          procedures.length === 0 ? "denied" : "approved";
        availityStore.auths.set(authId, {
          authId,
          referralId,
          status,
          decidedAt: new Date().toISOString(),
        });
        return { authId, status };
      },
      opts,
    );
  },

  async getAuth(authId: string, opts: Opts = {}) {
    return callSystem(
      "availity",
      "getAuth",
      () => availityStore.auths.get(authId) ?? null,
      opts,
    );
  },
};
