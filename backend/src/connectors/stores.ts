import type { SystemId } from "../types.ts";

/**
 * Volatile in-memory "databases" that belong to the individual downstream
 * systems. These are intentionally separate from the CareFlow Ledger so we can
 * demonstrate the core pain point: when Athena/Availity flush or go down, THEIR
 * data is gone — but the CareFlow Ledger still has a durable, versioned copy.
 */
export interface AthenaPatient {
  patientId: string;
  mrn: string;
  name: string;
  profile: Record<string, unknown>;
}

export interface AthenaOrder {
  orderId: string;
  patientId: string;
  description: string;
  authStatus: string | null;
}

export interface Specialist {
  providerId: string;
  npi: string;
  name: string;
  specialty: string;
  facilityId: string;
  facilityName: string;
  acceptingReferrals: boolean;
}

export interface AvailityAuth {
  authId: string;
  referralId: string;
  status: "approved" | "denied" | "pending";
  decidedAt: string;
}

export const athenaStore = {
  patients: new Map<string, AthenaPatient>(),
  orders: new Map<string, AthenaOrder>(),
  authWriteback: new Map<string, string>(), // referralId -> status
};

export const salesforceStore = {
  specialists: new Map<string, Specialist>(),
};

export const availityStore = {
  auths: new Map<string, AvailityAuth>(),
};

/**
 * Wipe a system's own DB (the "destructive periodic refresh" the business is
 * fighting against). Used by the admin/demo endpoint to prove the Ledger
 * survives the wipe.
 */
export function flushSystemStore(system: SystemId): number {
  switch (system) {
    case "athena": {
      const n =
        athenaStore.patients.size +
        athenaStore.orders.size +
        athenaStore.authWriteback.size;
      athenaStore.patients.clear();
      athenaStore.orders.clear();
      athenaStore.authWriteback.clear();
      return n;
    }
    case "availity": {
      const n = availityStore.auths.size;
      availityStore.auths.clear();
      return n;
    }
    case "salesforce": {
      const n = salesforceStore.specialists.size;
      salesforceStore.specialists.clear();
      return n;
    }
    default:
      return 0;
  }
}
