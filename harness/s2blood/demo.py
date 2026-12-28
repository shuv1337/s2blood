#!/usr/bin/env python3
"""A private local demo of the smoke-tested binary. Use python -I -B."""
import argparse
import contextlib
from datetime import datetime
import hashlib
import http.client
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from zoneinfo import ZoneInfo

HERE = Path(__file__).resolve().parent
STOCK = "819d33588f557bae09925fd91edb656095f67904"
NODE = Path("/usr/bin/node").resolve()
BROWSER = Path("/usr/bin/chromium").resolve()
HOST = "127.0.0.1"
SCOPES = ("orchestration:read", "orchestration:operate")
SESSION = "s2blood-demo-20261228"
WORK = ("home", "config", "cache", "xdg-state", "data", "tmp", "runtime", "workspace", "state")
TOOLS = ("git", "sh", "env", "id", "getent", "uname", "dirname", "readlink", "grep", "tr", "xargs", "date", "node")
FIXTURE = ("bench.py", "mock-acp.mjs", "mock-mcp.mjs", "mcp-events.mjs", "rpc.mjs", "parity.mjs")


def check(ok, message):
    if not ok:
        raise RuntimeError(message)


def stamp():
    return datetime.now(ZoneInfo("America/Los_Angeles")).isoformat(timespec="seconds")


def digest(path):
    with path.open("rb") as data:
        return hashlib.file_digest(data, "sha256").hexdigest()


def save(path, data):
    temp = path.with_suffix(".new")
    temp.write_text(json.dumps(data, indent=2) + "\n")
    temp.replace(path)


def read(path):
    return json.loads(path.read_text())


def harness(directory):
    spec = importlib.util.spec_from_file_location("s2bench", directory / "bench.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def browser_entry(sprint):
    return sprint / "s2code-stock/apps/server/node_modules/playwright-core/index.mjs"


def runtime(sprint, helpers):
    executable = helpers.chromium_binary(BROWSER)
    entry = browser_entry(sprint)
    return {"nodeSha256": digest(NODE), "chromiumSha256": digest(BROWSER),
            "chromiumExecutable": {"path": str(executable), "sha256": digest(executable)},
            "playwright": {"entrySha256": digest(entry),
                           "manifestSha256": digest(entry.with_name("package.json"))}}


def validate(root, smoke, binary):
    sprint = root.parent
    bench = sprint / "bench-src/harness/s2code"
    assets = sprint / "s2code-stock/apps/server/dist/client"
    check(smoke.is_relative_to(sprint / "bench"), "Only isolated smoke receipts can be used")
    check(binary.is_relative_to(sprint / "astra/run"), "Expected an isolated release artifact")
    manifest = read(smoke / "manifest.json")
    check(manifest["stockCommit"] == STOCK, "Stock revision mismatch")
    check(re.fullmatch("[a-f0-9]{40}", manifest["candidateCommit"]), "Missing candidate revision")
    check(manifest["candidateSha256"] == digest(binary), "Different candidate executable")
    for name in FIXTURE:
        check(digest(bench / name) == manifest["harness"][name], "Smoke fixture changed")
    helpers = harness(bench)
    for key, value in runtime(sprint, helpers).items():
        check(manifest.get(key) == value, f"Client runtime changed since smoke ({key})")
    check(helpers.tree_manifest(assets) == manifest["assets"], "Stock client changed since smoke")
    receipts = helpers.require_receipts(smoke, manifest)
    return assets, bench, manifest, receipts


def harden(root, settings):
    """Reassert every hardened fixture setting; the server may rewrite or normalize the file."""
    settings.update({
        "environmentName": "S2Blood local test",
        "defaultRuntimeMode": "approval-required",
        "defaultModelSelection": {"instanceId": "benchMock", "model": "bench-fixed"},
        "agentFeedback": {"mode": "off"},
        "enablePreviewTunnel": False,
        "enableAgentBrowserAccess": False,
        "keepAwakeWhileAgentsWork": False,
        "telemetryTier": "off",
        "enableProviderUpdateChecks": False,
        "autoUpdateProviders": False,
    })
    settings["mcpServers"] = {}
    settings["textGenerators"] = {}
    settings["projectSettingsOverrides"] = {}
    instances = settings.setdefault("providerInstances", {})
    for name in ("codex", "claudeAgent"):
        if not isinstance(instances.get(name), dict):
            instances[name] = {"driver": name}
        if "driver" not in instances[name]:
            instances[name]["driver"] = name
    for name, provider in instances.items():
        if not isinstance(provider, dict):
            continue
        if name != "benchMock":
            provider["enabled"] = False
        provider["usageAccess"] = "denied"
    return settings


def configure(root, helpers):
    env = helpers.private_env(root, str(NODE))
    env.update({"T3CODE_ENVIRONMENT_MACHINE_KIND": "server", "GIT_TERMINAL_PROMPT": "0",
                "T3CODE_TAILSCALE_SERVE": "false", "T3CODE_LAN": "false",
                "T3CODE_NO_BROWSER": "true"})
    check(not set(os.listdir(root / "tools")).intersection(helpers.EXTERNAL_TOOLS), "Unsafe tool path")
    check(env["T3CODE_TELEMETRY_ENABLED"] == "false" and env["T3CODE_OTEL_SDK_DISABLED"] == "true"
          and env["T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD"] == "false", "Missing opt-outs")
    state = root / "state"
    state.mkdir(mode=0o700)
    helpers.write_fixture_settings(state, str(NODE))
    path = state / "userdata/settings.json"
    save(path, harden(root, read(path)))
    workspace = root / "workspace"
    workspace.mkdir(mode=0o700)
    (workspace / "README.md").write_text(
        "# S2Blood test workspace\n\nOnly a synthetic, deterministic ACP fixture is enabled.\n")

    def git(*args):
        subprocess.run(["/usr/bin/git", "-C", workspace, *args], env=env,
                       stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, check=True)

    git("init", "--quiet", "--initial-branch=main")
    git("add", "README.md")
    git("-c", "user.name=S2Blood local", "-c", "user.email=demo@example.invalid",
        "commit", "--quiet", "-m", "Initialize local test fixture")
    return env


def settings_ok(root):
    """Fail closed: never repair tampering here; configure() writes the hardened file once."""
    path = root / "state/userdata/settings.json"
    settings = read(path)
    check(settings.get("environmentName") == "S2Blood local test", "Unexpected environment name")
    check(settings.get("defaultRuntimeMode") == "approval-required", "Unexpected runtime mode")
    check(settings.get("defaultModelSelection") == {"instanceId": "benchMock", "model": "bench-fixed"},
          "Unexpected default model")
    check(settings.get("agentFeedback") == {"mode": "off"}, "Agent feedback is not off")
    check(settings.get("enablePreviewTunnel") is False, "Preview tunnel is enabled")
    check(settings.get("enableAgentBrowserAccess") is False, "Agent browser access is enabled")
    check(settings.get("keepAwakeWhileAgentsWork") is False, "Keep awake is enabled")
    check(settings.get("telemetryTier") == "off", "Telemetry is enabled")
    # Missing enableProviderUpdateChecks defaults to true in both server implementations.
    check(settings.get("enableProviderUpdateChecks") is False, "Provider update checks are enabled or missing")
    check(settings.get("autoUpdateProviders") is False, "Automatic provider updates are enabled or missing")
    check(settings.get("mcpServers") in (None, {}), "Unexpected MCP server")
    check(settings.get("textGenerators") in (None, {}), "Unexpected text generator")
    check(settings.get("projectSettingsOverrides") in (None, {}), "Unexpected project settings override")
    instances = settings.get("providerInstances")
    check(isinstance(instances, dict), "Missing provider instances")
    for name in ("codex", "claudeAgent"):
        entry = instances.get(name)
        check(isinstance(entry, dict) and entry.get("driver") == name and entry.get("enabled") is False and entry.get("usageAccess") == "denied",
              f"Built-in provider {name} is not explicitly disabled and denied")
    for name, provider in instances.items():
        check(isinstance(provider, dict), f"Malformed provider {name}")
        check(provider.get("usageAccess") == "denied", f"Provider {name} usage access is not denied")
        if name != "benchMock":
            check(provider.get("enabled") is False, f"Unexpected enabled provider {name}")
    check({k for k, v in instances.items() if v.get("enabled") is True} == {"benchMock"}, "Unexpected enabled provider")
    active = instances.get("benchMock")
    check(isinstance(active, dict) and active.get("enabled") is True and active.get("driver") == "acpRegistry" and not active.get("environment") and active.get("config") == {
        "source": "local", "commandPath": str(NODE), "commandArgs": [
            str(root / "fixture/mock-acp.mjs"), str(root / "tmp/release-queued-turn"), "benchMock"]},
          "The local agent is not the approved mock")


def stage(root, smoke, binary):
    check(not root.exists(), "A new session needs a fresh directory")
    assets, bench, manifest, receipts = validate(root, smoke, binary)
    root.mkdir(mode=0o700)
    (root / "fixture").mkdir(mode=0o700)
    for name in FIXTURE:
        shutil.copyfile(bench / name, root / "fixture" / name)
    shutil.copyfile(binary, root / "t3b")
    (root / "t3b").chmod(0o500)
    shutil.copytree(assets, root / "client")
    helpers = harness(root / "fixture")
    env = configure(root, helpers)
    settings_ok(root)
    check(helpers.tree_manifest(root / "client") == manifest["assets"], "Stock copy mismatch")
    save(root / "environment.json", env)
    save(root / "inputs.json", {
        "created": stamp(), "candidateCommit": manifest["candidateCommit"],
        "candidateSha256": manifest["candidateSha256"], "stockCommit": STOCK,
        "nodeSha256": manifest["nodeSha256"], "chromiumSha256": manifest["chromiumSha256"],
        "chromiumExecutable": manifest["chromiumExecutable"], "playwright": manifest["playwright"],
        "assets": manifest["assets"], "fixture": {k:manifest["harness"][k] for k in FIXTURE},
        "receipts": receipts, "smoke": str(smoke),
    })
    print(f"Staged {manifest['candidateCommit']} in {root}")


def checked(root, *, launch=False):
    check(root.is_dir() and root.stat().st_uid == os.getuid() and root.stat().st_mode & 0o077 == 0,
          "The session directory must be owned and private")
    data = read(root / "inputs.json")
    check(data["stockCommit"] == STOCK and data["candidateSha256"] == digest(root / "t3b"),
          "Release artifact changed")
    for name in FIXTURE:
        check(data["fixture"][name] == digest(root / "fixture" / name), "Test fixture changed")
    helpers = harness(root / "fixture")
    if launch:
        for key, value in runtime(root.parent, helpers).items():
            check(data.get(key) == value, f"Runtime mismatch ({key})")
        check(helpers.tree_manifest(root / "client") == data["assets"], "Stock bundle mismatch")
        settings_ok(root)
    return helpers


def restrict(root, program, *args):
    # Per-process Landlock, inherited by children. Only synthetic data directories are writable.
    cmd = ["/usr/bin/setpriv", "--no-new-privs", "--landlock-access", "fs"]

    def grant(rights, path):
        target = Path(path)
        if target.exists():
            # setpriv must resolve /proc/self in the process that will exec the server.
            if target.parent != Path("/proc/self"):
                target = target.resolve()
            cmd.extend(["--landlock-rule", f"path-beneath:{rights}:{target}"])

    ro = "read-file,read-dir"
    rw = ro + ",write-file,remove-dir,remove-file,make-dir,make-reg,make-sock,make-fifo,make-sym,refer,truncate"
    for leaf in WORK:
        grant(rw, root / leaf)
    for path in (root / "client", root / "fixture", "/usr/lib", "/usr/share/zoneinfo", "/usr/share/git-core"):
        grant(ro, path)
    for path in ("/etc/ld.so.cache", "/etc/ssl/openssl.cnf", "/etc/localtime", "/etc/hosts", "/etc/nsswitch.conf",
                 "/proc/meminfo", "/proc/cpuinfo", "/proc/loadavg", "/proc/stat", "/proc/uptime",
                 "/proc/self/stat", "/proc/self/status", "/dev/urandom", "/dev/random"):
        grant("read-file", path)
    # Blood needs the cgroup's task budget to schedule all of the server's long-lived jobs.
    tree = Path("/sys/fs/cgroup")
    groups = Path("/proc/self/cgroup").read_text().splitlines()
    relative = next((line[4:] for line in groups if line.startswith("0::/")), None)
    check(relative is not None, "Expected the host's unified cgroup hierarchy")
    local = (tree / relative).resolve()
    check(local.is_relative_to(tree), "Unexpected cgroup path")
    grant("read-file", "/proc/self/cgroup")
    grant("read-file", "/proc/self/mountinfo")
    while local.is_relative_to(tree):
        for counter in ("pids.max", "pids.current"):
            grant("read-file", local / counter)
        local = local.parent
    grant("read-file,write-file", "/dev/null")
    for path in (root / "t3b", root / "tools/bash", "/usr/lib/ld-linux-x86-64.so.2",
                 *(Path("/usr/bin") / name for name in TOOLS)):
        grant("read-file,execute", path)
    return [*cmd, "--", str(program), *map(str, args)]


def launcher(root, *args):
    return restrict(root, root / "t3b", *args)


def tmux(root, *args):
    return ["/usr/bin/tmux", "-f", "/dev/null", "-S", str(root / "session.sock"), *args]


def owned(root, helpers):
    record = read(root / "running.json")
    pid, port = record["pid"], record["port"]
    process = Path("/proc") / str(pid)
    check(32768 <= port <= 65535 and process.exists() and (process / "exe").resolve() == root / "t3b",
          "No matching demo process")
    check(helpers.listener(pid, port), "Expected one loopback listener owned by the recorded process")
    check(record["origin"] == f"http://{HOST}:{port}", "Unexpected demo origin")
    return record


def start(root):
    helpers = checked(root, launch=True)
    helpers.host_check()
    check(not (root / "running.json").exists(), "Unexpected existing demo record")
    env = read(root / "environment.json")
    (root / "stopped.json").unlink(missing_ok=True)
    subprocess.run(tmux(root, "new-session", "-d", "-s", SESSION, "-c", str(root / "workspace"),
                        "/usr/bin/python", "-I", "-B", str(Path(__file__).resolve()), "_serve", str(root)),
                   env=env, check=True)
    deadline = time.monotonic() + 110
    while time.monotonic() < deadline:
        if (root / "running.json").is_file():
            return status(root)
        if (root / "stopped.json").is_file():
            break
        time.sleep(0.25)
    raise RuntimeError("Launch did not pass discovery. See stopped.json")


def serve(root):
    helpers = checked(root, launch=True)
    env = read(root / "environment.json")
    reservation, port = helpers.reservation()
    command = launcher(root, "serve", "--mode", "web", "--host", HOST, "--port", port, "--base-dir",
                       root / "state", "--no-browser", "--client", root / "client")
    child = None
    reason = "starting"

    def interrupted(_signal, _frame):
        raise SystemExit(0)

    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, interrupted)
    try:
        reservation.close()
        # Discard all program output, including the startup administrator code and QR.
        child = subprocess.Popen(command, cwd=root / "workspace", env=env, start_new_session=True,
                                 stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        reason = "discovery"
        helpers.wait_discovery(child, port, time.monotonic())
        check(helpers.listener(child.pid, port), "Loopback ownership failed")
        settings_ok(root)
        save(root / "running.json", {"pid": child.pid, "port": port, "started": stamp(), "tmux": SESSION,
            "origin": f"http://{HOST}:{port}", "workspace": str(root / "workspace"),
            "revision": read(root / "inputs.json")["candidateCommit"]})
        reason = "serving"
        while child.poll() is None:
            time.sleep(2)
            if child.poll() is not None:
                break
            settings_ok(root)
            check(helpers.listener(child.pid, port), "Lost listener ownership")
            inventory = helpers.process_inventory(helpers.process_tree(child.pid)["pids"])
            check(not inventory["unexpectedTools"], "Unexpected external tool")
    finally:
        if child is not None and child.poll() is None:
            helpers.stop_owned(child)
        (root / "running.json").unlink(missing_ok=True)
        save(root / "stopped.json", {"ended": stamp(), "phase": reason,
             "exit": child.returncode if child is not None else None})


def pair(root, record):
    # A fresh five-minute, two-scope link. No administrator link, token file, argument or log.
    command = launcher(root, "pair", "--base-dir", root / "state", "--ttl", "5m",
                       "--label", "S2Blood demo", *(item for s in SCOPES for item in ("--scope", s)))
    result = subprocess.run(command, env=read(root / "environment.json"), cwd=root / "workspace",
                            stdin=subprocess.DEVNULL, capture_output=True, timeout=25)
    m = re.search(rb"^Pairing URL: (http://127\.0\.0\.1:[0-9]+/pair#token=[^\s]+)$", result.stdout, re.M)
    check(result.returncode == 0 and m and m[1].decode().startswith(record["origin"] + "/pair#"),
          "Could not issue a fresh link for this localhost session")
    return m[1].decode()


def status(root):
    helpers = checked(root)
    record = owned(root, helpers)
    settings_ok(root)
    with contextlib.closing(http.client.HTTPConnection(HOST, record["port"], timeout=4)) as client:
        client.request("GET", "/.well-known/t3/environment")
        response = client.getresponse()
        check(response.status == 200 and json.loads(response.read()).get("orchestrationProtocolVersion") == 2,
              "Protocol 2 discovery failed")
    info = helpers.process_inventory(helpers.process_tree(record["pid"])["pids"])
    check(not info["unexpectedTools"], "Unexpected external tool")
    print(json.dumps({**record, "observed": stamp(), "protocol": 2, **info}))


def stop(root):
    helpers = checked(root)
    record = owned(root, helpers)
    os.kill(record["pid"], signal.SIGTERM)
    for _ in range(120):
        if not (root / "running.json").exists() and not Path(f"/proc/{record['pid']}").exists():
            check(not helpers.listener(record["pid"], record["port"]), "Demo port is still held")
            print("Stopped the isolated S2Blood process. Its synthetic data remains in", root)
            return
        time.sleep(0.25)
    raise RuntimeError("The recorded process has not exited")


@contextlib.contextmanager
def browser_profile(helpers):
    # Chromium creates its SingletonSocket below TMPDIR. The full sprint path
    # leaves too little of Linux's 108-byte Unix socket address for that name.
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="s2bv-") as directory:
        profile = Path(directory)
        env = helpers.private_env(profile, str(NODE))
        yield profile, env


def verify(root):
    helpers = checked(root, launch=True)
    record = owned(root, helpers)
    playwright = browser_entry(root.parent)
    check(playwright.is_file(), "Missing pinned Playwright")
    with browser_profile(helpers) as (profile, env):
        argv = [NODE, HERE / "demo-check.mjs", root, playwright, BROWSER]
        probe = subprocess.Popen(argv, env=env, cwd=profile, start_new_session=True,
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        try:
            output, _ = probe.communicate(input=json.dumps({"url": pair(root, record),
                "origin": record["origin"], "scopes": SCOPES}).encode(), timeout=150)
        finally:
            helpers.stop_owned(probe)
        data = json.loads(output)
        if probe.returncode or not data.get("ok"):
            raise RuntimeError("Stock browser verification failed at " + data.get("stage", "unknown"))
        safe = {key: data.get(key) is True for key in
                ("ok", "pinnedIndex", "paired", "protocol2", "composer", "reply", "reloaded")}
        check(all(safe.values()), "Incomplete stock-client evidence")
        save(root / "verified.json", {**safe, "observed": stamp(), **record})
        status(root)
        print(json.dumps(safe))


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["stage","start","_serve","pair","status","stop","verify"])
    parser.add_argument("root", type=Path)
    parser.add_argument("--smoke", type=Path)
    parser.add_argument("--binary", type=Path)
    args = parser.parse_args()
    root = args.root.resolve()
    check(root.parent.name.startswith("s2blood-sprint-") and root.name.startswith("demo-"),
          "Use a new demo-* directory directly under the sprint")
    if args.action == "stage":
        check(args.smoke and args.binary, "stage requires --smoke and --binary")
        stage(root, args.smoke.resolve(strict=True), args.binary.resolve(strict=True))
    elif args.action == "pair":
        check(sys.stdout.isatty(), "Run pair yourself in a private local terminal")
        print(pair(root, owned(root, checked(root))))
    else:
        {"_serve": serve, "verify": verify, "start": start, "stop": stop, "status": status}[args.action](root)


if __name__ == "__main__":
    main()
