/* Optional AI that reads messy plain-language answers.
   Yarrow works fully without it: the rules in public/engine.js always run first,
   and anything stated explicitly in the person's words always wins over the AI.

   Configure with environment variables:
     AI_PROVIDER = none | anthropic | openai | openai-compatible
     AI_API_KEY  = provider key (not needed for most local servers)
     AI_MODEL    = model name, e.g. claude-haiku-5-5, gpt-4o-mini, llama3.1:8b
     AI_BASE_URL = for openai-compatible servers (Ollama, vLLM, LM Studio, Together, Fireworks...),
                   e.g. http://localhost:11434/v1
     AI_TIMEOUT_MS = default 8000
*/
import { ALL_STATUSES, parseISO } from "../public/engine.js";

const PROVIDER = (process.env.AI_PROVIDER || "none").toLowerCase();
const KEY = process.env.AI_API_KEY || "";
const MODEL = process.env.AI_MODEL || "";
const BASE = (process.env.AI_BASE_URL || "").replace(/\/+$/, "");
const TIMEOUT = Number(process.env.AI_TIMEOUT_MS || 8000);

export function aiEnabled() {
  if (PROVIDER === "anthropic") return !!(KEY && MODEL);
  if (PROVIDER === "openai") return !!(KEY && MODEL);
  if (PROVIDER === "openai-compatible") return !!(BASE && MODEL);
  return false;
}
export function aiLabel() { return aiEnabled() ? `${PROVIDER}:${MODEL}` : "rules-only"; }

const prompt = text => `A person described their U.S. work authorization in their own words. Extract structured facts.
Reply with only a JSON object:
{"choice":"clear"|"needs"|"permit"|"unsure"|"","status":one of ${JSON.stringify(ALL_STATUSES)} or "","until":"YYYY-MM-DD" or "","firstH1b":"YYYY-MM-DD" or "","i140":"yes"|"no"|"","location":"in_us"|"outside_us"}
Rules: "clear" = they will never need an employer to file or sign anything (do not record why). "needs" = an employer-filed status. "permit" = a work permit they renew themselves.
Month-only end dates use the last day of the month; month-only start dates use the first day.
Never infer or record citizenship, nationality or country of origin, except choosing between "TN (Canada)" and "TN (Mexico)" when they said so.
If something isn't stated, use "".
Their words: """${text}"""`;

function firstJson(s) {
  if (!s) return null;
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

async function callModel(text) {
  const signal = AbortSignal.timeout(TIMEOUT);
  if (PROVIDER === "anthropic") {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal,
      headers: { "content-type": "application/json", "x-api-key": KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 300, messages: [{ role: "user", content: prompt(text) }] })
    });
    if (!r.ok) throw new Error(`anthropic ${r.status}`);
    const j = await r.json();
    return firstJson((j.content || []).map(c => c.text || "").join(""));
  }
  const base = PROVIDER === "openai" ? "https://api.openai.com/v1" : BASE;
  const body = { model: MODEL, temperature: 0, messages: [{ role: "user", content: prompt(text) }] };
  if (process.env.AI_JSON_MODE !== "0") body.response_format = { type: "json_object" };
  const r = await fetch(`${base}/chat/completions`, {
    method: "POST", signal,
    headers: { "content-type": "application/json", ...(KEY ? { authorization: `Bearer ${KEY}` } : {}) },
    body: JSON.stringify(body)
  });
  if (!r.ok) throw new Error(`model ${r.status}`);
  const j = await r.json();
  return firstJson(j.choices?.[0]?.message?.content || "");
}

/* Merge: the AI only fills gaps the rules left empty. */
export async function understandWithAI(text, local) {
  if (!aiEnabled()) return { ...local, how: "rules" };
  let raw;
  try { raw = await callModel(text); } catch { return { ...local, how: "rules" }; }
  if (!raw || typeof raw !== "object") return { ...local, how: "rules" };
  const okDate = s => (typeof s === "string" && parseISO(s)) ? s : "";
  const res = {
    choice: ["clear", "needs", "permit", "unsure"].includes(raw.choice) ? raw.choice : "",
    status: ALL_STATUSES.includes(raw.status) ? raw.status : "",
    until: okDate(raw.until), firstH1b: okDate(raw.firstH1b),
    i140: ["yes", "no"].includes(raw.i140) ? raw.i140 : "",
    location: raw.location === "outside_us" ? "outside_us" : "in_us"
  };
  const out = { ...res };
  if (local.choice) { out.choice = local.choice; out.status = local.status || res.status; }
  if (local.status) out.status = local.status;
  for (const k of ["until", "firstH1b", "i140"]) if (local[k]) out[k] = local[k];
  if (local.location === "outside_us") out.location = "outside_us";
  if (out.choice === "clear") out.status = "";
  if (!out.choice && out.status) out.choice = ["F-1 OPT", "F-1 STEM OPT", "H-4 EAD", "Green card pending (work permit)", "Other EAD"].includes(out.status) ? "permit" : "needs";
  return { ...out, evidence: local.evidence || {}, how: "ai" };
}
