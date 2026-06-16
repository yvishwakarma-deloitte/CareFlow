import { callSystem } from "./base.ts";
import { availity } from "./availity.ts";
import { salesforce } from "./salesforce.ts";

type Opts = { correlationId?: string | null };

/**
 * MuleSoft is the integration bus the FE talks to for specialist details and
 * for submitting authorizations. It fans out to Salesforce (specialists) and
 * Availity (auth). It depends on both, so MuleSoft is only as healthy as its
 * dependencies — exactly the cascading-failure problem CareFlow makes visible.
 */
export const mulesoft = {
  async getSpecialistDetails(specialty: string, opts: Opts = {}) {
    return callSystem(
      "mulesoft",
      "getSpecialistDetails",
      async () => salesforce.findSpecialistsBySpecialty(specialty, opts),
      opts,
    );
  },

  /** The FE submits the referral here; MuleSoft calls Availity to authorize. */
  async submitAuthorization(
    referralId: string,
    payload: Record<string, unknown>,
    opts: Opts = {},
  ) {
    return callSystem(
      "mulesoft",
      "submitAuthorization",
      async () => {
        const result = await availity.submitPriorAuth(referralId, payload, opts);
        return result;
      },
      opts,
    );
  },
};
