import { EventEmitter } from "node:events";

/**
 * Central in-process event bus. Everything interesting that happens in the
 * platform (health changes, alerts, audit entries, referral progress, outbox
 * activity) is published here, and the SSE endpoint fans it out to the UI in
 * real time.
 */
export type CareFlowEvent =
  | { type: "health"; payload: unknown }
  | { type: "alert"; payload: unknown }
  | { type: "audit"; payload: unknown }
  | { type: "referral"; payload: unknown }
  | { type: "outbox"; payload: unknown }
  | { type: "system"; payload: unknown };

class CareFlowBus extends EventEmitter {
  emitEvent(event: CareFlowEvent): void {
    this.emit("event", event);
  }

  onEvent(listener: (event: CareFlowEvent) => void): () => void {
    this.on("event", listener);
    return () => this.off("event", listener);
  }
}

export const bus = new CareFlowBus();
// The SSE endpoint can have many concurrent listeners; lift the default cap.
bus.setMaxListeners(0);
