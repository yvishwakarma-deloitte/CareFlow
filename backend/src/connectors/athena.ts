import { SystemUnavailableError } from "../types.ts";
import { callSystem } from "./base.ts";
import { athenaStore } from "./stores.ts";

type Opts = { correlationId?: string | null };

export const athena = {
  async getPatient(patientId: string, opts: Opts = {}) {
    return callSystem(
      "athena",
      "getPatient",
      () => {
        const p = athenaStore.patients.get(patientId);
        if (!p) throw new SystemUnavailableError("athena", "patient not found");
        return p;
      },
      opts,
    );
  },

  async listPatients(opts: Opts = {}) {
    return callSystem(
      "athena",
      "listPatients",
      () => [...athenaStore.patients.values()],
      opts,
    );
  },

  async listOrders(patientId: string, opts: Opts = {}) {
    return callSystem(
      "athena",
      "listOrders",
      () =>
        [...athenaStore.orders.values()].filter(
          (o) => o.patientId === patientId,
        ),
      opts,
    );
  },

  /** Write authorization status back into Athena (final step of the saga). */
  async writeAuthStatus(
    referralId: string,
    status: string,
    opts: Opts = {},
  ) {
    return callSystem(
      "athena",
      "writeAuthStatus",
      () => {
        athenaStore.authWriteback.set(referralId, status);
        return { referralId, status, writtenAt: new Date().toISOString() };
      },
      opts,
    );
  },
};
