import { useState } from "react";
import { api, type Referral, type ReferralPayload } from "../api.ts";

const STEP_CLASS: Record<string, string> = {
  ok: "ok",
  running: "running",
  queued: "queued",
  error: "error",
  pending: "pending",
  skipped: "pending",
};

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
  if (!Array.isArray(codes)) return "";
  return codes.map((c) => `${c.code}: ${c.description}`).join(", ");
}

const ACTIONABLE = ["pending_review", "ai_suggested", "draft"];

export function ReferralList({
  referrals,
  providers,
  facilities,
  onChanged,
}: {
  referrals: Referral[];
  providers: any[];
  facilities: any[];
  onChanged: () => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);

  const [eProvider, setEProvider] = useState("");
  const [eFacility, setEFacility] = useState("");
  const [eUrgency, setEUrgency] = useState("routine");
  const [eDiag, setEDiag] = useState("");
  const [eProc, setEProc] = useState("");
  const [eNotes, setENotes] = useState("");

  const startEdit = (r: Referral) => {
    setEditingId(r.id);
    setEProvider(r.payload.providerId ?? "");
    setEFacility(r.payload.facilityId ?? "");
    setEUrgency(r.payload.urgency);
    setEDiag(codesToString(r.payload.diagnosisCodes));
    setEProc(codesToString(r.payload.procedureCodes));
    setENotes(r.payload.clinicalNotes);
  };

  const saveEdit = async (r: Referral) => {
    setLoading(r.id);
    try {
      await api.patchReferral(r.id, {
        providerId: eProvider || null,
        facilityId: eFacility || null,
        urgency: eUrgency as any,
        diagnosisCodes: parseCodes(eDiag),
        procedureCodes: parseCodes(eProc),
        clinicalNotes: eNotes,
      });
      setEditingId(null);
      onChanged();
    } finally {
      setLoading(null);
    }
  };

  const approve = async (id: string) => {
    setLoading(id);
    try {
      await api.approve(id);
      onChanged();
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className="panel">
      <h2>
        Referrals <span className="count">{referrals.length}</span>
      </h2>
      {referrals.length === 0 && (
        <div className="empty">No referrals yet. Draft one with the coordinator.</div>
      )}
      <div className="scroll">
        {referrals.map((r) => {
          const canAct = ACTIONABLE.includes(r.status);
          const isEditing = editingId === r.id;
          const isLoading = loading === r.id;

          return (
            <div className="ref-card" key={r.id}>
              <div className="ref-head">
                <div>
                  <strong>{r.payload.patientName}</strong>{" "}
                  <span className="muted" style={{ fontSize: 12 }}>
                    → {r.payload.providerName ?? "—"} · {r.payload.urgency}
                  </span>
                  <div className="muted mono" style={{ fontSize: 11, marginTop: 2 }}>
                    {r.id}
                    {r.authId ? ` · ${r.authId}` : ""}
                    {r.athenaStatus ? ` · athena:${r.athenaStatus}` : ""}
                  </div>
                </div>
                <span className={`status-pill st-${r.status}`}>
                  {r.status.replace(/_/g, " ")}
                </span>
              </div>

              {r.steps && r.steps.length > 0 && (
                <div className="steps">
                  {r.steps.map((s) => (
                    <div className={`step ${STEP_CLASS[s.status] ?? "pending"}`} key={s.id}>
                      <div className="sname">{s.name}</div>
                      <div className="sstat">
                        {s.status}
                        <span className="muted"> · {s.system}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {canAct && !isEditing && (
                <div className="actions" style={{ marginTop: 10 }}>
                  <button
                    className="btn success small"
                    disabled={isLoading}
                    onClick={() => approve(r.id)}
                  >
                    {isLoading ? "Submitting…" : "Approve & Submit"}
                  </button>
                  <button className="btn ghost small" onClick={() => startEdit(r)}>
                    Edit
                  </button>
                </div>
              )}

              {canAct && isEditing && (
                <div style={{ marginTop: 10, padding: 12, background: "var(--panel-2)", borderRadius: 11, border: "1px solid var(--border)" }}>
                  <div className="row2">
                    <div className="field">
                      <label>Provider</label>
                      <select value={eProvider} onChange={(e) => setEProvider(e.target.value)}>
                        <option value="">— select —</option>
                        {providers.map((p: any) => (
                          <option key={p.id} value={p.id}>{p.name} ({p.specialty})</option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label>Facility</label>
                      <select value={eFacility} onChange={(e) => setEFacility(e.target.value)}>
                        <option value="">— select —</option>
                        {facilities.map((f: any) => (
                          <option key={f.id} value={f.id}>{f.name}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="row2">
                    <div className="field">
                      <label>Diagnosis codes</label>
                      <textarea value={eDiag} onChange={(e) => setEDiag(e.target.value)} />
                    </div>
                    <div className="field">
                      <label>Procedure codes</label>
                      <textarea value={eProc} onChange={(e) => setEProc(e.target.value)} />
                    </div>
                  </div>
                  <div className="field">
                    <label>Urgency</label>
                    <select value={eUrgency} onChange={(e) => setEUrgency(e.target.value)}>
                      <option value="routine">Routine</option>
                      <option value="urgent">Urgent</option>
                      <option value="stat">STAT</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Clinical Notes</label>
                    <textarea value={eNotes} onChange={(e) => setENotes(e.target.value)} />
                  </div>
                  <div className="actions">
                    <button className="btn small" disabled={isLoading} onClick={() => saveEdit(r)}>
                      {isLoading ? "Saving…" : "Save"}
                    </button>
                    <button className="btn ghost small" onClick={() => setEditingId(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
