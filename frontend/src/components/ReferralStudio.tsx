import { useEffect, useState } from "react";
import { api, type Patient, type Referral, type ReferralPayload } from "../api.ts";

interface Props {
  patients: Patient[];
  providers: any[];
  facilities: any[];
  aiProvider: string;
  referrals: Referral[];
  onChanged: () => void;
}

function parseCodes(raw: string): { code: string; description: string }[] {
  return raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((item) => {
      const [code, ...rest] = item.split(/[:\-]/);
      return { code: code.trim(), description: rest.join("-").trim() };
    });
}

function codesToString(codes: { code: string; description: string }[]): string {
  return codes.map((c) => `${c.code}: ${c.description}`).join(", ");
}

export function ReferralStudio({ patients, providers, facilities, aiProvider, referrals, onChanged }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Referral | null>(null);
  const [suggestion, setSuggestion] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);
  const [preflight, setPreflight] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const [editProvider, setEditProvider] = useState("");
  const [editFacility, setEditFacility] = useState("");
  const [editUrgency, setEditUrgency] = useState("routine");
  const [editDiag, setEditDiag] = useState("");
  const [editProc, setEditProc] = useState("");
  const [editNotes, setEditNotes] = useState("");

  const patient = patients.find((p) => p.id === selected) ?? null;

  const activeReferralIds = new Set(
    referrals
      .filter((r) => !["completed", "failed", "auth_denied"].includes(r.status))
      .map((r) => r.patientId),
  );

  useEffect(() => {
    const load = () => api.preflight("submit-referral").then(setPreflight).catch(() => {});
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, []);

  const resetForm = () => {
    setDraft(null);
    setSuggestion(null);
    setSelected(null);
    setEditing(false);
    setError(null);
    setEditProvider("");
    setEditFacility("");
    setEditUrgency("routine");
    setEditDiag("");
    setEditProc("");
    setEditNotes("");
  };

  const populateEditForm = (payload: ReferralPayload) => {
    setEditProvider(payload.providerId ?? "");
    setEditFacility(payload.facilityId ?? "");
    setEditUrgency(payload.urgency);
    setEditDiag(codesToString(payload.diagnosisCodes));
    setEditProc(codesToString(payload.procedureCodes));
    setEditNotes(payload.clinicalNotes);
  };

  const generateDraft = async () => {
    if (!patient) return;
    setLoading(true);
    setError(null);
    try {
      const r = await api.aiDraft(patient.id);
      setDraft(r.referral);
      setSuggestion(r.suggestion);
      onChanged();
    } catch (err: any) {
      const body = err.message ?? "";
      if (body.includes("active referral") || body.includes("409")) {
        setError("This patient already has an active referral. Complete or discard it first.");
      } else {
        setError(body);
      }
    } finally {
      setLoading(false);
    }
  };

  const startEdit = () => {
    if (!draft) return;
    populateEditForm(draft.payload);
    setEditing(true);
  };

  const saveEdit = () => {
    if (!draft) return;
    const updatedPayload: ReferralPayload = {
      ...draft.payload,
      providerId: editProvider || null,
      providerName: providers.find((x) => x.id === editProvider)?.name ?? null,
      facilityId: editFacility || null,
      facilityName: facilities.find((x) => x.id === editFacility)?.name ?? null,
      urgency: editUrgency as "routine" | "urgent" | "stat",
      diagnosisCodes: parseCodes(editDiag),
      procedureCodes: parseCodes(editProc),
      clinicalNotes: editNotes,
    };
    setDraft({ ...draft, payload: updatedPayload });
    setEditing(false);
  };

  const approve = async () => {
    if (!draft) return;
    setLoading(true);
    try {
      await api.patchReferral(draft.id, {
        providerId: draft.payload.providerId,
        facilityId: draft.payload.facilityId,
        urgency: draft.payload.urgency,
        clinicalNotes: draft.payload.clinicalNotes,
        diagnosisCodes: draft.payload.diagnosisCodes,
        procedureCodes: draft.payload.procedureCodes,
      });
      await api.approve(draft.id);
      resetForm();
      onChanged();
    } finally {
      setLoading(false);
    }
  };

  const pf = preflight;
  const pfClass = pf?.blocking?.length ? "block" : pf?.degraded?.length ? "warn" : "ok";
  const providerLabel = aiProvider === "rule-engine" ? "Clinical engine" : aiProvider;

  return (
    <div className="panel">
      <h2>Referral Coordinator</h2>

      {pf && (
        <div className={`preflight ${pfClass}`}>
          <span className="tag">pre-flight</span>
          <div>{pf.message}</div>
        </div>
      )}

      {!draft && (
        <>
          <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
            Select a patient — {providerLabel} drafts a referral for your review.
            You can edit any field before approving.
          </div>

          {error && (
            <div style={{
              padding: "10px 14px", borderRadius: 11, marginBottom: 12,
              background: "var(--down-soft)", border: "1px solid #f6c2cf",
              color: "var(--down)", fontSize: 12.5,
            }}>
              {error}
            </div>
          )}

          <div className="scroll">
            {patients.map((p) => {
              const hasDup = activeReferralIds.has(p.id);
              return (
                <div
                  key={p.id}
                  className={`patient-row ${selected === p.id ? "sel" : ""} ${hasDup ? "disabled-row" : ""}`}
                  onClick={() => { if (!hasDup) setSelected(p.id); }}
                  style={hasDup ? { opacity: 0.55, cursor: "not-allowed" } : undefined}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {p.name}{" "}
                      <span className="muted" style={{ fontSize: 11 }}>
                        {p.mrn} · {p.data.sex} · DOB {p.data.dob}
                      </span>
                      {hasDup && (
                        <span style={{
                          fontSize: 10, marginLeft: 8, padding: "2px 8px",
                          borderRadius: 6, background: "var(--degraded-soft)",
                          color: "#b45309", border: "1px solid #f6dcb4",
                        }}>
                          active referral
                        </span>
                      )}
                    </div>
                    <div className="chips">
                      {(p.data.conditions ?? []).map((c) => (
                        <span className="chip cond" key={c}>{c}</span>
                      ))}
                    </div>
                  </div>
                  {selected === p.id && !hasDup && (
                    <button className="btn small" disabled={loading} onClick={generateDraft}>
                      {loading ? "Drafting…" : "Draft Referral"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {draft && !editing && (
        <div className="review">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
            <div>
              <strong>{draft.payload.patientName}</strong>
              {suggestion?.specialty && (
                <span className="muted" style={{ fontSize: 12 }}> → {suggestion.specialty}</span>
              )}
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              {suggestion ? (
                <span className="conf">
                  {suggestion.source === "rule-engine" ? "Clinical engine" : suggestion.source} ·{" "}
                  {Math.round((draft.payload.confidence ?? 0) * 100)}% confidence
                </span>
              ) : (
                <span className="conf">Draft</span>
              )}
            </div>
          </div>

          {draft.payload.aiRationale && <div className="rationale">{draft.payload.aiRationale}</div>}

          <div className="row2">
            <div className="field">
              <label>Referral Provider</label>
              <div style={{ fontSize: 13, fontWeight: 600 }}>
                {draft.payload.providerName ?? <span className="muted">Not assigned</span>}
              </div>
            </div>
            <div className="field">
              <label>Facility</label>
              <div style={{ fontSize: 13, fontWeight: 600 }}>
                {draft.payload.facilityName ?? <span className="muted">Not assigned</span>}
              </div>
            </div>
          </div>

          <div className="row2">
            <div className="field">
              <label>Diagnosis (ICD-10)</label>
              <div className="codes">
                {draft.payload.diagnosisCodes.length === 0 && <span className="muted" style={{ fontSize: 12 }}>none</span>}
                {draft.payload.diagnosisCodes.map((c) => (
                  <div className="code-row" key={c.code}>
                    <code>{c.code}</code>
                    <span className="muted">{c.description}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="field">
              <label>Procedures (CPT)</label>
              <div className="codes">
                {draft.payload.procedureCodes.length === 0 && <span className="muted" style={{ fontSize: 12 }}>none</span>}
                {draft.payload.procedureCodes.map((c) => (
                  <div className="code-row" key={c.code}>
                    <code>{c.code}</code>
                    <span className="muted">{c.description}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="row2">
            <div className="field">
              <label>Urgency</label>
              <div style={{ fontSize: 13, fontWeight: 600, textTransform: "capitalize" }}>
                {draft.payload.urgency}
              </div>
            </div>
          </div>

          {draft.payload.clinicalNotes && (
            <div className="field">
              <label>Clinical Notes</label>
              <div style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.5 }}>
                {draft.payload.clinicalNotes}
              </div>
            </div>
          )}

          <div className="actions">
            <button className="btn success" disabled={loading} onClick={approve}>
              Approve &amp; Submit
            </button>
            <button className="btn ghost" onClick={startEdit}>
              Edit
            </button>
            <button className="btn danger" onClick={resetForm}>
              Discard
            </button>
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 8 }}>
            On approval the referral submits via the resilient saga: Eligibility →
            Prior-auth (Availity) → Athena write-back. If any system is down it is
            safely queued and auto-completed on recovery.
          </div>
        </div>
      )}

      {draft && editing && (
        <div className="review">
          <div style={{ fontWeight: 600, marginBottom: 12 }}>
            Edit referral for {draft.payload.patientName}
          </div>
          <div className="row2">
            <div className="field">
              <label>Referral Provider</label>
              <select value={editProvider} onChange={(e) => setEditProvider(e.target.value)}>
                <option value="">— select —</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.specialty})
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Facility</label>
              <select value={editFacility} onChange={(e) => setEditFacility(e.target.value)}>
                <option value="">— select —</option>
                {facilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="row2">
            <div className="field">
              <label>Diagnosis codes (comma-separated, code:description)</label>
              <textarea
                value={editDiag}
                placeholder="E11.9: Type 2 diabetes, I10: Hypertension"
                onChange={(e) => setEditDiag(e.target.value)}
              />
            </div>
            <div className="field">
              <label>Procedure codes</label>
              <textarea
                value={editProc}
                placeholder="93000: ECG, 99244: Consult"
                onChange={(e) => setEditProc(e.target.value)}
              />
            </div>
          </div>
          <div className="field">
            <label>Urgency</label>
            <select value={editUrgency} onChange={(e) => setEditUrgency(e.target.value)}>
              <option value="routine">Routine</option>
              <option value="urgent">Urgent</option>
              <option value="stat">STAT</option>
            </select>
          </div>
          <div className="field">
            <label>Clinical Notes</label>
            <textarea value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
          </div>
          <div className="actions">
            <button className="btn" onClick={saveEdit}>
              Save Changes
            </button>
            <button className="btn ghost" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
