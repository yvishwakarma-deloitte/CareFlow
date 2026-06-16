import type { OutboxItem } from "../api.ts";

export function OutboxPanel({
  items,
  stats,
}: {
  items: OutboxItem[];
  stats: Record<string, number>;
}) {
  return (
    <div className="panel">
      <h2>
        Durable Outbox (write-behind queue)
        <span className="count">
          {(stats.pending ?? 0) + (stats.processing ?? 0)} in flight
        </span>
      </h2>
      <div className="summary" style={{ marginBottom: 12 }}>
        {["pending", "processing", "done", "failed"].map((k) => (
          <div className="stat" key={k}>
            <div className="v">{stats[k] ?? 0}</div>
            <div className="k">{k}</div>
          </div>
        ))}
      </div>
      <div className="scroll">
        {items.length === 0 && <div className="empty">Queue is empty.</div>}
        {items.map((it) => (
          <div className="outbox-row" key={it.id}>
            <span className="mono">{it.referralId ?? it.operation}</span>
            <span className={`status-pill st-${it.status === "done" ? "completed" : it.status === "failed" ? "failed" : "queued"}`}>
              {it.status}
            </span>
            <span className="muted">
              {it.attempts} tries
              {it.lastError ? ` · ${it.lastError.slice(0, 40)}` : ""}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
