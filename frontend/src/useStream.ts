import { useEffect, useRef } from "react";

type Handler = (type: string, payload: any) => void;

/**
 * Subscribes to the backend SSE stream and forwards every event to a handler.
 * Auto-reconnects if the connection drops.
 */
export function useStream(onEvent: Handler): void {
  const handlerRef = useRef(onEvent);
  handlerRef.current = onEvent;

  useEffect(() => {
    let es: EventSource | null = null;
    let stopped = false;

    const connect = () => {
      if (stopped) return;
      es = new EventSource("/api/stream");
      const types = [
        "health",
        "alert",
        "audit",
        "referral",
        "outbox",
        "system",
      ];
      for (const t of types) {
        es.addEventListener(t, (e) => {
          try {
            handlerRef.current(t, JSON.parse((e as MessageEvent).data));
          } catch {
            /* ignore */
          }
        });
      }
      es.onerror = () => {
        es?.close();
        if (!stopped) setTimeout(connect, 2000);
      };
    };
    connect();

    return () => {
      stopped = true;
      es?.close();
    };
  }, []);
}
