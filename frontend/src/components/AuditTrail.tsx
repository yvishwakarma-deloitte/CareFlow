import { useEffect, useState } from "react";
import { api } from "../api.ts";

export function AuditTrail({ tick }: { tick: number }) {
  const [rows, setRows] = useState<any[]>([]);

  useEffect(() => {
    api
      .audit(80)
      .then((r: any) => setRows(r.audit ?? []))
      .catch(() => {});
  }, [tick]);

  return (
    <div className="panel">
      <h2>
        Audit Trail <span className="count">{rows.length}</span>
      </h2>
      <div className="sub">
        Every state change is recorded with an actor, system and correlation id —
        nothing is silently lost or overwritten.
      </div>
      <div className="scroll" style={{ maxHeight: 320 }}>
        {rows.map((a) => (
          <div className="feed-item" key={a.id}>
            <span className="tag">{a.action}</span>
            <div style={{ flex: 1 }}>
              <span className="muted">{a.actor}</span>
              {a.entityId ? <> · {a.entityId}</> : null}
              {a.system ? <> · {a.system}</> : null}
            </div>
            <span className="when">{new Date(a.ts).toLocaleTimeString()}</span>
          </div>
        ))}
        {rows.length === 0 && <div className="empty">No audit entries yet.</div>}
      </div>
    </div>
  );
}
