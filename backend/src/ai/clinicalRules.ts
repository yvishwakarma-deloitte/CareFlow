/**
 * A compact clinical knowledge base used by the deterministic fallback engine.
 * It maps a patient's active condition keywords to the appropriate specialty,
 * ICD-10 diagnosis codes, and CPT procedure codes for a specialist referral.
 *
 * This is intentionally simplified for demo purposes — it is NOT medical
 * advice and a clinician always reviews & approves before submission.
 */
export interface ClinicalRule {
  match: string[];
  specialty: string;
  diagnosis: { code: string; description: string }[];
  procedures: { code: string; description: string }[];
  urgency: "routine" | "urgent" | "stat";
  rationale: string;
}

export const CLINICAL_RULES: ClinicalRule[] = [
  {
    match: ["type 2 diabetes", "diabetes", "hyperglycemia", "a1c"],
    specialty: "Endocrinology",
    diagnosis: [
      { code: "E11.9", description: "Type 2 diabetes mellitus without complications" },
      { code: "E11.65", description: "Type 2 diabetes mellitus with hyperglycemia" },
    ],
    procedures: [
      { code: "83036", description: "Hemoglobin A1c measurement" },
      { code: "99244", description: "Office consultation, comprehensive" },
    ],
    urgency: "routine",
    rationale:
      "Uncontrolled glycemic markers and a standing diabetes diagnosis warrant endocrinology co-management.",
  },
  {
    match: ["coronary", "cad", "angina", "chest pain", "myocardial"],
    specialty: "Cardiology",
    diagnosis: [
      { code: "I25.10", description: "Atherosclerotic heart disease of native coronary artery" },
      { code: "R07.9", description: "Chest pain, unspecified" },
    ],
    procedures: [
      { code: "93000", description: "Electrocardiogram, complete" },
      { code: "93306", description: "Echocardiography, transthoracic" },
    ],
    urgency: "urgent",
    rationale:
      "Documented coronary disease with anginal symptoms requires cardiology evaluation and ischemia workup.",
  },
  {
    match: ["copd", "asthma", "dyspnea", "shortness of breath", "pulmonary"],
    specialty: "Pulmonology",
    diagnosis: [
      { code: "J44.9", description: "Chronic obstructive pulmonary disease, unspecified" },
      { code: "R06.02", description: "Shortness of breath" },
    ],
    procedures: [
      { code: "94060", description: "Bronchodilation responsiveness, spirometry" },
      { code: "94010", description: "Spirometry" },
    ],
    urgency: "urgent",
    rationale:
      "Progressive dyspnea with obstructive lung disease needs pulmonary function testing and pulmonology review.",
  },
  {
    match: ["ckd", "chronic kidney", "renal", "nephropathy", "egfr"],
    specialty: "Nephrology",
    diagnosis: [
      { code: "N18.3", description: "Chronic kidney disease, stage 3 (moderate)" },
      { code: "N18.4", description: "Chronic kidney disease, stage 4 (severe)" },
    ],
    procedures: [
      { code: "82565", description: "Creatinine, blood" },
      { code: "80069", description: "Renal function panel" },
    ],
    urgency: "routine",
    rationale:
      "Declining renal function flags require nephrology staging and management of progression.",
  },
  {
    match: ["breast mass", "breast lump", "mammogram", "oncology", "tumor", "neoplasm"],
    specialty: "Oncology",
    diagnosis: [
      { code: "N63.0", description: "Unspecified lump in unspecified breast" },
      { code: "R59.9", description: "Enlarged lymph nodes, unspecified" },
    ],
    procedures: [
      { code: "77067", description: "Screening mammography, bilateral" },
      { code: "19083", description: "Biopsy, breast, with imaging guidance" },
    ],
    urgency: "stat",
    rationale:
      "A new palpable breast mass requires expedited oncology evaluation and tissue diagnosis.",
  },
  {
    match: ["low back pain", "radiculopathy", "herniated", "sciatica", "lumbar"],
    specialty: "Orthopedics",
    diagnosis: [
      { code: "M54.16", description: "Radiculopathy, lumbar region" },
      { code: "M51.26", description: "Other intervertebral disc displacement, lumbar region" },
    ],
    procedures: [
      { code: "72148", description: "MRI lumbar spine without contrast" },
      { code: "20610", description: "Arthrocentesis/injection, major joint" },
    ],
    urgency: "routine",
    rationale:
      "Persistent radicular low-back pain refractory to conservative care warrants orthopedic/spine assessment.",
  },
];

export const DEFAULT_RULE: ClinicalRule = {
  match: [],
  specialty: "Internal Medicine",
  diagnosis: [{ code: "Z00.00", description: "General adult medical examination" }],
  procedures: [{ code: "99204", description: "New patient office visit, comprehensive" }],
  urgency: "routine",
  rationale:
    "No high-specificity condition matched; routing to internal medicine for general evaluation.",
};
