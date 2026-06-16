import cors from "cors";
import express from "express";
import { aiProvider, config, hasLlm } from "./config.ts";
import { seedAll } from "./data/seed.ts";
import { startHealthMonitor } from "./health/monitor.ts";
import { startOutboxProcessor } from "./orchestration/outbox.ts";
import { api } from "./routes/api.ts";
import { sseHandler } from "./routes/sse.ts";

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

app.get("/api/stream", sseHandler);
app.use("/api", api);

app.get("/", (_req, res) => {
  res.json({
    name: "SteadyPulse Orchestration Platform",
    status: "ok",
    ai: aiProvider,
    docs: "/api/summary",
  });
});

// Seed the ledger + downstream stores, then start background workers.
seedAll();
startHealthMonitor();
startOutboxProcessor();

app.listen(config.port, () => {
  console.log(
    `\n  SteadyPulse backend listening on http://localhost:${config.port}`,
  );
  console.log(
    `  AI mode: ${hasLlm ? aiProvider : "offline clinical rule-engine"}`,
  );
  console.log(`  SSE stream: http://localhost:${config.port}/api/stream\n`);
});
