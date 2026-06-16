import {
  athenaStore,
  salesforceStore,
  type AthenaPatient,
  type Specialist,
} from "../connectors/stores.ts";
import {
  audit,
  linkEntity,
  listPatients,
  upsertFacility,
  upsertPatient,
  upsertProvider,
} from "../db/ledger.ts";

interface SeedPatient {
  id: string;
  mrn: string;
  name: string;
  dob: string;
  sex: string;
  address: { line: string; city: string; state: string; zip: string };
  phone: string;
  conditions: string[];
  medications: string[];
  allergies: string[];
  vaccinations: string[];
  orders: { description: string }[];
}

const PATIENTS: SeedPatient[] = [
  {
    id: "pt_1001",
    mrn: "MRN-100231",
    name: "Maria Gonzalez",
    dob: "1962-04-18",
    sex: "F",
    address: { line: "421 Birchwood Ave", city: "Louisville", state: "KY", zip: "40202" },
    phone: "(502) 555-0142",
    conditions: ["Type 2 Diabetes", "Hyperglycemia", "Obesity"],
    medications: ["Metformin 1000mg BID", "Lisinopril 10mg daily"],
    allergies: ["Penicillin"],
    vaccinations: ["Influenza 2025", "COVID-19 bivalent", "Pneumococcal PCV20"],
    orders: [{ description: "A1c follow-up panel" }],
  },
  {
    id: "pt_1002",
    mrn: "MRN-100884",
    name: "James Whitfield",
    dob: "1955-11-02",
    sex: "M",
    address: { line: "98 Harborview Rd", city: "Cincinnati", state: "OH", zip: "45202" },
    phone: "(513) 555-0199",
    conditions: ["Coronary Artery Disease", "Angina", "Hypertension"],
    medications: ["Atorvastatin 40mg", "Metoprolol 50mg BID", "Aspirin 81mg"],
    allergies: ["Sulfa drugs"],
    vaccinations: ["Influenza 2025", "Shingrix"],
    orders: [{ description: "Cardiac stress test referral" }],
  },
  {
    id: "pt_1003",
    mrn: "MRN-101552",
    name: "Aisha Rahman",
    dob: "1978-07-25",
    sex: "F",
    address: { line: "1200 Maple Crossing", city: "Indianapolis", state: "IN", zip: "46204" },
    phone: "(317) 555-0167",
    conditions: ["COPD", "Chronic dyspnea", "Former smoker"],
    medications: ["Tiotropium inhaler", "Albuterol PRN"],
    allergies: [],
    vaccinations: ["Influenza 2025", "Pneumococcal PCV20", "COVID-19 bivalent"],
    orders: [{ description: "Pulmonary function test" }],
  },
  {
    id: "pt_1004",
    mrn: "MRN-102310",
    name: "Robert Chen",
    dob: "1949-01-30",
    sex: "M",
    address: { line: "77 Lakeshore Dr", city: "Nashville", state: "TN", zip: "37203" },
    phone: "(615) 555-0123",
    conditions: ["Chronic Kidney Disease stage 3", "Declining eGFR", "Type 2 Diabetes"],
    medications: ["Empagliflozin 10mg", "Furosemide 20mg"],
    allergies: ["Contrast dye"],
    vaccinations: ["Influenza 2025", "Hepatitis B"],
    orders: [{ description: "Renal function panel" }],
  },
  {
    id: "pt_1005",
    mrn: "MRN-103998",
    name: "Linda Park",
    dob: "1971-09-14",
    sex: "F",
    address: { line: "305 Sunset Blvd", city: "Columbus", state: "OH", zip: "43215" },
    phone: "(614) 555-0188",
    conditions: ["New palpable breast mass", "Family history of breast cancer"],
    medications: [],
    allergies: ["Latex"],
    vaccinations: ["Influenza 2025", "HPV"],
    orders: [{ description: "Diagnostic mammogram" }],
  },
  {
    id: "pt_1006",
    mrn: "MRN-104461",
    name: "David Okafor",
    dob: "1985-03-08",
    sex: "M",
    address: { line: "62 Greenfield Way", city: "Lexington", state: "KY", zip: "40507" },
    phone: "(859) 555-0111",
    conditions: ["Lumbar radiculopathy", "Chronic low back pain", "Sciatica"],
    medications: ["Naproxen 500mg BID", "Gabapentin 300mg"],
    allergies: [],
    vaccinations: ["Influenza 2025", "Tdap"],
    orders: [{ description: "MRI lumbar spine" }],
  },
];

interface SeedProvider {
  id: string;
  npi: string;
  name: string;
  specialty: string;
  facilityId: string;
}

const FACILITIES = [
  { id: "fac_north", name: "Bluegrass Specialty Center - North", city: "Louisville", state: "KY" },
  { id: "fac_central", name: "Riverbend Medical Group", city: "Cincinnati", state: "OH" },
  { id: "fac_south", name: "Cumberland Health Specialists", city: "Nashville", state: "TN" },
];

const PROVIDERS: SeedProvider[] = [
  { id: "prv_endo", npi: "1295847362", name: "Dr. Sarah Mitchell", specialty: "Endocrinology", facilityId: "fac_north" },
  { id: "prv_cardio", npi: "1487263514", name: "Dr. Anthony Russo", specialty: "Cardiology", facilityId: "fac_central" },
  { id: "prv_pulm", npi: "1376519284", name: "Dr. Emily Foster", specialty: "Pulmonology", facilityId: "fac_central" },
  { id: "prv_neph", npi: "1564738291", name: "Dr. Rajesh Patel", specialty: "Nephrology", facilityId: "fac_south" },
  { id: "prv_onco", npi: "1659283746", name: "Dr. Karen Sloane", specialty: "Oncology", facilityId: "fac_north" },
  { id: "prv_ortho", npi: "1748392015", name: "Dr. Marcus Lee", specialty: "Orthopedics", facilityId: "fac_south" },
  { id: "prv_im", npi: "1837465029", name: "Dr. Olivia Bennett", specialty: "Internal Medicine", facilityId: "fac_central" },
];

/**
 * Seeds the volatile downstream stores (Athena, Salesforce) AND mirrors the
 * data into the durable CareFlow Ledger. The Ledger copy is what survives a
 * downstream wipe — proving the "persistent, linked records" capability.
 */
export function seedAll(force = false): void {
  if (!force && listPatients().length > 0) {
    // Ledger already has data; just (re)hydrate the volatile downstream stores
    // so the simulated systems are usable after a restart.
    hydrateDownstream();
    return;
  }

  for (const f of FACILITIES) {
    upsertFacility({
      id: f.id,
      sourceSystem: "salesforce",
      name: f.name,
      data: { city: f.city, state: f.state },
    });
  }

  for (const p of PROVIDERS) {
    upsertProvider({
      id: p.id,
      sourceSystem: "salesforce",
      npi: p.npi,
      name: p.name,
      specialty: p.specialty,
      data: { facilityId: p.facilityId },
    });
    linkEntity("provider", p.id, "salesforce", p.npi);
  }

  for (const p of PATIENTS) {
    const profile = {
      dob: p.dob,
      sex: p.sex,
      address: p.address,
      phone: p.phone,
      conditions: p.conditions,
      medications: p.medications,
      allergies: p.allergies,
      vaccinations: p.vaccinations,
    };
    upsertPatient({
      id: p.id,
      sourceSystem: "athena",
      mrn: p.mrn,
      name: p.name,
      data: profile,
    });
    linkEntity("patient", p.id, "athena", p.mrn);
    linkEntity("patient", p.id, "pcoil", p.id);
  }

  hydrateDownstream();

  audit({
    actor: "system",
    action: "seed",
    entityType: "system",
    entityId: null,
    system: "steadypulse",
    status: "info",
    correlationId: null,
    detail: { patients: PATIENTS.length, providers: PROVIDERS.length },
  });
}

/** Push the canonical seed data into the volatile in-memory downstream stores. */
export function hydrateDownstream(): void {
  for (const p of PATIENTS) {
    const ap: AthenaPatient = {
      patientId: p.id,
      mrn: p.mrn,
      name: p.name,
      profile: {
        dob: p.dob,
        sex: p.sex,
        address: p.address,
        phone: p.phone,
        conditions: p.conditions,
        medications: p.medications,
        allergies: p.allergies,
        vaccinations: p.vaccinations,
      },
    };
    athenaStore.patients.set(p.id, ap);
    p.orders.forEach((o, i) => {
      const orderId = `${p.id}_ord_${i + 1}`;
      athenaStore.orders.set(orderId, {
        orderId,
        patientId: p.id,
        description: o.description,
        authStatus: null,
      });
    });
  }

  for (const p of PROVIDERS) {
    const fac = FACILITIES.find((f) => f.id === p.facilityId)!;
    const spec: Specialist = {
      providerId: p.id,
      npi: p.npi,
      name: p.name,
      specialty: p.specialty,
      facilityId: p.facilityId,
      facilityName: fac.name,
      acceptingReferrals: true,
    };
    salesforceStore.specialists.set(p.id, spec);
  }
}

/**
 * Re-hydrate the volatile downstream stores FROM the durable Ledger. This is
 * the recovery path: after Athena "wipes", we can restore its data from the
 * CareFlow Ledger instead of recreating records by hand.
 */
export function restoreDownstreamFromLedger(): { patients: number } {
  let count = 0;
  for (const patient of listPatients()) {
    const d = patient.data as Record<string, unknown>;
    athenaStore.patients.set(patient.id, {
      patientId: patient.id,
      mrn: patient.mrn ?? "",
      name: patient.name,
      profile: d,
    });
    count += 1;
  }
  return { patients: count };
}
