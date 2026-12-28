// Writes src/payload_data.blood: what every method takes, from the original's own definitions.
//   S2CODE_SOURCE=/path/to/s2code node harness/gen-payload.mjs  (with matching deps)
//   The notation is described in src/payload.blood.
import { writeFileSync } from "node:fs"; import { dirname, join } from "node:path"; import { fileURLToPath } from "node:url";
import { methods, toCodecJson, decode, C } from "./valid.mjs";
const here = dirname(fileURLToPath(import.meta.url));
const String_ = { _tag: "String" }, J = JSON.stringify, clean = (s) => { if (/[\t\n]/.test(s)) throw new Error("tab in " + J(s)); return s; };
const lines = [], byText = new Map(), byAst = new Map(), ref = (n) => `\u0001${n}\u0002`;
const put = (text) => { if (!byText.has(text)) { byText.set(text, lines.length); lines.push(text); } return byText.get(text); };
const bare = (a, more = {}) => Object.assign(Object.create(Object.getPrototypeOf(a)), a, { encoding: undefined, checks: undefined, context: undefined, ...more });
const failure = (a, input) => { try { decode(((x) => ({ ast: x }))(a))(input); } catch (e) { return e.message; } return ""; };
const expected = (a) => failure(bare(a), Symbol()).replace(/^Expected /, "");
// Checks the original wrote as functions, by where they are.
const OWN = [[/speechProjectCustomWords$|speechCustomWords$/, "words"], [/mcpServers.*\{k\}$/, "reserved"], [/DeviceHosts$|deviceHosts$/, "hosts"], [/deviceHosts\[\]\.id$/, "local"], [/easDeviceHosts\[\]$/, "idle"], [/\.baseUrl$/, "base"], [/\.runAt$/, "runat"], [/replayKey|coalesceKey/, "template"],
  [/accessibility/, "tree"], [/^terminal\.write$/, "write"], [/viewport/, "area"], [/colors$/, "colors"], [/records$/, "contexts"], [/records~$/, "size"], [/\|11\.payload$/, "json"], [/\|2$/, "lines"], [/\|5$/, "indexes"], [/citation$/, "citation"], [/\.tag$/, "tag"], [/limitRecovery/, "recovery"], [/\.kind\|0$/, "kind"], [/^orchestration\.getTurnDiff$/, "turns"]];
OWN.push([/\.modelAliases\[\]\.description~$/, "aliashint"], [/\.modelAliases$/, "aliases"],
  [/^assets\.persistChatAttachments\.attachments$/, "uploads"]);
const check = (c, path) => {
  if (c._tag === "FilterGroup") return c.checks.flatMap((d) => check(d, path));
  const e = c.annotations?.expected; let m;
  if (!e) { const own = OWN.find(([p]) => p.test(path)); if (!own) throw new Error("unknown check at " + path); return [clean(own[1] === "kind" ? `@kind ${lines.filter((l) => /^L\t"/.test(l)).map((l) => JSON.parse(l.slice(2))).filter((x) => c.run(x, String_, {})).join(" ")}` : `@${own[1]}`)]; }
  const say = (kind) => [clean(`${kind}|${e}`)];
  if (e === "a string with no leading or trailing whitespace") return say("q");
  if (e === "a policy with either `remote` or its own `settings` and `limits`, not both") return say("r");
  if (e === "a non-blank string") return say(/trimAscii/.test(String(c.run)) ? "N" : "n"); if (e === "an integer") return say("i"); if (e === "a finite number") return say("f"); if (e === "an array without holes") return [];
  if ((m = /^a value with a length of at (least|most) (\d+)$/.exec(e))) return say((m[1] === "least" ? "m" : "M") + m[2]);
  if ((m = /^a value with at most (\d+) entries$/.exec(e))) return say("M" + m[1]);
  if ((m = /^a value between (-?\d+) and (-?\d+)$/.exec(e))) return say(`b${m[1]}..${m[2]}`);
  if ((m = /^a value (greater than or equal to|greater than|less than or equal to|less than) (-?\d+)$/.exec(e))) return say({ "greater than or equal to": "g", "greater than": "G", "less than or equal to": "l", "less than": "L" }[m[1]] + m[2]);
  if (e === "an https URL") return say("p(?i)^\\s*https://[^\\s/]+");
  if (e === "a UUID") return say("p(?i)^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|0{8}-0{4}-0{4}-0{4}-0{12}|f{8}-f{4}-f{4}-f{4}-f{12})$");
  if ((m = /^a string matching the RegExp (.*)$/s.exec(e))) {
    // No look-ahead on the other side: what it forbids becomes a check of its own.
    let re = m[1].replaceAll("\\/", "/").replaceAll("\\u200c", "\\x{200c}").replaceAll("\\u200d", "\\x{200d}"), out = [], not, any = c.annotations.arbitraryConstraint?.patterns?.[0]?.flags?.includes("i") ? "(?i)" : "";
    if ((not = /^\^\(\?!(\(\?:[^)]*\)\$)\)/.exec(re))) { out.push(`x${any}^${not[1]}|${e}`); re = "^" + re.slice(not[0].length); }
    if (re !== "^") out.push(`p${any}${re}|${e}`);
    return out.map(clean);
  }
  throw new Error("unknown check " + e);
};
// Source codecs have readable TypeScript names. Keep the bundled lab codecs below
// so the original distribution can still be used as a separate reference.
const normalized = (fn) => String(fn).replace(/\s+/g, "");
const passthrough = (fn) => ["e=>e", "a=>a"].includes(normalized(fn));
const defaultStep = (a) => {
  const got = decode({ ast: bare(anObject, { propertySignatures: [{ name: "x", type: a }], indexSignatures: [] }) })({}).x;
  return `d${J(got)}`;
};
const op = (l, a, path) => {
  const g = l.transformation.decode, f = String(g?.transform ?? g);
  if (g?._tag === "Passthrough" || (l.transformation._tag === "Middleware" && passthrough(f))) return "=";
  if (process.env.S2CODE_SOURCE) {
    const source = normalized(f);
    if (source === "(value)=>Effect.succeed(trim(value))" || source === "self=>self.trim()") return "t";
    if (source === "(value)=>Effect.succeed(trimAsciiWhitespace(value))") return "T";
    if (source === "()=>undefined" || source === "()=>Option.some(t)") return "u";
    if (source.includes("instanceId:raw.instanceId??raw.provider")) return "m";
    if (source.includes("Option.isSome(decodeValue(raw.value))")) return "?";
    if (source === "input=>Option_.isSome(input)?Effect.succeed(input):fallback") return defaultStep(a);
    if (source === "i=>Duration_.millis(i)" || source === "(values)=>values.filter((value)=>value!==undefined)") return "=";
    if (source.startsWith("({secret,...variable})=>")) return "s";
    if (source.startsWith("({childThreadId})=>")) return "c";
    if (source === "()=>to") return `v${J(a.literal)}`;
    if (source === '()=>({kind:"background_task"})') return 'v{"kind":"background_task"}';
  }
  if (/trimUnescapedCli/.test(f)) return "e"; if (/trimAsciiWhitespace\(e\)/.test(f)) return "T"; if (/=>_\(trim\(e\)\)/.test(f)) return "t"; if (/^function Number/.test(f)) return "n"; if (/millis\(e\)/.test(f)) return "="; if (/coerceLegacyOptions/.test(f)) return "o";
  if (/childThreadId:e/.test(f)) return "c"; if (/e\.provider/.test(f)) return "m"; if (/\(\)=>void 0/.test(f) || /^\(\)=>A\(e\)$/.test(f)) return "u"; if (/secret:e/.test(f)) return "s"; if (/e!==void 0\)$/.test(f)) return "=";
  if (/UTC DateTime/.test(f)) return "D"; if (/fullSizeBytes/.test(f)) return "y"; if (/^\(\)=>n$/.test(f)) return `v${J(a.literal)}`; if (/kind:`background_task`/.test(f)) return 'v{"kind":"background_task"}'; if (/^e=>Gn\(e\)&&Gn\(t\(e\.value\)\)/.test(f)) return "?";
  if (/isNotUndefined/.test(f)) return defaultStep(a);
  throw new Error(`unknown step at ${path}: ${f.slice(0, 200)}`);
};
const anObject = toCodecJson(methods.get("terminal.open").payloadSchema).ast;
// What tells the members of a union apart, as the original's own index does it.
const candidate = (a) => { for (;;) { if (a._tag === "Suspend") return { _tag: "Unknown" }; if (!a.encoding) return a; if (a.encoding.some((l) => l.transformation._tag === "Middleware" && !passthrough(l.transformation.decode))) return { _tag: "Unknown" }; a = a.encoding.at(-1).to; } };
const TYPES = "0nbsoa", types = (a) => ({ Null: "0", Undefined: "", String: "s", TemplateLiteral: "s", Number: "n", Boolean: "b", Arrays: "a" })[a._tag] ?? (a._tag === "Objects" ? (a.propertySignatures.length || a.indexSignatures.length ? "o" : "nbsoa") : a._tag === "Literal" ? (typeof a.literal)[0] : a._tag === "Union" ? [...new Set(a.types.flatMap((t) => [...types(candidate(t))]))].join("") : TYPES);
const sentinels = (a) => { a = candidate(a); if (a._tag === "Suspend") return [];
  if (a._tag === "Objects") return a.propertySignatures.flatMap((p) => { const t = candidate(p.type); return t._tag === "Literal" && !t.context?.isOptional ? [[p.name, t.literal]] : []; });
  if (a._tag === "Union") { const all = a.types.map(sentinels); return all[0].filter(([k, v]) => all.every((s) => s.some(([x, y]) => x === k && y === v))); } return []; };
const base = (a, path) => {
  switch (a._tag) {
    case "String": return "S"; case "Number": return "N"; case "Boolean": return "B"; case "Null": return "0"; case "Undefined": return "U"; case "Unknown": return "K";
    case "Declaration": return "K"; // JSON, or what a step before made and checked
    case "Literal": return `L\t${J(a.literal)}`;
    case "TemplateLiteral": return `P\t^${a.parts.map((p) => (p._tag === "Literal" ? String(p.literal).replaceAll(".", "\\.") : "(?s:.*)")).join("")}$\t${clean(expected(a))}\t${clean(failure(bare(a), "\n").replace(/^Expected /, ""))}`;
    case "Suspend": return `C\t${ref(node(a.thunk(), path))}`;
    case "Arrays": if (a.rest.length !== 1) throw new Error("a tuple at " + path); return ["A", ...[a.rest[0], ...a.elements].map((e) => ref(node(e, path + "[]")))].join("\t");
    case "Objects": return ["O", ...(a.checks?.at(-1)?.annotations?.identifier ?? a.annotations?.identifier ? [`"${a.checks?.at(-1)?.annotations?.identifier ?? a.annotations.identifier}`] : []), ...a.propertySignatures.map((p) => `${p.type.context?.isOptional ? "?" : "!"}${ref(node(p.type, `${path}.${String(p.name)}`))}${clean(String(p.name))}`), ...a.indexSignatures.map((i) => `{${ref(node(i.parameter, path + "{k}"))}${ref(node(i.type, path + "{v}"))}`)].join("\t");
    case "Union": { const some = a.types.some((t) => sentinels(t).length); return ["V", clean(expected(a)), ...a.types.flatMap((t, i) => { const c = candidate(t), s = sentinels(t); return [`m${ref(node(t, `${path}|${i}`))}${types(c)}`, ...s.map(([k, v]) => `s${String(k)}=${J(v)}`), ...(c._tag === "Literal" && !some ? [`l${J(c.literal)}`] : [])]; })].join("\t"); }
  }
  throw new Error(`unknown type ${a._tag} at ${path}`);
};
function node(a, path) {
  if (byAst.has(a)) return byAst.get(a);
  const recursive = a._tag === "Suspend"; let own; if (recursive) { own = lines.length; lines.push(""); byAst.set(a, own); }
  let text = base(a, path); const checks = (a.checks ?? []).flatMap((c) => check(c, path));
  if (checks.length) text = `C\t${ref(put(text))}\t${checks.join("\t")}`;
  if (a.encoding) text = `E\t${ref(put(text))}\t${a.encoding.map((l) => `${ref(node(l.to, path + "~"))}${clean(op(l, a, path))}`).reverse().join("\t")}`;
  if (recursive) { lines[own] = text; return own; }
  const n = put(text); byAst.set(a, n); return n;
}
const tops = [...methods].map(([tag, m]) => [tag, node(toCodecJson(m.payloadSchema).ast, tag)]);
const policy = Object.values(C).find((v) => v?.fields?.schemaVersion && v.fields.organization && v.fields.limits);
if (!policy) throw new Error("no policy document");
tops.push(["managed-policy", node(toCodecJson(policy).ast, "managed-policy")]);
// A reference is the place of the line, always six digits.
const head = tops.map(([t]) => `${t}\t000000\n`).join("") + "\n"; let at = Buffer.byteLength("\n" + head); const places = lines.map((l) => { const p = at; at += Buffer.byteLength(l.replace(/\u0001\d+\u0002/g, "000000")) + 1; return String(p).padStart(6, "0"); });
const out = "\n" + tops.map(([t, n]) => `${t}\t${places[n]}\n`).join("") + "\n" + lines.map((l) => l.replace(/\u0001(\d+)\u0002/g, (_, n) => places[n]) + "\n").join("");
if (out.includes('"##')) throw new Error('"## in the data');
if (at > 1_000_000) throw new Error("payload offsets exceeded six digits");
writeFileSync(join(here, "../src/payload_data.blood"), `/// Written by harness/gen-payload.mjs; read by \`t3.payload\`.\nnamespace t3.payload\n\nconst DATA: str = r##"${out}"##\n`);
console.log(tops.length, "methods,", lines.length, "types,", out.length, "bytes");
