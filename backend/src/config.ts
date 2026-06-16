import process from "node:process";

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const config = {
  port: num("PORT", 4000),
  dbPath: process.env.STEADYPULSE_DB ?? process.env.CAREFLOW_DB ?? "./steadypulse.db",
  healthPollIntervalMs: num("HEALTH_POLL_INTERVAL_MS", 5000),
  healthProbeTimeoutMs: num("HEALTH_PROBE_TIMEOUT_MS", 4000),
  outboxIntervalMs: num("OUTBOX_INTERVAL_MS", 3000),
  geminiApiKey: (process.env.GEMINI_API_KEY ?? "").trim(),
  geminiModel: process.env.GEMINI_MODEL ?? "gemini-1.5-flash",
  openAiApiKey: (process.env.OPENAI_API_KEY ?? "").trim(),
  openAiModel: process.env.OPENAI_MODEL ?? "gpt-4o-mini",
} as const;

export const MOCK_SERVICE_PORTS: Record<string, number> = {
  athena: num("ATHENA_PORT", 4001),
  availity: num("AVAILITY_PORT", 4002),
  pcoil: num("PCOIL_PORT", 4003),
  salesforce: num("SALESFORCE_PORT", 4004),
  mulesoft: num("MULESOFT_PORT", 4005),
};

/** Which AI backend is active for suggestions. */
export const aiProvider: "gemini" | "openai" | "rule-engine" =
  config.geminiApiKey.length > 0
    ? "gemini"
    : config.openAiApiKey.length > 0
      ? "openai"
      : "rule-engine";

export const hasLlm = aiProvider !== "rule-engine";
