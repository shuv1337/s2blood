# S2Blood local integration checks

The server comes from T3lood at `b7abeb94d7a330656937eb180d4d5166b08e6d9d`.
The client and reference server come from the same detached S2Code checkout at
`819d33588f557bae09925fd91edb656095f67904`. The native command is still named
`t3b` and reports the T3lood protocol pin `0.1.18-nightly.20261221.6559`.
Use the release's Git revision and SHA-256 to identify the build.

All the commands below use the sprint's private local sprint workspaces. Run them
from the S2Blood checkout. Keep real user profiles, provider programs and account
data outside these fixtures. The only agent allowed in the browser demo is the
local ACP mock.

## Check the client contract offline

```bash
sprint=${S2BLOOD_SPRINT_DIR:?}
astra="$sprint/astra"
suite="$sprint/bench-src/harness/s2code"
stock="$sprint/s2code-stock"
"$astra/bin/check-contract"
"$astra/bin/stock-node" harness/schema-check.mjs \
  "$sprint/bench/sol-stock-schema/generated/statev2.sqlite"
"$astra/bin/stock-node" harness/s2blood/outbox-check.mjs
"$astra/bin/demo-check-offline"
```

The contract check compares the T3 tag with the S2Code pin and checks settings
defaults against the stock Effect decoder. The database check replays migrations
and compares the SQLite objects, ledger names and projection metadata. The outbox
check compares the native SQL with stock's in-memory queue service. The demo
check runs a mock over stdio and exercises the restricted filesystem and tool list.

To regenerate the request table in a disposable source checkout, use Node 26
with the pinned stock dependencies installed. The generator writes
`src/payload_data.blood`. Check its diff before saving any changes.

```bash
S2CODE_SOURCE="$stock" node harness/gen-payload.mjs
```

## Test a release

Use the frozen revision from a build log under `$astra/logs`. A source check or
`--list` only verifies inputs or selects tests. The actual native tests require
the host gate with no competing builds or backup jobs and a one-minute load
below 6. The sprint wrappers run at nice 19 with two build CPUs and a synthetic
home. Keep the 0.0.19 and 0.0.25 toolchains, package locks and release directories
separate.

```bash
# Set ref to the full frozen commit recorded by the coordinator.
"$astra/bin/build19" "${ref:?}" && "$astra/bin/test19" "$ref"
```

The test wrapper writes synthetic requests and native output in its printed
fixture directory. Recheck them with the full diagnostic comparator in this tree.
A nonzero exit means the decision, exact error text, coverage or reply count differs.
The JSON file records mismatches by method and one-based fixture line number.

```bash
T3B_CASES="${fixture:?}" "$astra/bin/stock-node" harness/payloads.mjs check
```

Supply the SHA-256 from the verified build receipt for the next command. It
runs the release on an empty store, a copy of the stock-created database, and a
database with a project created by pristine T3lood. Each command runs in a fresh
process. Pairing and session values stay inside temporary fixtures. Only the
public record IDs are passed to the revoke commands.

```bash
nice -n 19 taskset -c 0,1 python -I -B harness/s2blood/release_test.py "$sprint" \
  --upstream-sha256 940c1fc2dddaafc6178917094d35e6e6e7ba329a226ca2568c4c69807fa391a5 \
  --candidate "019-$ref" --candidate-sha256 "${release_sha:?}"
```

Repeat with `--history` for the migration checks. Each case starts twice. A
refusal must give the expected reason, leave the logical SQLite dump unchanged
and pass both integrity and foreign key checks. A permitted upgrade must retain
the seeded message and match the stock schema and migration ledgers. Omitting
both candidate arguments tests only the pristine upstream executable.

Run the first command again with `--stock-readback` to take SQLite backups
after project creation, rename and removal. The pinned S2Code persistence layer
opens each backup. Its project store and event store must decode the sidebar
state and all project events in order. These checks also verify that event
and project identifiers survive each step. The stock migrations run only on
the disposable backups.

Some histories before migration 188 need the stock Markdown reindexer. The
native server refuses to modify affected databases. Use stock on a separate
copy first. Never point these commands at live user data.

Check the 18 home directory fixtures against S2Code's ownership rules with
the same frozen executable and the exact release hash.

```bash
nice -n 19 taskset -c 0,1 python -I -B "$astra/bin/test-homes" "019-$ref" "${release_sha:?}"
```

The 0.0.25 side port uses `test25`, `build25` and `025-$ref`, with its own
revision, lock, dependencies and checksum. On Linux it uses the glibc
working-directory action from the platform adapter for child processes.
Keep the source directory and the server's data directory separate.

## Run matched browser and load tests

Follow `$suite/README.md` and the preregistered definitions under
`$sprint/reports/SOL-PREREGISTRATION.md`. Use the same build receipt, client
tree, harness, mock provider, stock fixture, browser and CPU assignment in both
arms. For the December 28 run, the stock build receipt is
`$sprint/bench/stock-build-reviewed/receipt.json`. It records the coordinator's
build attestation, the full package file list and the observed checksums.

Start with isolated loopback preflight, then run all four smoke cells before
timing. Keep failed rows and retry in new output directories. Each timing arm
uses a new server process and synthetic database. Inspect the actual browser
journey separately from the concurrency 1 and 8 HTTP results. Only the measured
host, data, transport and mock workload are covered by those results.

The .19 timing used harness v20 at `a840309af5a9a28115564343ae504b4701d76038`.
Harness v23 at `3f7ea71f88b7dacf67a3d10e39d4b5b2c87d853a` checks listener
ownership after the socket is bound, including when access to a child file
descriptor is transiently denied. Use a single pinned harness for both
arms, smoke, measurement and staging. For .25, replace `019-` with `025-`
in the binary path and supply that release’s commit and checksum.

For either version, use the registered host gate and an isolated network
namespace with only loopback up. Start from the sprint paths above in Bash.
Use a separate run directory for each attempt. These commands assume the
reviewed stock package and client tree are already present.

```bash
run="repeat-$(TZ=America/Los_Angeles date +%Y%m%d-%H%M%S)-$$"
smoke="$sprint/bench/smoke-$run"
timing="$sprint/bench/timing-$run"
shared=(--stock "$stock" --candidate "$astra/run/019-${ref:?}/t3b"
        --candidate-commit "$ref" --candidate-sha256 "${release_sha:?}"
        --stock-build "$sprint/bench/stock-build-reviewed/receipt.json"
        --stock-fixture "$sprint/bench/sol-stock-schema/generated" --gate-wait 300 --admit-load 4.8)
python -B "$suite/bench.py" preflight &&
python -B "$suite/bench.py" smoke "${shared[@]}" --out "$smoke" &&
python -B "$suite/bench.py" measure "${shared[@]}" --smoke "$smoke" --out "$timing" \
  --pair-start-wait 1800 --max-pair-attempts 12 &&
python -B "$suite/bench.py" summarize "$timing"
```

A run needs 12 complete pairs and passing correctness checks. Review all
guardrails and paired intervals in `summary.json` before drawing conclusions.
Keep the manifest, admission and status logs, raw per-request CSV files, and
resource traces together with the summary.

## Operate a verified local demo

After testing, use a fresh private directory directly under the sprint and
the same binary and stock client that passed smoke. The launcher checks
receipt hashes, binds a reserved high port on `127.0.0.1`, runs in a separate
tmux session, and checks the listener's owner. The verification command
pairs an isolated browser, creates a project and thread, sends through the
stock composer, checks the mock reply and reloads the page.

The Linux launcher reads its own cgroup and mount information plus the
`pids.max` and `pids.current` files in its cgroup and ancestors. Blood
uses those limits to schedule background jobs. Without those read rules,
the server can bind its socket and still stall before the first HTTP reply.
Keep the scope to those files and private fixture directories.

Use an empty directory for each synthetic base. The fixture helper creates
the S2Code ownership marker before writing settings. An occupied custom
`--base-dir` without proof of ownership is refused. Never mark an existing
profile as a test fixture. Browser verification uses a separate private
temporary profile with a short path for Chromium's Unix socket. The helper
removes the profile when the check ends.

```bash
demo=harness/s2blood/demo.py
# Use a fresh path. Stage creates it and refuses an existing session.
root="$sprint/demo-$(date +%s)"
python -I -B "$demo" stage "$root" --smoke "${smoke:?}" --binary "$astra/run/019-$ref/t3b"
python -I -B "$demo" start "$root"
python -I -B "$demo" verify "$root"
python -I -B "$demo" status "$root"
```

If the sprint handoff gives a staged directory with a `control` command,
skip staging. Run `"$root/control" status` or `"$root/control" pair` there.
The wrapper selects the launcher from the matching source revision.
Use `"$root/control" stop` to shut down only that demo.

Use `status` for the current localhost address and PID. In a private local
local terminal, run `python -I -B "$demo" pair "$root"` and open the
returned one-use URL in a fresh private browser window on that host. The
five-minute link grants only orchestration read and operate permissions.
Keep it out of chat and logs. No provider login is needed.

To stop the demo, run `python -I -B "$demo" stop "$root"`. This checks the
recorded PID, executable and listener before stopping the isolated server.
The synthetic state stays under the private directory. No stock service
change or database rollback is needed.
