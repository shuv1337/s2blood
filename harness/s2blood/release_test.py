#!/usr/bin/env python3
"""Exercise a pinned local release against synthetic databases in separate CLI processes.

Run with python -I -B. Supply the sprint directory, the pristine executable hash and,
for comparison, the exact verified candidate revision and executable hash.
"""
import argparse
import contextlib
from datetime import datetime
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
    target = root / "t3b"
    shutil.copyfile(binary, target)
    target.chmod(0o500)
    check(demo.digest(target) == expected, "Copy does not match release")


def exercise(root, fixture, upstream, candidate, initial, stock, expected):
    for folder in ("fixture", "client"):
        (root / folder).mkdir(mode=0o700)
    for filename in demo.FIXTURE:
        shutil.copyfile(fixture / filename, root / "fixture" / filename)
    env = demo.configure(root, demo.harness(root / "fixture"))
    demo.settings_ok(root)
    state = root / "state"
    database = state / "userdata/statev2.sqlite"
    work = root / "workspace"
    install(*(upstream if initial == "upstream" else candidate), root)

    def run(*args, reject=False):
        result = subprocess.run(demo.launcher(root, *args), env=env, cwd=work, capture_output=True,
                                stdin=subprocess.DEVNULL, timeout=25)
        # Keep all raw CLI output inside the process, including any unexpected credential.
        output = result.stdout + result.stderr
        check(b"#token=" not in output, "Unexpected pairing material")
        if reject:
            check(result.returncode != 0 and b"No running" in output, "Unexpected offline pairing response")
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
        "--scope", demo.SCOPES[1], reject=True)
    check(not database.exists(), "Pairing without a server created a database")
    if initial == "stock":
        shutil.copyfile(stock, database)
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
    args = parser.parse_args()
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
    for kind in (("empty", "stock", "upstream") if candidate else ("upstream",)):
        with tempfile.TemporaryDirectory(prefix="release-test-", dir=sprint / "astra") as name:
            exercise(Path(name), sprint / "bench-src/harness/s2code", upstream, candidate, kind, stock, expected)


if __name__ == "__main__":
    main()
