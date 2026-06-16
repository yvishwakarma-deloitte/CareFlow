import type { HealthSystem } from "../api.ts";

const STATUS_COLOR: Record<string, string> = {
  up: "var(--up)",
  degraded: "var(--degraded)",
  down: "var(--down)",
};

const STATUS_LABEL: Record<string, string> = {
  up: "UP",
  degraded: "DEGRADED",
  down: "DOWN",
};

function Spark({ history }: { history: HealthSystem["history"] }) {
  const items = history.slice(-24);
  const max = Math.max(60, ...items.map((h) => h.latencyMs ?? 0));
  return (
    <div className="spark" title="recent probe latency">
      {items.map((h, i) => (
        <span
          key={i}
          style={{
            height: `${Math.max(8, ((h.latencyMs ?? 4) / max) * 100)}%`,
            background:
              h.status === "down"
                ? "var(--down)"
                : h.status === "degraded"
                  ? "var(--degraded)"
                  : "var(--accent)",
            opacity: h.status === "down" ? 0.5 : 1,
          }}
        />
      ))}
      {items.length === 0 && <span style={{ height: "8%", background: "var(--border)" }} />}
    </div>
  );
}

export function SystemBoard({ systems }: { systems: HealthSystem[] }) {
  return (
    <div className="panel">
      <h2>
        Live System Health <span className="count">{systems.length} systems</span>
      </h2>
      <div className="sub">
        Auto-monitoring mock services on ports 4001–4005. Status is detected
        automatically via HTTP health probes every 5 seconds.
      </div>
      <div className="systems">
        {systems.map((s) => (
          <div className="sys-card" key={s.system}>
            <div
              className={`pulse dot-${s.status}`}
              title={s.status}
              style={{ background: STATUS_COLOR[s.status] }}
            />
            <div className="name">{s.name}</div>
            <div className="role">{s.role}</div>
            <Spark history={s.history} />
            <div className="sys-meta">
              <span>
                latency <b>{s.latencyMs != null ? `${s.latencyMs}ms` : "—"}</b>
              </span>
              <span>
                circuit <b>{s.circuit}</b>
              </span>
              <span>
                ok <b>{Math.round(s.successRatio * 100)}%</b>
              </span>
            </div>
            {s.dependsOn.length > 0 && (
              <div className="muted" style={{ fontSize: 11, marginBottom: 8 }}>
                depends on: {s.dependsOn.join(", ")}
              </div>
            )}
            <div className="status-badge-row">
              <span
                className={`status-badge status-${s.status}`}
                style={{ background: STATUS_COLOR[s.status] }}
              >
                {STATUS_LABEL[s.status] ?? "UNKNOWN"}
              </span>
              {(s as any).port && (
                <span className="port-label">port {(s as any).port}</span>
              )}
              {s.lastError && (
                <span className="error-hint" title={s.lastError}>
                  {s.lastError.length > 40
                    ? s.lastError.slice(0, 40) + "…"
                    : s.lastError}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
