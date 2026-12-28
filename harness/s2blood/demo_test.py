#!/usr/bin/env python3
"""Light offline checks for the operator script. No server, browser or network needed."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

spec = importlib.util.spec_from_file_location("s2demo", Path(__file__).with_name("demo.py"))
demo = importlib.util.module_from_spec(spec)
spec.loader.exec_module(demo)
source = Path(sys.argv[1]).resolve()
os.umask(0o077)
with tempfile.TemporaryDirectory(prefix="s2blood-demo-test-") as directory:
    base = Path(directory)
    outside = base / "excluded.txt"
    outside.write_text("Not part of the fixture")
    root = base / "test"
    root.mkdir()
    (root / "fixture").mkdir()
    (root / "client").mkdir()
    for name in demo.FIXTURE:
        shutil.copyfile(source / name, root / "fixture" / name)
    helpers = demo.harness(root / "fixture")
    with demo.browser_profile(helpers) as (browser, private):
        assert browser.parent == Path("/tmp") and browser.stat().st_mode & 0o777 == 0o700
        assert Path(private["TMPDIR"]) == browser / "tmp"
        assert Path(private["HOME"]) == browser / "home"
        address = Path(private["TMPDIR"]) / "org.chromium.Chromium.XXXXXX" / "SingletonSocket"
        assert len(os.fsencode(address)) + 1 <= 108
    assert not browser.exists()
    print("PASS private browser profile, Chromium socket length and profile cleanup")
    sprint = source.parents[2]
    if demo.browser_entry(sprint).is_file():
        runtime = demo.runtime(sprint, helpers)
        assert runtime["chromiumExecutable"]["path"] == str(helpers.chromium_binary(demo.BROWSER))
        assert runtime["chromiumExecutable"]["sha256"] != runtime["chromiumSha256"]
        assert runtime["playwright"]["entrySha256"] == helpers.sha256(demo.browser_entry(sprint))
        print("PASS checksum Chromium wrapper, Chromium executable and stock Playwright")
    env = demo.configure(root, helpers)
    demo.settings_ok(root)
    for name in demo.WORK:
        assert (root / name).is_dir() and (root / name).stat().st_mode & 0o777 == 0o700
    assert env["HOME"] == str(root / "home") and env["PATH"] == str(root / "tools")
    assert "BLOOD_THREADS" not in env
    assert not {"SSH_AUTH_SOCK", "DBUS_SESSION_BUS_ADDRESS", "T3CODE_DEV_AUTH_TOKEN"} & set(env)
    print("PASS fresh synthetic home, XDG, no host profile, only local mock, telemetry off")

    def run(*args, stdin=""):
        p = subprocess.run(demo.restrict(root, *args), env=env, input=stdin,
                           cwd=root / "workspace", capture_output=True, text=True, timeout=6)
        if p.returncode:
            # Commands here use only test-created data.
            raise RuntimeError(f"{args[0]} returned {p.returncode}: " + p.stderr[:240])
        return p.stdout

    assert run(env["SHELL"], "-ilc", 'printf "%s" "$PATH"') == env["PATH"]
    assert run("/usr/bin/git", "rev-parse", "--abbrev-ref", "HEAD").strip() == "main"
    assert run("/usr/bin/date", "+%Z").strip() in {"PDT", "PST"}
    print("PASS filtered login shell, isolated git fixture, local time")
    # Verify what a real allowlisted child can read and write under the demo's Landlock rules.
    output = run(demo.NODE, "-e", """
      const fs = require('node:fs');
      fs.readFileSync('README.md');
      fs.readFileSync('/proc/self/stat');
      fs.readFileSync('/proc/self/status');
      fs.writeFileSync('allowed.txt','ok');
      function denied(f) {
        try { f(); return false; } catch (e) { return ['EACCES','EPERM'].includes(e.code); }
      }
      process.stdout.write(JSON.stringify([
        denied(()=>fs.readFileSync(process.argv[1])),
        denied(()=>fs.writeFileSync(process.argv[2],'changed')),
        denied(()=>fs.readFileSync('/usr/bin/true')),
        denied(()=>fs.readFileSync('/proc/' + process.ppid + '/stat')),
        denied(()=>fs.readFileSync('/proc/' + process.ppid + '/status')),
      ]))
    """, outside, root / "fixture/mock-acp.mjs")
    assert json.loads(output) == [True, True, True, True, True]
    print("PASS Landlock allows the launched process stats and denies the supervisor stats")
    group = next(row[4:] for row in Path("/proc/self/cgroup").read_text().splitlines() if row.startswith("0::/"))
    tree = Path("/sys/fs/cgroup")
    current = tree / group
    counters = [directory / name for directory in (current, *current.parents)
                if directory.is_relative_to(tree) for name in ("pids.max", "pids.current")
                if (directory / name).is_file()]
    rules = demo.restrict(root, demo.NODE)
    assert "path-beneath:read-file:/proc/self/cgroup" in rules
    assert "path-beneath:read-file:/proc/self/mountinfo" in rules
    expected = {"path-beneath:read-file:" + str(path) for path in counters}
    assert counters and {rule for rule in rules if ":/sys/fs/cgroup" in rule} == expected
    assert run(demo.NODE, "-e", """
      const fs = require("node:fs");
      fs.readFileSync("/proc/self/cgroup");
      fs.readFileSync("/proc/self/mountinfo");
      for (const file of process.argv.slice(1)) fs.readFileSync(file);
      process.stdout.write("ok");
    """, *counters) == "ok"
    print("PASS cgroup task budget metadata is available through file-specific read rules")
    assert (root / "workspace/allowed.txt").read_text() == "ok"
    assert demo.digest(root / "fixture/mock-acp.mjs") == demo.digest(source / "mock-acp.mjs")
    print("PASS Landlock workspace writes, fixture immutability, unrelated file and executable denial")
    path = root / "state/userdata/settings.json"
    settings = demo.read(path)
    config = settings["providerInstances"]["benchMock"]["config"]
    init = {"jsonrpc":"2.0", "id":1, "method":"initialize", "params":{"protocolVersion":1}}
    result = run(config["commandPath"], *config["commandArgs"], stdin=json.dumps(init)+"\n")
    assert json.loads(result)["result"]["protocolVersion"] == 1
    print("PASS mock ACP initialization over local stdio")
    # Hardening fields are reasserted when the server or a caller drops or weakens them.
    for change in ("active", "project", "telemetry", "missing-opt-out", "update-checks"):
        copy = json.loads(json.dumps(settings))
        if change == "active":
            copy["providerInstances"]["codex"]["enabled"] = True
        if change == "project":
            copy["projectSettingsOverrides"] = {"p":{"providerInstances":{"other":{"enabled":True}}}}
        if change == "telemetry":
            copy["telemetryTier"] = "full"
        if change == "missing-opt-out":
            del copy["enableProviderUpdateChecks"]
        if change == "update-checks":
            copy["enableProviderUpdateChecks"] = True
        demo.save(path, copy)
        demo.settings_ok(root)
        repaired = demo.read(path)
        assert repaired["telemetryTier"] == "off" and repaired["enableProviderUpdateChecks"] is False
        assert repaired["autoUpdateProviders"] is False and repaired["agentFeedback"] == {"mode": "off"}
        assert repaired["providerInstances"]["codex"]["enabled"] is False
        assert repaired["providerInstances"]["benchMock"]["usageAccess"] == "denied"
        assert repaired.get("projectSettingsOverrides", {}).get("p", {}).get("providerInstances") is None
        print("PASS reasserted " + change)
    copy = json.loads(json.dumps(settings))
    copy["providerInstances"]["benchMock"]["config"]["commandPath"] = "unapproved"
    demo.save(path, copy)
    try:
        demo.settings_ok(root)
    except RuntimeError:
        pass
    else:
        raise AssertionError("Unexpected unapproved command allowed")
    demo.save(path, settings)
    print("PASS reject command changes and reassert hardening settings")
    assert demo.SCOPES == ("orchestration:read", "orchestration:operate")
    assert all("#token=" not in str(arg) for arg in demo.tmux(root, "new-session"))
    print("PASS scoped pairing policy, no pairing material in tmux command")
