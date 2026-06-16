import { config } from "../config.ts";
import {
  audit,
  dueOutboxItems,
  enqueueOutbox,
  expediteAllOutbox,
  updateOutbox,
} from "../db/ledger.ts";
import { nowIso } from "../db/database.ts";
import { runReferralSaga } from "./referralSaga.ts";
import type { OutboxItem } from "../types.ts";

/**
 * The write-behind processor. Every submission is durably written to the
 * `outbox` first, then this loop drains it. If a downstream is unavailable the
 * saga returns "queued" and we simply reschedule with backoff — the work is
 * never lost, and it auto-completes the instant the system recovers. This is
 * what eliminates "silent failures discovered hours later".
 */
let timer: NodeJS.Timeout | null = null;
let draining = false;

function backoffMs(attempts: number): number {
  return Math.min(12_000, 1500 * 2 ** Math.min(attempts, 3));
}

export function enqueueReferralSubmission(
  referralId: string,
  correlationId: string,
): OutboxItem {
  return enqueueOutbox({
    targetSystem: "mulesoft",
    operation: "process-referral",
    payload: { referralId, correlationId },
    correlationId,
    referralId,
  });
}

async function processItem(item: OutboxItem): Promise<void> {
  if (item.operation !== "process-referral") {
    updateOutbox(item.id, { status: "done" });
    return;
  }
  const { referralId, correlationId } = item.payload as {
    referralId: string;
    correlationId: string;
  };

  updateOutbox(item.id, { status: "processing", attempts: item.attempts + 1 });
  const outcome = await runReferralSaga(referralId, correlationId);

  if (outcome.result === "queued") {
    const next = new Date(Date.now() + backoffMs(item.attempts)).toISOString();
    updateOutbox(item.id, {
      status: "pending",
      lastError: `waiting on ${outcome.system}: ${outcome.reason}`,
      nextAttemptAt: next,
    });
    return;
  }

  if (outcome.result === "failed") {
    if (item.attempts + 1 >= item.maxAttempts) {
      updateOutbox(item.id, { status: "failed", lastError: outcome.reason });
    } else {
      const next = new Date(
        Date.now() + backoffMs(item.attempts),
      ).toISOString();
      updateOutbox(item.id, {
        status: "pending",
        lastError: outcome.reason,
        nextAttemptAt: next,
      });
    }
    return;
  }

  // completed or denied — both are terminal "successfully processed" states.
  updateOutbox(item.id, { status: "done", lastError: null });
  audit({
    actor: "outbox",
    action: "drained",
    entityType: "referral",
    entityId: referralId,
    system: "steadypulse",
    status: "ok",
    correlationId,
    detail: { outcome: outcome.result },
  });
}

export async function drainOnce(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    const items = dueOutboxItems();
    for (const item of items) {
      try {
        await processItem(item);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        updateOutbox(item.id, {
          status: "pending",
          lastError: reason,
          nextAttemptAt: new Date(Date.now() + 5000).toISOString(),
        });
      }
    }
  } finally {
    draining = false;
  }
}

export function startOutboxProcessor(): void {
  if (timer) return;
  timer = setInterval(() => void drainOnce(), config.outboxIntervalMs);
}

export function stopOutboxProcessor(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

/** Kick the processor immediately (used right after a submission). */
export function kickOutbox(): void {
  void drainOnce();
}

/**
 * Called when a downstream recovers: fast-forward all queued work so it
 * auto-completes immediately instead of waiting out exponential backoff.
 */
export function expediteAndDrain(): void {
  const moved = expediteAllOutbox();
  if (moved > 0) void drainOnce();
}
