import { audit } from "../db/ledger.ts";
import { breakerFor } from "../health/circuitBreaker.ts";
import { SystemUnavailableError } from "../types.ts";
import type { SystemId } from "../types.ts";
import { simulate } from "./simulator.ts";

/**
 * The single choke point for every downstream interaction. It combines:
 *   1. the circuit breaker (fail fast when a system is already known-bad),
 *   2. the failure simulator (latency / outage / error injection), and
 *   3. an audit-log entry for full traceability.
 */
export async function callSystem<T>(
  system: SystemId,
  operation: string,
  fn: () => T | Promise<T>,
  opts: { correlationId?: string | null; actor?: string } = {},
): Promise<T> {
  const breaker = breakerFor(system);
  const correlationId = opts.correlationId ?? null;
  const actor = opts.actor ?? "steadypulse";

  if (!breaker.canAttempt()) {
    audit({
      actor,
      action: `call:${operation}`,
      entityType: "system",
      entityId: null,
      system,
      status: "error",
      correlationId,
      detail: { error: "circuit-open", message: "fail-fast: circuit is open" },
    });
    throw new SystemUnavailableError(system, `circuit open for ${operation}`);
  }

  try {
    const { value, latencyMs } = await simulate(system, operation, fn);
    breaker.onSuccess();
    audit({
      actor,
      action: `call:${operation}`,
      entityType: "system",
      entityId: null,
      system,
      status: "ok",
      correlationId,
      detail: { latencyMs },
    });
    return value;
  } catch (err) {
    breaker.onFailure();
    const message = err instanceof Error ? err.message : String(err);
    audit({
      actor,
      action: `call:${operation}`,
      entityType: "system",
      entityId: null,
      system,
      status: "error",
      correlationId,
      detail: { error: message },
    });
    throw err instanceof SystemUnavailableError
      ? err
      : new SystemUnavailableError(system, message);
  }
}
