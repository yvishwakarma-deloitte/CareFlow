export interface FeedEntry {
  id: string;
  kind: "alert" | "audit";
  ts: string;
  severity?: "info" | "warning" | "critical";
  label: string;
  message: string;
  status?: string;
}

function timeAgo(ts: string): string {
  const d = Date.now() - new Date(ts).getTime();
  if (d < 1000) return "now";
  if (d < 60000) return `${Math.floor(d / 1000)}s`;
  if (d < 3600000) return `${Math.floor(d / 60000)}m`;
  return new Date(ts).toLocaleTimeString();
}

export function ActivityFeed({ entries }: { entries: FeedEntry[] }) {
  return (
    <div className="panel">
      <h2>
        Live Activity & Alerts <span className="count">{entries.length}</span>
      </h2>
      <div className="feed">
        {entries.length === 0 && <div className="empty">Listening for events…</div>}
        {entries.map((e) => (
          <div
            key={e.id}
            className={`feed-item ${e.severity ? `sev-${e.severity}` : ""} ${
              Date.now() - new Date(e.ts).getTime() < 1500 ? "flash" : ""
            }`}
          >
            <span className="tag">{e.label}</span>
            <div style={{ flex: 1 }}>{e.message}</div>
            <span className="when">{timeAgo(e.ts)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
