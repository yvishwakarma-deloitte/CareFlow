import type { CircuitState, SystemId } from "../types.ts";

/**
 * A classic circuit breaker per downstream system. After N consecutive
 * failures the circuit "opens" and we fail fast (instead of hammering a dead
 * system and making latency worse). After a cooldown it goes "half-open" and
 * lets a single trial call through; success closes it again.
 */
export interface BreakerSnapshot {
  state: CircuitState;
  consecutiveFailures: number;
  successRatio: number;
  openedAt: number | null;
}

const FAILURE_THRESHOLD = 3;
const COOLDOWN_MS = 8000;
const WINDOW = 20;

class CircuitBreaker {
  private state: CircuitState = "closed";
  private consecutiveFailures = 0;
  private openedAt: number | null = null;
  private window: boolean[] = [];

  canAttempt(): boolean {
    if (this.state === "closed") return true;
    if (this.state === "open") {
      if (this.openedAt && Date.now() - this.openedAt >= COOLDOWN_MS) {
        this.state = "half-open";
        return true;
      }
      return false;
    }
    // half-open: allow a single trial.
    return true;
  }

  onSuccess(): void {
    this.consecutiveFailures = 0;
    this.state = "closed";
    this.openedAt = null;
    this.push(true);
  }

  onFailure(): void {
    this.consecutiveFailures += 1;
    this.push(false);
    if (this.consecutiveFailures >= FAILURE_THRESHOLD) {
      this.state = "open";
      this.openedAt = Date.now();
    }
  }

  private push(ok: boolean): void {
    this.window.push(ok);
    if (this.window.length > WINDOW) this.window.shift();
  }

  snapshot(): BreakerSnapshot {
    const successes = this.window.filter(Boolean).length;
    const ratio = this.window.length ? successes / this.window.length : 1;
    return {
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      successRatio: Number(ratio.toFixed(2)),
      openedAt: this.openedAt,
    };
  }
}

const breakers = new Map<SystemId, CircuitBreaker>();

export function breakerFor(id: SystemId): CircuitBreaker {
  let b = breakers.get(id);
  if (!b) {
    b = new CircuitBreaker();
    breakers.set(id, b);
  }
  return b;
}
