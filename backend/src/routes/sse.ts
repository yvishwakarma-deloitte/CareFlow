import type { Request, Response } from "express";
import { bus } from "../events/bus.ts";

/**
 * Server-Sent Events endpoint. The dashboard subscribes here once and receives
 * every health change, alert, audit entry, referral update and outbox event in
 * real time — this is what makes the monitoring "live".
 */
export function sseHandler(req: Request, res: Response): void {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.write(`event: hello\ndata: {"ok":true}\n\n`);

  const unsubscribe = bus.onEvent((event) => {
    res.write(`event: ${event.type}\n`);
    res.write(`data: ${JSON.stringify(event.payload)}\n\n`);
  });

  const keepAlive = setInterval(() => res.write(`: ping\n\n`), 15000);

  req.on("close", () => {
    clearInterval(keepAlive);
    unsubscribe();
    res.end();
  });
}
