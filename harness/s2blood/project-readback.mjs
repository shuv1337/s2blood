// Open disposable copies from release_test.py with S2Code's actual project and event stores.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {lstatSync, readFileSync, realpathSync} from "node:fs";
import {createRequire} from "node:module";
import {basename, dirname, join} from "node:path";
import {pathToFileURL} from "node:url";
import "./stock.mjs";

const stock = realpathSync(process.env.S2CODE_SOURCE);
const root = realpathSync(process.argv[2]);
assert.equal(dirname(root), join(dirname(stock), "astra"));
assert.match(basename(root), /^release-test-[a-z0-9_]+$/);
const app = join(stock, "apps/server");
const load = path => import(pathToFileURL(join(app, "src", path)));
for (const [name, expected] of [
  ["pnpm-lock.yaml", "b50087595b607e246cbcab78e8139c565cfa710fec713d4106b5fe18a11d8bff"],
  ["apps/server/src/persistence/Sqlite.ts", "6b664e124907b9e786b1126436808fa1281b1a3f8f89c45a6a1370c101c558bd"],
  ["apps/server/src/persistence/Migrations.ts", "ec7106ab0473054815a9448c5681a884870bf8e04b18c8c06e61f17cfcf787bc"],
  ["apps/server/src/persistence/OrchestrationEventStore.ts", "a1ec61c55d70ff54e126fc704d339d97f33a574a345a61aad6e3abc4040479a9"],
  ["apps/server/src/orchestration-v2/ProjectStore.ts", "db2f71ab12bc2fca28bdaaa0d26e0cabb227002e6df15a6940dbfb86f3595904"],
]) {
  assert.equal(createHash("sha256").update(readFileSync(join(stock, name))).digest("hex"), expected, name);
}
const Effect = await import("effect/Effect");
const Layer = await import("effect/Layer");
const Option = await import("effect/Option");
const References = await import("effect/References");
const Stream = await import("effect/Stream");
const Sql = await import("effect/sql/SqlClient");
const require = createRequire(join(app, "package.json"));
const NodeServices = await import(pathToFileURL(require.resolve("@effect/platform-node/NodeServices")));
const Db = await load("persistence/Sqlite.ts");
const Store = await load("persistence/OrchestrationEventStore.ts");
const Projects = await load("orchestration-v2/ProjectStore.ts");

const verbs = ["add", "rename", "remove"];
const types = ["project.created", "project.meta-updated", "project.deleted"];
const titles = ["Synthetic sample", "Renamed", "Renamed"];
const observations = [];
let previous;
for (const [index, verb] of verbs.entries()) {
  const path = join(root, "readback-" + verb + ".sqlite");
  assert(lstatSync(path).isFile());
  const layer = Layer.merge(Projects.layer, Store.layer).pipe(
    Layer.provideMerge(Db.layerFromPath(path)), Layer.provide(NodeServices.layer));
  const observation = await Effect.runPromise(Effect.gen(function* () {
    const sql = yield* Sql.SqlClient;
    const store = yield* Store.OrchestrationEventStore;
    const projects = yield* Projects.ProjectStoreV2;
    const active = yield* projects.listShells();
    const all = yield* projects.list({includeDeleted: true});
    assert.equal(all.length, 1);
    const [row] = all;
    assert.equal(row.workspaceRoot, join(root, "workspace"));
    assert.equal(row.title, titles[index]);
    assert.equal(row.deletedAt !== null, verb === "remove");
    assert.equal(active.length, verb === "remove" ? 0 : 1);
    const found = yield* projects.findActiveByWorkspaceRoot(row.workspaceRoot);
    assert.equal(Option.isSome(found), verb !== "remove");
    if (verb !== "remove") {
      assert.equal(active[0].title, row.title);
      assert.equal(active[0].id, row.projectId);
      assert.equal(found.value.projectId, row.projectId);
    }
    const head = yield* store.latestApplicationSequence;
    const events = Array.from(yield* Stream.runCollect(
      store.readApplicationEvents({afterSequence: 0, throughSequence: head})));
    assert.deepEqual(events.map(event => event.type), types.slice(0, index + 1));
    assert(events.every(event => event.aggregateKind === "project" &&
      event.aggregateId === row.projectId && event.payload.projectId === row.projectId));
    assert.equal(events[0].payload.title, titles[0]);
    if (index > 0) assert.equal(events[1].payload.title, titles[1]);
    if (index === 2) assert.deepEqual(events[2].payload.deletedAt, row.deletedAt);
    assert.equal(events.at(-1).sequence, head);
    const ids = events.map(event => event.eventId);
    if (previous) {
      assert.equal(previous.projectId, row.projectId);
      assert.deepEqual(ids.slice(0, index), previous.ids);
      assert(head > previous.head);
    }
    previous = {head, ids, projectId: row.projectId};
    const counts = yield* sql.unsafe("SELECT (SELECT count(*) FROM effect_sql_migrations) AS core," +
      "(SELECT count(*) FROM shuv_fork_sql_migrations) AS fork");
    assert.deepEqual([counts[0].core, counts[0].fork], [190, 9]);
    assert.equal((yield* sql.unsafe("PRAGMA integrity_check"))[0].integrity_check, "ok");
    assert.equal((yield* sql.unsafe("PRAGMA foreign_key_check")).length, 0);
    return {verb, visible: active.length, head, events: events.length, deleted: row.deletedAt !== null};
  }).pipe(Effect.provide(layer), Effect.provideService(References.MinimumLogLevel, "Warn")));
  observations.push(observation);
}
process.stdout.write(JSON.stringify({stockReadback: true, observations}) + "\n");
