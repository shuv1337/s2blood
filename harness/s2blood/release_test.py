#!/usr/bin/env python3
"""Exercise a pinned local release against synthetic databases in separate CLI processes.

Run with python -I -B. Supply the sprint directory, the pristine executable hash and,
for comparison, the exact verified candidate revision and executable hash.
"""
import argparse
import contextlib
from datetime import datetime
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import tempfile

spec = importlib.util.spec_from_file_location("s2demo", Path(__file__).with_name("demo.py"))
demo = importlib.util.module_from_spec(spec)
spec.loader.exec_module(demo)
check = demo.check

STOCK_DATABASE = "49efacbdf916a93d8e249109262e14c6f43542801bde0e9922f4342ba85e557d"
SCHEMA = "SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name"
LEDGERS = ("effect_sql_migrations", "shuv_fork_sql_migrations")
METADATA = ("SELECT projection_name,schema_version,last_sequence "
            "FROM orchestration_v2_projection_metadata ORDER BY projection_name")


def inspect(path, *, immutable=False):
    uri = path.as_uri() + "?mode=ro" + ("&immutable=1" if immutable else "")
    with contextlib.closing(sqlite3.connect(uri, uri=True)) as db:
        check(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "Database integrity check failed")
        check(not db.execute("PRAGMA foreign_key_check").fetchall(), "Foreign key violation")
        schema = db.execute(SCHEMA).fetchall()
        ledgers = [db.execute("SELECT migration_id,name FROM " + table + " ORDER BY migration_id").fetchall()
                   for table in LEDGERS if any(row[1] == table for row in schema)]
        return schema, ledgers, db.execute(METADATA).fetchall()


def install(binary, expected, root):
    check(demo.digest(binary) == expected, "Unrecognized executable")
    # A previous install is read/execute only. Replace it from this private
    # fixture directory after the new image has passed the checksum check.
    target = root / "t3b.new"
    shutil.copyfile(binary, target)
    target.chmod(0o500)
    check(demo.digest(target) == expected, "Copy does not match release")
    target.replace(root / "t3b")


def histories(candidate):
    """Initial database, name, setup SQL, expected refusal, seeded message, streaming."""
    if not candidate:
        return [
            ("stock", "stock-at-190", "", b"190_", None, 0),
            ("upstream", "future-at-174", "INSERT INTO effect_sql_migrations (migration_id,name) VALUES (174,'Future')",
             b"174_Future", None, 0),
        ]
    md = b"stock S2Code"
    return [
        ("stock", "future", "INSERT INTO effect_sql_migrations (migration_id,name) VALUES (191,'Future')",
         b"191_Future", None, 0),
        ("stock", "fork-future", "INSERT INTO shuv_fork_sql_migrations (migration_id,name) VALUES (10,'Future')",
         b"fork migration at id 10", None, 0),
        ("stock", "fork-hole", "DELETE FROM shuv_fork_sql_migrations WHERE migration_id=4",
         b"fork migration at id 5", None, 0),
        ("stock", "fork-renamed", "UPDATE shuv_fork_sql_migrations SET name='Other' WHERE migration_id=9",
         b"fork migration at id 9", None, 0),
        ("stock", "missing-181", "DELETE FROM effect_sql_migrations WHERE migration_id=181",
         b"181_RefreshEscapeSearchText", None, 0),
        ("stock", "missing-upstream", "DELETE FROM effect_sql_migrations", b"no upstream history", None, 0),
        ("upstream", "settled-label", "", md, r"[label\_](url)", 0),
        ("upstream", "settled-entity", "", md, "&#91;", 0),
        ("upstream", "settled-code-and-entity", "", md, "`span` &#91;", 0),
        ("upstream", "ordinary", "", None, "ordinary content", 0),
        ("upstream", "inline-code", "", None, "`span`", 0),
        ("upstream", "streaming-escape", "", None, r"[label\_](url)", 1),
    ]


def compare_history(database, run, state, expected, case):
    initial, name, sql, refusal, message, streaming = case
    with contextlib.closing(sqlite3.connect(database)) as db, db:
        if sql:
            db.execute(sql)
        if message:
            db.execute("""INSERT INTO orchestration_v2_projection_messages
                (message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
                VALUES ('m','t','user',?,'2000-12-28T10:00:00Z','2000-12-28T10:00:00Z',?)""",
                       (streaming, json.dumps({"text": message})))

    def snapshot():
        shape = inspect(database)
        with contextlib.closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
            digest = hashlib.sha256("\n".join(db.iterdump()).encode()).hexdigest()
            content = db.execute("""SELECT streaming,payload_json FROM
                orchestration_v2_projection_messages WHERE message_id='m'""").fetchall()
            return shape, digest, content

    before = snapshot()
    for _ in range(2):
        result = run("auth", "pairing", "list", "--json", "--base-dir", state, reject=refusal)
        after = snapshot()
        if refusal:
            check(before == after, name + " changed stored data or schema on refusal")
        else:
            check(json.loads(result) == [], name + " unexpected pairing rows")
            check(after[0][:2] == expected[:2], name + " migrated schema or ledger differs")
            check(after[2] == before[2] and len(after[2]) == 1, name + " changed a stored message")
    print(json.dumps({"test": name, "passed": True, "initial": initial, "repetitions": 2,
                      "action": "refuse" if refusal else "upgrade", "seededMessage": bool(message),
                      "dumpUnchanged": before[1] == after[1],
                      "before": [len(v) for v in before[0][1]], "after": [len(v) for v in after[0][1]]}))


def exercise(root, fixture, upstream, candidate, initial, stock, expected, *, history=None, readback=None):
    for folder in ("fixture", "client"):
        (root / folder).mkdir(mode=0o700)
    for filename in demo.FIXTURE:
        shutil.copyfile(fixture / filename, root / "fixture" / filename)
    env = demo.configure(root, demo.harness(root / "fixture"))
    demo.settings_ok(root)
    state = root / "state"
    database = state / "userdata/statev2.sqlite"
    work = root / "workspace"
    install(*(upstream if initial == "upstream" or not candidate else candidate), root)

    def run(*args, reject=None):
        result = subprocess.run(demo.launcher(root, *args), env=env, cwd=work, capture_output=True,
                                stdin=subprocess.DEVNULL, timeout=25)
        # Keep all raw CLI output inside the process, including any unexpected credential.
        output = result.stdout + result.stderr
        check(b"#token=" not in output, "Unexpected pairing material")
        if reject:
            check(result.returncode != 0 and reject in output,
                  "Unexpected refusal for " + (history[1] if history else "offline pairing"))
        else:
            check(result.returncode == 0, f"{args[0]} failed with code {result.returncode}")
        return output

    def reopen():
        run("auth", "pairing", "list", "--base-dir", state)
        return inspect(database)

    def title():
        with contextlib.closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
            return db.execute("SELECT title FROM projection_projects WHERE workspace_root=? "
                              "AND deleted_at IS NULL", (str(work),)).fetchall()

    def project(action, *args):
        run("project", action, "--base-dir", state, work, *args)
        inspect(database)
        if readback:
            # Stock can migrate these snapshots. The native test continues on the original.
            with contextlib.closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as src, \
                    contextlib.closing(sqlite3.connect(root / ("readback-" + action + ".sqlite"))) as dest:
                src.backup(dest)

    def permissions(kind, action, key, private, timestamp):
        def active():
            return json.loads(run("auth", kind, "list", "--base-dir", state, "--json"))

        check(active() == [], "Unexpected active credentials in synthetic store")
        scopes = [item for scope in demo.SCOPES for item in ("--scope", scope)]
        issued = json.loads(run("auth", kind, action, "--base-dir", state, "--json", "--ttl", "5m",
                                "--label", "Synthetic check", *scopes))
        check(issued.get(private) and issued.get(key) and issued[key] != issued[private],
              "Missing synthetic grant or public id")
        rows = active()
        check(len(rows) == 1 and rows[0].get(key) == issued[key], "Unexpected authorization inventory")
        check(private not in rows[0] and issued[private] not in json.dumps(rows), "List disclosed a grant")
        check(rows[0]["scopes"] == issued["scopes"] == list(demo.SCOPES), "Unexpected scope expansion")
        seconds = datetime.fromisoformat(rows[0]["expiresAt"]) - datetime.fromisoformat(rows[0][timestamp])
        check(seconds.total_seconds() == 300, "Unexpected grant lifetime")
        # Revocation takes a public record identifier. The synthetic grant stays in memory.
        run("auth", kind, "revoke", "--base-dir", state, issued[key])
        check(active() == [], "Revocation did not persist")

    check(run("--version"), "Missing version")
    help_text = run("serve", "--client", root / "client", "--help")
    check(all(arg in help_text for arg in (b"--host", b"--port", b"--base-dir", b"--mode", b"--no-browser")),
          "Missing serve flags")
    run("pair", "--base-dir", state, "--ttl", "5m", "--scope", demo.SCOPES[0],
        "--scope", demo.SCOPES[1], reject=b"No running")
    check(not database.exists(), "Pairing without a server created a database")
    if initial == "stock":
        shutil.copyfile(stock, database)
    if history:
        if initial == "upstream":
            check([len(rows) for rows in reopen()[1]] == [173], "Not an upstream fixture")
            install(*(candidate or upstream), root)
        demo.settings_ok(root)
        compare_history(database, run, state, expected, history)
        demo.settings_ok(root)
        return
    fresh = reopen()
    if initial == "upstream":
        check([len(v) for v in fresh[1]] == [173], "Unexpected upstream ledger")
    else:
        check(fresh == expected, "Stock schema, migration names or projection metadata differ")
    check(reopen() == fresh, "Schema or ledgers changed on reopen")
    permissions("pairing", "create", "id", "credential", "createdAt")
    permissions("session", "issue", "sessionId", "token", "issuedAt")
    project("add", "--title", "Synthetic sample")
    check(title() == [("Synthetic sample",)], "Missing project after add")
    if initial == "upstream" and candidate:
        # The pristine T3lood settings schema discards S2Code-only keys when saving.
        # Keep its stored project and database. Reassert the synthetic opt-out before
        # starting any S2Blood command on the migrated state.
        path = state / "userdata/settings.json"
        settings = demo.read(path)
        settings["telemetryTier"] = "off"
        demo.save(path, settings)
        demo.settings_ok(root)
        install(*candidate, root)
        fresh = reopen()
        check(fresh[:2] == expected[:2] and title() == [("Synthetic sample",)], "Project upgrade mismatch")
        check(reopen() == fresh, "Schema or ledgers changed on a second upgrade")
    project("rename", "Renamed")
    check(title() == [("Renamed",)], "Missing project rename")
    project("remove")
    check(title() == [], "Project remained after removal")
    check(reopen()[:2] == fresh[:2], "Schema drift after project mutations")
    if candidate:
        demo.settings_ok(root)
    if readback:
        result = subprocess.run([readback, Path(__file__).with_name("project-readback.mjs"), root],
                                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, timeout=40, check=True)
        receipt = json.loads(result.stdout)
        check(receipt["stockReadback"] and len(receipt["observations"]) == 3, "Missing stock observations")
        print(json.dumps({"initial": initial, **receipt}))
    print(json.dumps({"passed": True, "initial": initial, "objects": len(fresh[0]),
                      "migrations": [len(v) for v in fresh[1]], "offlinePairingRefused": True,
                      "pairingAndSession": {"scopes": demo.SCOPES, "ttl": 300,
                                            "redactedInLists": True, "revoked": True},
                      "projectAddRenameRemove": True, "reopened": True, "integrity": True}))


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sprint", type=Path)
    parser.add_argument("--upstream-sha256", required=True)
    parser.add_argument("--candidate", help="019-<commit> or 025-<commit>")
    parser.add_argument("--candidate-sha256")
    parser.add_argument("--history", action="store_true", help="Run migration refusal and message preservation checks")
    parser.add_argument("--stock-readback", action="store_true",
                        help="Open disposable snapshots with stock's project and event stores")
    args = parser.parse_args()
    if args.history and args.stock_readback:
        parser.error("Run --history separately from --stock-readback")
    sprint = args.sprint.resolve(strict=True)
    artifacts = sprint / "astra/run"
    stock = sprint / "bench/sol-stock-schema/generated/statev2.sqlite"
    check(demo.digest(stock) == STOCK_DATABASE, "Stock fixture changed")
    expected = inspect(stock, immutable=True)
    check([len(rows) for rows in expected[1]] == [190, 9], "Unexpected stock ledgers")
    upstream = (artifacts / "upstream-019/t3b", args.upstream_sha256)
    candidate = None
    if args.candidate:
        check(re.fullmatch(r"0(19|25)-[a-f0-9]{40}", args.candidate) and args.candidate_sha256,
              "Supply an exact version, revision and checksum")
        candidate = (artifacts / args.candidate / "t3b", args.candidate_sha256)
    print(json.dumps({"observed": demo.stamp(), "upstream": upstream[1], "candidate": args.candidate,
                      "executable": args.candidate_sha256, "stockFixture": STOCK_DATABASE}))
    kinds = ("empty", "stock", "upstream") if candidate else ("upstream",)
    cases = histories(candidate) if args.history else [(kind,) for kind in kinds]
    for case in cases:
        with tempfile.TemporaryDirectory(prefix="release-test-", dir=sprint / "astra") as name:
            exercise(Path(name), sprint / "bench-src/harness/s2code", upstream, candidate, case[0], stock,
                     expected, history=case if args.history else None,
                     readback=sprint / "astra/bin/stock-node" if args.stock_readback else None)


if __name__ == "__main__":
    main()
