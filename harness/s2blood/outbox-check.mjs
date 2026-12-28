// Run against the detached S2Code worktree with its frozen installation.
// Each native SQL decision is compared with the stock service running in memory.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import "./stock.mjs";

const stock = process.env.S2CODE_SOURCE;
const pin = "819d33588f557bae09925fd91edb656095f67904";
const digest = path => createHash("sha256").update(readFileSync(join(stock, path))).digest("hex");
assert.equal(digest("pnpm-lock.yaml"), "b50087595b607e246cbcab78e8139c565cfa710fec713d4106b5fe18a11d8bff");
assert.equal(digest("apps/server/src/orchestration-v2/EffectOutbox.ts"),
  "f0a370ebcbd4863c0c19ccc5b71c9fffd78994b0094006faef3cc38b26800107");
assert.equal(digest("apps/server/src/persistence/Sqlite.ts"),
  "6b664e124907b9e786b1126436808fa1281b1a3f8f89c45a6a1370c101c558bd");
const load = path => import(pathToFileURL(join(stock, "apps/server/src", path)));
const Effect = await import("effect/Effect");
const Layer = await import("effect/Layer");
const Sql = await import("effect/sql/SqlClient");
const Persistence = await load("persistence/Sqlite.ts");
const Outbox = await load("orchestration-v2/EffectOutbox.ts");
const layer = Outbox.layer.pipe(Layer.provideMerge(Persistence.layerMemory));

const source = name => readFileSync(new URL("../../src/" + name + ".blood", import.meta.url), "utf8");
const events = source("events"), effects = source("effects");
const update = events.match(/"""\s*(update orchestration_v2_effect_outbox set deleted_thread_cleanup = 1[\s\S]*?)"""/)[1];
const eligible = effects.match(/let eligible = """([\s\S]*?)"""/)[1];
const order = effects.match(/let first = "(order by c\.available_at[^"]+)"/)[1];
const housekeeping = effects.match(/fn housekeeping\(\) -> str \{ "([^"]+)" \}/)[1];
const lanes = Object.fromEntries([...effects.matchAll(/const (CONTROL|TURNS|TITLES): str = "([^"]+)"/g)]
  .map(([,name,value]) => [name, value]));
const selectors = [...effects.matchAll(/t3\.store\.text\(db, "(\$eligible[^"]*)"/g)].map(m => m[1]);
assert.equal(selectors.length, 2);
function queries(lane) {
  const own = lane === "housekeeping" ? housekeeping.replace(/\$(\w+)/g, (_, key) => lanes[key])
    : "effect_type in (" + lanes[lane.toUpperCase()] + ")";
  const fragment = eligible.replace("$own", own).replace("$live", "").replace("?1", "?");
  return selectors.slice(0, lane === "housekeeping" ? 2 : 1)
    .map(q => q.replace("$eligible", fragment).replace("$first", order));
}
const table = "orchestration_v2_effect_outbox";
const row = (id, threadId, type, extra = {}) =>
  ({id, commandId: "test-" + id, threadId, request: {type, ...extra}});
const early = "2026-01-01T00:00:00.000Z", late = "2026-01-01T00:01:00.000Z";
const result = await Effect.runPromise(Effect.gen(function* () {
  const sql = yield* Sql.SqlClient, box = yield* Outbox.EffectOutboxV2;
  const workerId = "local-test";
  const decisions = [];
  function* pick(lane, expected, hold = false) {
    let id = null;
    for (const q of queries(lane)) {
      const rows = yield* sql.unsafe(q, [late]);
      if (rows.length) { id = rows[0].effect_id; break; }
    }
    const stockPick = yield* box.claimNext({workerId, lane});
    const claimed = stockPick.value?.id ?? null;
    assert.equal(claimed, expected);
    assert.equal(id, claimed);
    decisions.push({lane, id});
    if (claimed && !hold) yield* box.succeed({effectId: claimed, workerId});
  }
  const marks = "select effect_id, deleted_thread_cleanup from " + table + " order by effect_id";
  yield* box.enqueue([
    row("a1", "deleted", "scheduled-tasks.cleanup"),
    row("a2", "deleted", "terminal.cleanup"),
    row("old", "deleted", "preview.cleanup"),
  ]);
  yield* sql.unsafe("update " + table + " set status='cancelled' where effect_id='old'");
  yield* sql.unsafe("update " + table + " set available_at=?", [early]);
  const batch = [
    row("a3", "deleted", "thread-content.purge"),
    row("b", "archived", "terminal.cleanup"),
    row("c", "live", "checkpoint.capture", {runId: "r", scopeId: "s"}),
    row("d", "spin", "provider-thread.rollback", {checkpointId:"cp", scopeId:"s", providerThreadId:"p"}),
  ];
  yield* box.enqueue(batch);
  yield* box.enqueue(batch);
  yield* sql.unsafe("update " + table + " set available_at=? where effect_id in ('a3','b','c','d')", [late]);
  const expected = yield* sql.unsafe(marks);
  assert.deepEqual(expected.filter(x => x.deleted_thread_cleanup).map(x => x.effect_id), ["a1","a2","a3"]);
  yield* sql.unsafe("update " + table + " set deleted_thread_cleanup=0");
  yield* sql.unsafe(update.replace("?1","?"), ["deleted"]);
  assert.deepEqual(yield* sql.unsafe(marks), expected);
  const plan = yield* sql.unsafe("EXPLAIN QUERY PLAN " + queries("housekeeping")[0], [late]);
  const indexed = plan.some(r => r.detail.includes(table + "_claim_live_idx"));
  assert(indexed);
  yield* pick("control", "d");
  yield* pick("housekeeping", "b");
  yield* pick("housekeeping", "c");
  yield* pick("housekeeping", "a1", true);
  yield* pick("housekeeping", null);
  yield* box.succeed({effectId:"a1", workerId});
  yield* pick("housekeeping", "a2");
  yield* pick("housekeeping", "a3");
  yield* pick("housekeeping", null);
  yield* box.enqueue([row("hold", "d2", "preview.cleanup")]);
  yield* sql.unsafe("update " + table + " set available_at=? where effect_id='hold'", [early]);
  yield* pick("housekeeping", "hold", true);
  yield* box.enqueue([
    row("files", "d2", "attachment.cleanup", {attachmentIds:["file-1"]}),
    row("end", "d2", "thread-content.purge")
  ]);
  yield* sql.unsafe("update " + table + " set available_at=? where effect_id in ('files','end')", [late]);
  const running = yield* sql.unsafe(marks);
  yield* sql.unsafe("update " + table + " set deleted_thread_cleanup=0 where thread_id='d2'");
  yield* sql.unsafe(update.replace("?1","?"), ["d2"]);
  assert.deepEqual(yield* sql.unsafe(marks), running);
  assert.equal(running.filter(r => r.deleted_thread_cleanup).length, 6);
  yield* pick("housekeeping", null);
  yield* box.succeed({effectId:"hold",workerId});
  yield* pick("housekeeping", "files");
  yield* pick("housekeeping", "end");
  yield* pick("housekeeping", null);
  return {pin, indexed, decisions, rowsCompared: running.length,
    marked: running.filter(r => r.deleted_thread_cleanup).length};
}).pipe(Effect.provide(layer)));
console.log(JSON.stringify(result));
