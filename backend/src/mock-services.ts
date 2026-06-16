import http from "node:http";

interface ServiceConfig {
  id: string;
  name: string;
  port: number;
}

const SERVICE_CONFIGS: ServiceConfig[] = [
  { id: "athena", name: "Athena", port: 4001 },
  { id: "availity", name: "Availity", port: 4002 },
  { id: "pcoil", name: "PCOIL", port: 4003 },
  { id: "salesforce", name: "Salesforce", port: 4004 },
  { id: "mulesoft", name: "MuleSoft", port: 4005 },
];

const serviceStatus = new Map<string, "up" | "down">();

function log(service: string, level: "INFO" | "WARN" | "ERROR", message: string) {
  const ts = new Date().toISOString();
  const prefix = level === "ERROR" ? "DOWN" : level === "WARN" ? "DEGRADED" : "UP";
  console.log(`[${ts}] [${level}] [${service}] [${prefix}] ${message}`);
}

function startMockService(cfg: ServiceConfig) {
  serviceStatus.set(cfg.id, "up");

  const server = http.createServer((req, res) => {
    const status = serviceStatus.get(cfg.id)!;

    if (req.url === "/health") {
      if (status === "down") {
        setTimeout(() => {
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              status: "down",
              service: cfg.id,
              name: cfg.name,
              port: cfg.port,
              ts: new Date().toISOString(),
            }),
          );
        }, 2000 + Math.random() * 2000);
        return;
      }

      const latency = 10 + Math.round(Math.random() * 60);
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            status: "up",
            service: cfg.id,
            name: cfg.name,
            port: cfg.port,
            latency,
            ts: new Date().toISOString(),
          }),
        );
      }, latency);
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });

  server.listen(cfg.port, () => {
    log(cfg.name, "INFO", `Mock service started on http://localhost:${cfg.port}/health`);
  });

  scheduleFailures(cfg);
  return server;
}

function scheduleFailures(cfg: ServiceConfig) {
  const scheduleNext = () => {
    const upDuration = 20_000 + Math.random() * 40_000;

    setTimeout(() => {
      if (Math.random() < 0.35) {
        serviceStatus.set(cfg.id, "down");
        log(cfg.name, "ERROR", `SERVICE DOWN on port ${cfg.port} — connection timeout / unreachable`);

        const downDuration = 10_000 + Math.random() * 15_000;
        setTimeout(() => {
          serviceStatus.set(cfg.id, "up");
          log(cfg.name, "INFO", `SERVICE RECOVERED on port ${cfg.port} — health check passing`);
          scheduleNext();
        }, downDuration);
      } else {
        scheduleNext();
      }
    }, upDuration);
  };

  scheduleNext();
}

console.log("\n====================================================");
console.log("  SteadyPulse Mock Services — 5 Healthcare Systems  ");
console.log("====================================================\n");
console.log("  Athena     → http://localhost:4001/health");
console.log("  Availity   → http://localhost:4002/health");
console.log("  PCOIL      → http://localhost:4003/health");
console.log("  Salesforce → http://localhost:4004/health");
console.log("  MuleSoft   → http://localhost:4005/health");
console.log("\n  Services will randomly go DOWN and RECOVER to");
console.log("  simulate real-world outages. Watch the logs!\n");
console.log("====================================================\n");

for (const cfg of SERVICE_CONFIGS) {
  startMockService(cfg);
}
