import { useEffect, useState } from "react";
import { api, type Patient } from "../api.ts";

interface FieldDiff {
  field: string;
  before: unknown;
  after: unknown;
}

interface PatientFixResult {
  patientId: string;
  patientName: string;
  source: "llm" | "rule-engine";
  diffs: FieldDiff[];
  status: "fixed" | "unchanged" | "error";
  error?: string;
}

interface FixAllResult {
  success: boolean;
  source: "llm" | "rule-engine";
  backup: { path: string; ts: string };
  patients: PatientFixResult[];
  totalFixed: number;
  totalUnchanged: number;
  totalErrors: number;
  rolledBack: boolean;
  error?: string;
}

function DiffView({ diffs }: { diffs: FieldDiff[] }) {
  if (diffs.length === 0) return null;
  return (
    <div className="diff-list">
      {diffs.map((d, i) => (
        <div className="diff-row" key={i}>
          <span className="diff-field">{d.field}</span>
          <span className="diff-before" title={JSON.stringify(d.before, null, 2)}>
            {Array.isArray(d.before)
              ? (d.before as string[]).join(", ") || "(empty)"
              : typeof d.before === "object" && d.before
                ? JSON.stringify(d.before)
                : String(d.before ?? "(empty)")}
          </span>
          <span className="diff-arrow">&rarr;</span>
          <span className="diff-after" title={JSON.stringify(d.after, null, 2)}>
            {Array.isArray(d.after)
              ? (d.after as string[]).join(", ") || "(empty)"
              : typeof d.after === "object" && d.after
                ? JSON.stringify(d.after)
                : String(d.after ?? "(empty)")}
          </span>
        </div>
      ))}
    </div>
  );
}

export function PatientsLedger({
  patients,
  onChanged,
}: {
  patients: Patient[];
  onChanged: () => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [note, setNote] = useState<string | null>(null);
  const [fixing, setFixing] = useState(false);
  const [fixResult, setFixResult] = useState<FixAllResult | null>(null);
  const [hasBackup, setHasBackup] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);

  useEffect(() => {
    api.backupStatus().then((r) => setHasBackup(r.exists)).catch(() => {});
  }, []);

  const open = async (id: string) => {
    if (openId === id) {
      setOpenId(null);
      setDetail(null);
      return;
    }
    setOpenId(id);
    setDetail(null);
    try {
      setDetail(await api.patient(id));
    } catch {
      /* ignore */
    }
  };

  const runAiFix = async () => {
    setFixing(true);
    setFixResult(null);
    setNote(null);
    try {
      const result: FixAllResult = await api.aiFix();
      setFixResult(result);
      setHasBackup(true);
      onChanged();
    } catch (err: any) {
      setNote(`AI Fix failed: ${err.message}`);
    } finally {
      setFixing(false);
    }
  };

  const rollback = async () => {
    setRollingBack(true);
    try {
      const r = await api.rollback();
      setNote(r.message ?? "Rolled back to backup.");
      setFixResult(null);
      setHasBackup(false);
      onChanged();
    } catch (err: any) {
      setNote(`Rollback failed: ${err.message}`);
    } finally {
      setRollingBack(false);
    }
  };

  return (
    <div className="panel">
      <h2>
        SteadyPulse Ledger <span className="count">{patients.length} patients</span>
      </h2>
      <div className="sub">
        One persistent, versioned, audit-trailed store mirroring records from
        every system.
      </div>

      {/* AI Fix workflow */}
      <div className="ai-fix-section">
        <div className="ai-fix-header">
          <div>
            <div style={{ fontWeight: 700, fontSize: 13 }}>AI Data Fix</div>
            <div className="muted" style={{ fontSize: 11.5 }}>
              Backup DB → AI fixes patient records → push to ledger &amp; Athena.
              Auto-rollback on any error.
            </div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              className="btn small"
              onClick={runAiFix}
              disabled={fixing}
            >
              {fixing ? "Fixing..." : "Fix Data with AI"}
            </button>
            {hasBackup && (
              <button
                className="btn danger small"
                onClick={rollback}
                disabled={rollingBack}
              >
                {rollingBack ? "Rolling back..." : "Rollback to Backup"}
              </button>
            )}
          </div>
        </div>

        {fixing && (
          <div className="ai-fix-progress">
            <div className="progress-bar">
              <div className="progress-fill" />
            </div>
            <div className="muted" style={{ fontSize: 11.5, marginTop: 6 }}>
              Creating backup, analyzing patient records with AI, applying fixes...
            </div>
          </div>
        )}

        {fixResult && (
          <div className={`ai-fix-result ${fixResult.success ? "success" : "error"}`}>
            <div className="fix-summary">
              <span className="fix-stat">
                <b>{fixResult.totalFixed}</b> fixed
              </span>
              <span className="fix-stat">
                <b>{fixResult.totalUnchanged}</b> unchanged
              </span>
              {fixResult.totalErrors > 0 && (
                <span className="fix-stat error">
                  <b>{fixResult.totalErrors}</b> errors
                </span>
              )}
              <span className="fix-stat">
                via <b>{fixResult.source}</b>
              </span>
              {fixResult.rolledBack && (
                <span className="fix-stat error">rolled back</span>
              )}
            </div>

            {fixResult.error && (
              <div className="fix-error">{fixResult.error}</div>
            )}

            {fixResult.patients
              .filter((p) => p.status === "fixed")
              .map((p) => (
                <div className="fix-patient" key={p.patientId}>
                  <div className="fix-patient-name">
                    {p.patientName}
                    <span className="muted" style={{ fontSize: 11 }}>
                      {" "}&mdash; {p.diffs.length} field{p.diffs.length !== 1 ? "s" : ""} changed
                    </span>
                  </div>
                  <DiffView diffs={p.diffs} />
                </div>
              ))}
          </div>
        )}
      </div>

      {note && <div className="banner">{note}</div>}

      <div className="scroll">
        {patients.map((p) => (
          <div key={p.id}>
            <div
              className={`patient-row ${openId === p.id ? "sel" : ""}`}
              onClick={() => open(p.id)}
            >
              <div>
                <div style={{ fontWeight: 600 }}>
                  {p.name}{" "}
                  <span className="muted" style={{ fontSize: 11 }}>
                    {p.mrn} · v{p.version}
                  </span>
                </div>
                <div className="chips">
                  <span className="chip sys">source: {p.sourceSystem}</span>
                  {(p.data.conditions ?? []).slice(0, 3).map((c) => (
                    <span className="chip cond" key={c}>
                      {c}
                    </span>
                  ))}
                </div>
              </div>
              <span className="muted" style={{ fontSize: 18 }}>
                {openId === p.id ? "−" : "+"}
              </span>
            </div>

            {openId === p.id && detail && (
              <div className="detail-block" style={{ margin: "0 0 12px", padding: "12px" }}>
                <div className="kv">
                  <span className="k">Live in Athena</span>
                  <span>
                    {detail.live ? (
                      <span style={{ color: "var(--up)" }}>● available</span>
                    ) : (
                      <span style={{ color: "var(--down)" }}>
                        ● unavailable ({detail.liveError}) — Ledger copy still intact
                      </span>
                    )}
                  </span>
                  <span className="k">Address</span>
                  <span>
                    {detail.patient.data.address
                      ? `${detail.patient.data.address.line}, ${detail.patient.data.address.city}, ${detail.patient.data.address.state}`
                      : "—"}
                  </span>
                  <span className="k">Medications</span>
                  <span>{(detail.patient.data.medications ?? []).join(", ") || "—"}</span>
                  <span className="k">Allergies</span>
                  <span>{(detail.patient.data.allergies ?? []).join(", ") || "None"}</span>
                  <span className="k">Vaccinations</span>
                  <span>{(detail.patient.data.vaccinations ?? []).join(", ") || "—"}</span>
                </div>

                <div className="detail-block">
                  <div className="muted" style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>
                    Cross-system links
                  </div>
                  <div className="chips">
                    {(detail.links ?? []).map((l: any) => (
                      <span className="chip sys" key={l.system}>
                        {l.system}: {l.externalId}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="detail-block">
                  <div className="muted" style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 6 }}>
                    Version history ({detail.versions?.length ?? 0})
                  </div>
                  {(detail.versions ?? []).map((v: any) => (
                    <div className="version-row" key={v.id}>
                      <span>
                        <b>v{v.version}</b> · {v.changeReason}
                      </span>
                      <span className="muted">{new Date(v.createdAt).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
