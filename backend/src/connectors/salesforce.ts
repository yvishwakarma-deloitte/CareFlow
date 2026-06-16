import { callSystem } from "./base.ts";
import { salesforceStore } from "./stores.ts";

type Opts = { correlationId?: string | null };

/** Salesforce holds specialist / referral provider master data. */
export const salesforce = {
  async listSpecialists(opts: Opts = {}) {
    return callSystem(
      "salesforce",
      "listSpecialists",
      () => [...salesforceStore.specialists.values()],
      opts,
    );
  },

  async findSpecialistsBySpecialty(specialty: string, opts: Opts = {}) {
    return callSystem(
      "salesforce",
      "findSpecialistsBySpecialty",
      () =>
        [...salesforceStore.specialists.values()].filter(
          (s) =>
            s.specialty.toLowerCase() === specialty.toLowerCase() &&
            s.acceptingReferrals,
        ),
      opts,
    );
  },

  async getSpecialist(providerId: string, opts: Opts = {}) {
    return callSystem(
      "salesforce",
      "getSpecialist",
      () => salesforceStore.specialists.get(providerId) ?? null,
      opts,
    );
  },
};
