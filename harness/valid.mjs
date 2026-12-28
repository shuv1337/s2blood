// Checks answers against the original's own definitions, exactly as the web client decodes them.
//   As a library: wrong(tag, "ok" | "value" | "error" | "payload", json) -> "" or what is wrong
//   T3_CHECK=1 with any script that uses t3.mjs prints every answer the client would reject
import { readFileSync, readdirSync } from "node:fs"; import { dirname, join } from "node:path"; import { fileURLToPath } from "node:url";
const W = process.env.S2CODE_SOURCE ? null : readFileSync(join(dirname(fileURLToPath(import.meta.url)), "lab.env"), "utf8").match(/^W=(.*)$/m)[1], dist = `${W}/ref/app/apps/server/dist`;
const load = async (prefix, wants) => { for (const f of readdirSync(dist).filter((f) => f.startsWith(prefix) && f.endsWith(".mjs"))) if (wants(readFileSync(`${dist}/${f}`, "utf8"))) return import(`${dist}/${f}`); throw new Error(`no ${prefix}`); };
const fromSource = process.env.S2CODE_SOURCE ? await import("./s2blood/stock.mjs") : null;
const S = fromSource?.Schema ?? await load("Schema-", () => true);
export const C = fromSource?.contracts ?? await load("src-", (t) => t.includes("orchestration.subscribeThread"));
const named = (n) => Object.values(S).find((v) => typeof v === "function" && v.name === n) ?? Object.values(S).map((v) => v?.[n]).find((v) => typeof v === "function");
export const toCodecJson = fromSource?.Schema.toCodecJson ?? named("toCodecJson"), decode = fromSource?.Schema.decodeUnknownSync ?? named("decodeUnknownSync");
if (!toCodecJson || !decode) throw new Error("the Schema chunk changed: " + Object.values(S).map((v) => v?.name).filter(Boolean).slice(0, 400).join(" "));
export const methods = Object.values(C).find((v) => v?.requests instanceof Map && v.requests.has("orchestration.subscribeThread")).requests;
const made = new Map();
export function wrong(tag, what, json, maxChars = 700) {
  const m = methods.get(tag); if (!m) return `no method ${tag}`;
  const stream = m.successSchema?.success !== undefined && String(Object.keys(m.successSchema)[0]).includes("StreamSchema");
  const schema = what === "payload" ? m.payloadSchema : what === "error" ? (stream ? m.successSchema.error : m.errorSchema) : stream ? (what === "value" ? m.successSchema.success : undefined) : m.successSchema;
  if (!schema) return "";
  const key = `${tag} ${what}`; if (!made.has(key)) made.set(key, decode(toCodecJson(schema)));
  try { made.get(key)(json); return ""; } catch (e) { return String(e.message ?? e).slice(0, maxChars); }
}
