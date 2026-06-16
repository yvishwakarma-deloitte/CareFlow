interface Op {
  action: string;
  label: string;
  blocking: { name: string }[];
  degraded: { name: string }[];
  message: string;
}

export function ReadinessPanel({ operations }: { operations: Op[] }) {
  return (
    <div className="panel">
      <h2>Operation Readiness (pre-flight)</h2>
      <div className="sub">
        Before staff begin a task, SteadyPulse checks every downstream it
        depends on — so they're warned <em>before</em> creating work that would
        fail.
      </div>
      <div className="readiness">
        {operations.map((op) => {
          const isDown = op.blocking.length > 0;
          const isDegraded = !isDown && op.degraded.length > 0;
          const cls = isDown ? "block" : isDegraded ? "warn" : "ok";
          return (
            <div className={`ready-item ${cls}`} key={op.action}>
              <div className="op">{op.label}</div>
              <div className="rs">
                {isDown ? (
                  <span className="op-status op-down">
                    DOWN — {op.blocking.map((b) => b.name).join(", ")}
                  </span>
                ) : isDegraded ? (
                  <span className="op-status op-degraded">
                    DEGRADED — {op.degraded.map((d) => d.name).join(", ")}
                  </span>
                ) : (
                  <span className="op-status op-up">UP</span>
                )}
              </div>
            </div>
          );
        })}
        {operations.length === 0 && <div className="empty">Checking…</div>}
      </div>
    </div>
  );
}
