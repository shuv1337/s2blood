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
} else {
  const cases = readFileSync(file, "utf8").trimEnd().split("\n"), got = readFileSync(`${dir}/payloads.out`, "utf8").trimEnd().split("\n"); let same = 0, right = 0; const odd = {};
  if (got.length !== cases.length) throw new Error("unexpected number of native replies");
  cases.forEach((l, i) => { const t = l.indexOf("\t"), tag = l.slice(0, t), json = l.slice(t + 1), a = wrong(tag, "payload", JSON.parse(json)), b = JSON.parse(got[i] ?? '"nothing"').slice(0, 700); if (a === "") right++; if (a === b) same++; else (odd[tag] ??= []).push([json, a, b]); });
  if (same !== cases.length) process.exitCode = 1;
  console.log(`${same} of ${cases.length} same (${right} of them right)`); for (const [t, l] of Object.entries(odd).slice(0, 14)) { const [j, a, b] = l.sort((x, y) => x[0].length - y[0].length)[0]; console.log(`${t} x${l.length} ${j.slice(0, 700)}\n   orig  ${JSON.stringify(a).slice(0, 500)}\n   blood ${JSON.stringify(b).slice(0, 500)}`); }
}
