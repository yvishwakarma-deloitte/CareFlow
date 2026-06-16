import { aiProvider, config, hasLlm } from "../config.ts";

/**
 * LLM provider abstraction. Prefers Google Gemini, falls back to OpenAI, and if
 * neither key is configured callers use the deterministic clinical rule engine
 * so the whole app works fully offline. Uses the built-in fetch — no SDKs.
 */
export const llmAvailable = hasLlm;
export const activeProvider = aiProvider;

async function callGemini(system: string, user: string): Promise<unknown | null> {
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.geminiModel}:generateContent?key=${config.geminiApiKey}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text: user }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
        },
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function callOpenAi(system: string, user: string): Promise<unknown | null> {
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.openAiApiKey}`,
      },
      body: JSON.stringify({
        model: config.openAiModel,
        temperature: 0.2,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) return null;
    return JSON.parse(content);
  } catch {
    return null;
  }
}

export async function chatJson(
  system: string,
  user: string,
): Promise<unknown | null> {
  if (aiProvider === "gemini") return callGemini(system, user);
  if (aiProvider === "openai") return callOpenAi(system, user);
  return null;
}
