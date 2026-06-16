import { config, MOCK_SERVICE_PORTS } from "../config.ts";
import { SYSTEMS } from "../connectors/simulator.ts";
import {
  createAlert,
  recordHealthCheck,
  recentHealthHistory,
  resolveAlertsForSystem,
} from "../db/ledger.ts";
import { bus } from "../events/bus.ts";
import { expediteAndDrain } from "../orchestration/outbox.ts";
import { breakerFor } from "./circuitBreaker.ts";
import type { HealthSnapshot, SystemId, SystemStatus } from "../types.ts";

const snapshots = new Map<SystemId, HealthSnapshot>();
let timer: NodeJS.Timeout | null = null;

function log(
  level: "INFO" | "WARN" | "ERROR",
  system: string,
  message: string,
) {
  const ts = new Date().toISOString();
  console.log(`[${ts}] [MONITOR] [${level}] [${system}] ${message}`);
}

function deriveStatus(
  id: SystemId,
  probeOk: boolean,
): SystemStatus {
  if (!probeOk) return "down";
  const breaker = breakerFor(id).snapshot();
  if (breaker.state === "open") return "down";
  if (breaker.successRatio < 0.6) return "degraded";
  return "up";
}

async function probeService(
  id: SystemId,
): Promise<{ ok: boolean; latencyMs: number; error: string | null }> {
  const port = MOCK_SERVICE_PORTS[id];
  if (!port) return { ok: false, latencyMs: 0, error: "no port configured" };

  const url = `http://localhost:${port}/health`;
  const start = Date.now();

  try {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      config.healthProbeTimeoutMs,
    );

    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);

    const latencyMs = Date.now() - start;

    if (res.status === 200) {
      return { ok: true, latencyMs, error: null };
    }
    return {
      ok: false,
      latencyMs,
      error: `HTTP ${res.status} from ${id}`,
    };
  } catch (err: any) {
    const latencyMs = Date.now() - start;
    const isTimeout = err.name === "AbortError";
    const isConnRefused =
      err.cause?.code === "ECONNREFUSED" || err.code === "ECONNREFUSED";

    return {
      ok: false,
      latencyMs,
      error: isTimeout
        ? `probe timeout (>${config.healthProbeTimeoutMs}ms)`
        : isConnRefused
          ? `connection refused on port ${port}`
          : err.message ?? "unknown error",
    };
  }
}

async function probe(id: SystemId): Promise<void> {
  const result = await probeService(id);
  const breaker = breakerFor(id).snapshot();
  const status = deriveStatus(id, result.ok);

  if (result.ok) {
    breakerFor(id).onSuccess();
  } else {
    breakerFor(id).onFailure();
  }

  const prev = snapshots.get(id);
  const snapshot: HealthSnapshot = {
    system: id,
    name: SYSTEMS[id].name,
    status,
    circuit: breaker.state,
    latencyMs: result.ok ? result.latencyMs : null,
    lastCheckedAt: new Date().toISOString(),
    lastError: result.error,
    successRatio: breaker.successRatio,
    consecutiveFailures: breaker.consecutiveFailures,
  };
  snapshots.set(id, snapshot);
  recordHealthCheck(id, status, result.ok ? result.latencyMs : null, result.error);

  if (!prev || prev.status !== status) {
    handleTransition(id, prev?.status ?? "up", status);
  }

  bus.emitEvent({ type: "health", payload: snapshot });
}

function handleTransition(
  id: SystemId,
  from: SystemStatus,
  to: SystemStatus,
): void {
  const name = SYSTEMS[id].name;
  const port = MOCK_SERVICE_PORTS[id];

  if (to === "down") {
    log("ERROR", name, `SERVICE DOWN (port ${port}) — alerts triggered, dependent work will be queued`);
    createAlert({
      severity: "critical",
      system: id,
      type: "outage",
      message: `${name} is DOWN (port ${port}). New work that depends on ${name} will be queued and auto-replayed on recovery.`,
    });
    notifyDependents(id);
  } else if (to === "degraded") {
    log("WARN", name, `SERVICE DEGRADED (port ${port}) — high latency / intermittent errors`);
    createAlert({
      severity: "warning",
      system: id,
      type: "degraded",
      message: `${name} is DEGRADED (high latency / intermittent errors). Submissions may be slow or retried.`,
    });
  } else if (to === "up" && from !== "up") {
    log("INFO", name, `SERVICE RECOVERED (port ${port}) — health checks passing, draining queued work`);
    resolveAlertsForSystem(id, `${name} has recovered and is healthy again.`);
    expediteAndDrain();
  }
}

function notifyDependents(downSystem: SystemId): void {
  for (const sys of Object.values(SYSTEMS)) {
    if (sys.dependsOn.includes(downSystem)) {
      log("WARN", sys.name, `Cascade risk — depends on ${SYSTEMS[downSystem].name} which is DOWN`);
      createAlert({
        severity: "warning",
        system: sys.id,
        type: "cascade-risk",
        message: `${sys.name} depends on ${SYSTEMS[downSystem].name}, which is down — ${sys.name} calls may fail.`,
      });
    }
  }
}

export function currentHealth(): HealthSnapshot[] {
  return (Object.keys(SYSTEMS) as SystemId[]).map(
    (id) =>
      snapshots.get(id) ?? {
        system: id,
        name: SYSTEMS[id].name,
        status: "up" as SystemStatus,
        circuit: "closed" as const,
        latencyMs: null,
        lastCheckedAt: new Date(0).toISOString(),
        lastError: null,
        successRatio: 1,
        consecutiveFailures: 0,
      },
  );
}

export function healthFor(id: SystemId): HealthSnapshot {
  return currentHealth().find((h) => h.system === id)!;
}

export function healthWithHistory() {
  return currentHealth().map((h) => ({
    ...h,
    role: SYSTEMS[h.system].role,
    dependsOn: SYSTEMS[h.system].dependsOn,
    history: recentHealthHistory(h.system, 30),
    port: MOCK_SERVICE_PORTS[h.system],
  }));
}

export function startHealthMonitor(): void {
  if (timer) return;

  log("INFO", "ALL", "Health monitor started — probing mock services on ports 4001–4005");

  const tick = () => {
    for (const id of Object.keys(SYSTEMS) as SystemId[]) {
      void probe(id);
    }
  };
  tick();
  timer = setInterval(tick, config.healthPollIntervalMs);
}

export function stopHealthMonitor(): void {
  if (timer) clearInterval(timer);
  timer = null;
  log("INFO", "ALL", "Health monitor stopped");
}
