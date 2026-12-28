// Odd payloads for every method, what the original says of each against what this server says.
//   export T3B_CASES=$(mktemp -d /tmp/t3b-payloads.XXXX); node harness/payloads.mjs make [SEED] && blood test src/payload_tests.blood && node harness/payloads.mjs check
import { readFileSync, writeFileSync } from "node:fs"; import { methods, wrong, toCodecJson } from "./valid.mjs";
const [, , what, more] = process.argv, dir = process.env.T3B_CASES, file = `${dir}/payloads.txt`;
if (what === "make") {
  let seed = Number(more ?? 1); const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); }, pick = (l) => l[rnd(l.length)];
  const JUNK = [null, true, false, 0, 1, -1, 1.5, 70000, 1e300, "", " ", "x", " padded ", "local", "t3-code", "full-access", "2026-01-02T03:04:05.000Z", "https://a.invalid/x", "a".repeat(300), [], {}, [1], ["", "a", "a"], [{}], { a: 1 }, { kind: "ssh" }, "Infinity", "\n", "é\u0001"];
  const seen = new Map(), under = (a) => { while (a.encoding) a = a.encoding.at(-1).to; return a; };
  const gen = (a, depth) => { a = under(a); if (depth > 9) return null; const at = (t) => gen(t, depth + 1);
    if (rnd(28) === 0) return pick(JUNK);
    switch (a._tag) { case "String": { const e = (a.checks ?? []).flatMap((c) => c.checks ?? [c]).map((c) => c.annotations?.expected ?? "").join(" "); return /RegExp/.test(e) ? pick(["abc", "codex", "HEAD", "10:30", "body.id", "image/png", "a-b", "http://x.invalid", "2026-01-02", "\\"]) : pick(["abc", "some text", " x ", "a/b.ts", "2026-01-02T03:04:05Z", "id-1"]); }
      case "Number": return pick([0, 1, 2, 5, 60, 300, 100000, 2.5]); case "Boolean": return rnd(2) === 0; case "Null": case "Undefined": return null; case "Literal": return a.literal; case "TemplateLiteral": return "script.a.run"; case "Suspend": return gen(a.thunk(), depth + 1);
      case "Arrays": return [...a.elements.map(at), ...Array.from({ length: rnd(3) }, () => at(a.rest[0]))]; case "Union": return at(pick(a.types));
      case "Objects": { const o = {}; for (const p of a.propertySignatures) { if (p.type.context?.isOptional ? rnd(3) !== 0 : rnd(60) === 0) continue; o[p.name] = at(p.type); } for (const i of a.indexSignatures) for (let n = rnd(3); n > 0; n--) o[pick(["codex", "a b", "K_1", "--x", "1bad", "claudeAgent"])] = at(i.type); if (rnd(20) === 0) o.extra = 1; return o; }
      default: return pick(JUNK); } };
  const out = []; for (const [tag, m] of methods) { const a = toCodecJson(m.payloadSchema).ast; for (const j of [null, {}, [], "x"]) out.push(`${tag}\t${JSON.stringify(j)}`); const n = /updateSettings|dispatchCommand|scheduledTasks.upsert|persistChat|createUrl/.test(tag) ? 400 : 25; for (let i = 0; i < n; i++) out.push(`${tag}\t${JSON.stringify(gen(a, 0))}`); }
  writeFileSync(file, out.join("\n") + "\n"); console.log(out.length, "payloads");
} else if (what === "check") {
  const cases = readFileSync(file, "utf8").trimEnd().split("\n");
  const got = readFileSync(`${dir}/payloads.out`, "utf8").trimEnd().split("\n");
  if (got.length !== cases.length) throw new Error("unexpected number of native replies");
  const seen = new Set(), differences = [];
  let accepted = 0, decisionMismatches = 0;
  for (const [index, line] of cases.entries()) {
    const tab = line.indexOf("\t"), tag = line.slice(0, tab);
    if (tab < 0 || !methods.has(tag)) throw new Error(`Unknown RPC at line ${index + 1}`);
    seen.add(tag);
    const stock = wrong(tag, "payload", JSON.parse(line.slice(tab + 1)), Infinity);
    const native = JSON.parse(got[index]);
    if (typeof native !== "string") throw new Error(`Bad reply at line ${index + 1}`);
    if (!stock) accepted++;
    if (Boolean(stock) !== Boolean(native)) decisionMismatches++;
    if (stock !== native) differences.push({line: index + 1, tag, stock, native});
  }
  const report = {
    methods: seen.size, samples: cases.length, accepted, rejected: cases.length - accepted,
    exact: cases.length - differences.length, decisionMismatches,
    messageMismatches: differences.length - decisionMismatches
  };
  console.log(JSON.stringify(report));
  writeFileSync(`${dir}/payloads-check.json`, JSON.stringify({...report, differences}, null, 2) + "\n");
  if (differences.length || seen.size !== methods.size) process.exitCode = 1;
} else {
  throw new Error("usage: node harness/payloads.mjs make [SEED] | check");
}
