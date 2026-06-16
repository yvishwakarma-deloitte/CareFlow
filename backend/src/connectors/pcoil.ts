import { callSystem } from "./base.ts";
import { athena } from "./athena.ts";

type Opts = { correlationId?: string | null };

/**
 * PCOIL is an integration layer that exposes patient + order info, but the
 * data actually originates in Athena. So a PCOIL call internally calls Athena —
 * if Athena is down, PCOIL effectively fails too (a cascading dependency the
 * health monitor will surface).
 */
export const pcoil = {
  async getPatientWithOrders(patientId: string, opts: Opts = {}) {
    return callSystem(
      "pcoil",
      "getPatientWithOrders",
      async () => {
        const patient = await athena.getPatient(patientId, opts);
        const orders = await athena.listOrders(patientId, opts);
        return { patient, orders };
      },
      opts,
    );
  },

  async listPatients(opts: Opts = {}) {
    return callSystem(
      "pcoil",
      "listPatients",
      async () => athena.listPatients(opts),
      opts,
    );
  },
};
