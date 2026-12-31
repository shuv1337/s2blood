// node harness/schema-check.mjs /path/to/clean/migration-only/statev2.sqlite
// Compare the generated SQL with the stock fixture. Native tests cover the Blood control flow.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
const source = (name) => readFileSync(new URL("../src/" + name + ".blood", import.meta.url), "utf8");
const raw = (file, name) => source(file).split("pub const " + name + ': str = r###"')[1].split('"###')[0];
const schema = raw("schema", "SQL");
const stock = new DatabaseSync(process.argv[2], { readOnly: true });
const fresh = new DatabaseSync(":memory:");
const replay = new DatabaseSync(":memory:");
fresh.exec(schema);
const rows = (db, query) => db.prepare(query).all();
const ledger = (db, table) => rows(db, "SELECT migration_id,name FROM " + table + " ORDER BY migration_id");
const names = ledger(stock, "effect_sql_migrations");
assert.equal(names.length, 190);
const steps = raw("schema_steps", "SQL").split("--@").slice(1).map((part, i) => {
  const line = part.indexOf("\n");
  assert.equal(Number(part.slice(0, line)), i + 1);
  return part.slice(line + 1).split("\n--;\n").filter((sql) => sql.trim());
});
assert.equal(steps.length, names.length);
replay.exec(schema.slice(0, schema.indexOf(";") + 1));
for (const { migration_id: id, name } of names) {
  if (id === 180) {
    steps[id - 1] = [130, 163].flatMap((n) => steps[n - 1].filter((s) => /^(DROP|CREATE) TRIGGER /.test(s)));
    assert.equal(steps[id - 1].length, 20);
  }
  if (id === 183) {
    const insert = replay.prepare("INSERT INTO orchestration_v2_effect_outbox " +
      "(effect_id,command_id,thread_id,effect_type,payload_json,status,available_at,created_at,updated_at) " +
      "VALUES (?,'cmd',?,?,'{}',?,'t','t','t')");
    insert.run("a", "t1", "thread-content.purge", "pending");
    insert.run("b", "t1", "terminal.cleanup", "running");
    insert.run("c", "t1", "attachment.cleanup", "succeeded");
    insert.run("d", "t2", "terminal.cleanup", "pending");
  }
  replay.prepare("INSERT INTO effect_sql_migrations (migration_id,name) VALUES (?,?)").run(id, name);
  for (const sql of steps[id - 1]) {
    try { replay.exec(sql); } catch (error) {
      if (id > 173 || !error.message.startsWith("duplicate column name")) throw error;
    }
  }
}
assert.deepEqual(rows(replay, "SELECT deleted_thread_cleanup FROM orchestration_v2_effect_outbox ORDER BY effect_id")
  .map((row) => row.deleted_thread_cleanup), [1, 1, 0, 0]);
replay.exec(raw("schema_steps", "FORK_TABLE"));
const fork = [...source("schema_steps").matchAll(/\("(\w+)", r###"([\s\S]*?)"###\),/g)];
assert.equal(fork.length, 14);
for (const [i, [, name, sql]] of fork.entries()) {
  if (sql) replay.exec(sql);
  replay.prepare("INSERT INTO shuv_fork_sql_migrations (migration_id,name) VALUES (?,?)").run(i + 1, name);
}
const objects = (db) => rows(db, "SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name");
const metadata = (db) => rows(db, "SELECT projection_name,schema_version,last_sequence FROM orchestration_v2_projection_metadata ORDER BY projection_name");
const revision = source("find").split('const REVISION: str = r#"')[1].split('"#')[0];
for (const db of [fresh, replay]) {
  assert.deepEqual(objects(db), objects(stock));
  for (const table of ["effect_sql_migrations", "shuv_fork_sql_migrations"]) {
    assert.deepEqual(ledger(db, table), ledger(stock, table));
  }
  assert.deepEqual(metadata(db), metadata(stock));
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.equal(rows(db, "PRAGMA foreign_key_check").length, 0);
  assert.equal(Object.values(db.prepare(revision).get('["t"]'))[0], 0);
  db.close();
}
console.log("S2Code schema OK, fresh and replayed", objects(stock).length, "objects,", names.length, "+", fork.length, "steps");
stock.close();
