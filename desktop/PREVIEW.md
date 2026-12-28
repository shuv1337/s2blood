# S2Blood native Mac preview

This is a locally runnable, inert preview, not an S2Code replacement. It never connects a real provider, reads an account, sends files, or uses Codex quota. The Codex-shaped and ACP v1 subprocesses are the enclosed native binary in fixture-only mode. They never invoke a tool, run a shell, or open a socket. OpenCode v2 is an additional inert subprocess: it serves a one-turn HTTP/SSE fixture on an ephemeral loopback port. The parent gives the child a fresh nonce via inherited stdio and every request must present it. There is no external endpoint option or provider authentication.

## Launch

Run these commands from the extracted package root. The .24 proof archive ships
`S2Blood-Preview.app`. The local packaging script stages `S2Blood.app`. Use the
explicit preview arguments below. A bare executable launch expects a fixture
journal. Keep `desktop` set in this shell for the later examples.

```sh
desktop=./S2Blood-Preview.app/Contents/MacOS/S2Blood
if [ ! -x "$desktop" ]; then desktop=./S2Blood.app/Contents/MacOS/S2Blood; fi
test -x "$desktop" || { echo "Missing desktop executable" >&2; exit 2; }
root=$(mktemp -d)
chmod 700 "$root"
root=$(cd "$root" && pwd -P)
owner=your-local-preview-id
printf '%s\n' '{"op":"init"}' | ./bin/s2blood preview "$root" "$owner" --inert
"$desktop" --preview "$root" "$owner" --inert
```

To check the initial selection without opening a window, run
`"$desktop" --preview-inspect "$root" "$owner" --inert` after init. This reads
the same workspace as the window and reports the revision, selected thread,
next held job and whether that job requires the scoped approval preview. A
fresh workspace has revision zero, empty IDs and no approval requirement.
The command creates no fixture and refuses an unknown owner or missing root.

Use a new empty directory for init. No project directory, service, user database, default config, or installed app is migrated. The database is `s2blood-preview.sqlite` inside the explicit root, guarded by a local owner-only lock. Paths and the owner are explicit on every entry point. IDs are lowercase ASCII letters, digits and hyphens, up to 48 bytes. User-facing thread IDs and titles are configurable. The root must be a canonical absolute path owned by you with mode 0700; database/lock use mode 0600, with an SQLite owner identity and schema gate. This is process-local same-OS-user protection, not a sandbox for hostile code as the same OS account.

In the native window, create a thread with an ID and title, enter a synthetic prompt, select Codex (Low), ACP v1 (Ask), or OpenCode (Inert), then Queue and Start next. Start next and Cancel next follow the saved queue order for the selected thread. The timeline keeps its original order. If the next job changed outside the window, the first action refreshes the queue and leaves both jobs untouched. Review the new target before trying again. A queued job captures the provider at queue time. A gated job stays queued after a provider change. Start next directs you to the scoped approval preview before launching any worker. Cancel next remains available. Cancel applies only to a held job and Start is explicit. The native window supervises short isolated subprocesses without blocking UI input and keeps the selected running job eligible for Stop. Archive/reopen removes no data. A crash after claim leaves a blocked claim and calls for inspection rather than restarting it.

Attachments are local and thread-level in this preview. Put only a synthetic `.bin` file inside the owner-only root, give it mode 0600, compute `shasum -a 256`, and enter its basename and expected digest. The preview validates the digest and links exact bytes to the selected thread. No attachment is sent to a provider. This does not expose a system file picker or attach contents to a specific provider turn.

## CLI and bounded local server

`./bin/s2blood preview ROOT OWNER --inert` takes exactly one JSON record on stdin. Optional `preview-serve` instead accepts up to 128 newline-delimited requests per invocation on inherited stdin/stdout; the workspace server itself has no network listener. Only the optional inert OpenCode child creates one ephemeral local loopback listener. The GUI uses the same native storage/operation contract and does not require a daemon.

Examples, as individual NDJSON requests:

```json
{"op":"snapshot"}
{"op":"create","id":"thread-create-1","thread":"scratch-one","title":"Scratch One","provider":"codex"}
{"op":"select","id":"profile-1","thread":"scratch-one","provider":"acp"}
{"op":"queue","id":"enqueue-1","thread":"scratch-one","job":"run-1","prompt":"My synthetic test"}
{"op":"start","id":"start-1","thread":"scratch-one","job":"run-1"}
{"op":"rename","id":"rename-1","thread":"scratch-one","title":"Scratch Renamed"}
{"op":"archive","id":"archive-1","thread":"scratch-one"}
{"op":"reopen","id":"reopen-1","thread":"scratch-one"}
```

An exactly repeated command ID returns its saved result. Reusing the ID with another body or seat is refused. If the saved reply to a simple command such as a queue or reorder has the wrong shape, replay fails without running it again. The local transcript/replay has bounded storage and no real model execution, full settings catalog, external auth, project/worktree integration, or stock-server compatibility guarantee. This bundle is ad-hoc signed and not notarized.

## Active Stop in preview schema v2

This preview uses a fresh schema v2 private workspace. The already packaged `523b2bb` archive remains schema v1 and unchanged; no migration is attempted. Use an empty scratch root for schema v2.

The native CLI `start` command keeps one supervised inert child after its verified first output. From a different Terminal or local CLI connection, inspect a snapshot for the exact running job; send a Stop request restricted to the same root and owner:

```json
{"op":"stop","id":"stop-1","thread":"scratch-one","job":"run-1"}
```

Stop is a durable request; it is not proof the child stopped. The original start command or a later snapshot shows `stopped` only after the child returns the exact protocol cancellation terminal evidence and is reaped. Duplicate IDs return the same receipt, conflicting or already finishing jobs are refused, and a stale active claim cannot launch a second child. A crash after a running receipt is recorded leaves an ambiguous claim, with no automatic replay or fabricated terminal result. In schema v2 the native window starts its own bounded coordinator without blocking native input. Stop running appears only for the selected, locally owned running job; an independent CLI or another thread stays unaffected. The window reads durable state and shows a verified stopped/completed result only after the coordinator exits and that exact durable job receipt agrees. Closing asks the owned turn to stop within a bound and does not invent a terminal result if cleanup cannot be proved. The packaged schema v1 archive does not include this new desktop behavior.


## OpenCode (Inert)

Selecting this backend stores its affinity in the next queued job. Start exercises the pinned stock-shaped OpenCode v2 model catalogue, session creation, deny-all permissions, instructions entry, prompt admission and ordered SSE events. The native peer echoes the synthetic prompt as assistant progress; it adds “OpenCode fixture received.” only on verified success. A Stop needs both the interrupt acknowledgment and a correlated SSE interruption terminal, then EOF and a clean child exit. A killed coordinator leaves the existing claim fenced. This preview does not reconnect to or replay an ambiguous provider turn. The standalone fixture baseline includes recorded-history reconciliation separately; it is not enabled in the preview.


## Optional native loopback WebSocket

With this archive, initialize a fresh owner-private root, then create two explicit preview threads such as `alpha` and `beta` through the CLI or desktop. Run:

```sh
./bin/s2blood preview-ws "$root" "$owner" alpha beta --inert
```

This is a ten-second test invocation with two independent thread-scoped ephemeral grants printed to private stdout. Keep that output private. It accepts one active loopback client per seat, tests stock-shaped snapshot/replay, title update, explicit queued text, Start and exact owned Stop, and exposes scoped attachment metadata for verification. It is not a general network service or remote desktop launcher. Attachments remain locally imported and cannot be sent through the WebSocket. There is no real provider, user-data import, external binding, auth integration or automatic replay. Earlier preview roots remain usable in their original local mode, but only a fresh root initialized here has the feed needed for this test.


### Attach the native window to one existing loopback grant

The normal `--preview ROOT OWNER --inert` launch above is unchanged. To try the separate loopback window, hand just one seat from the daemon's private launch record to:

```sh
"$desktop" --preview-loopback --inert < private-seat.ndjson
```

The supplied file can be replaced by a private pipe and must contain exactly one JSON line with `fixture:true`, `thread`, `port` and `token` from that seat. Keep the grant private and discard it after the test. The window does not get the database path or owner ID. Open the authorized scope, then use Queue, Start next, Stop owned or Reconnect selected. Start next is available only when the job composed in this window heads the saved queue. The window checks again before sending Start. If another job moved ahead, review the queue and move the intended job first. Cancel selected still applies to the selected held job. Reconnect uses the last confirmed ACK, reuses the still-running daemon's seat and receives only missing events; it does not submit commands again. It stops working when the daemon ends or the grant is invalid, and doesn't silently switch to a local workspace. A second client must be present to start the two-seat fixture; run a second window with the other grant, or use the independent fixture client. This is a short developer smoke path, not remote log-in or real provider use.

### Recover the same window after the loopback daemon is replaced

Start the opt-in window with a path for an optional replacement handoff. The initial grant still arrives through private stdin:

```sh
"$desktop" --preview-loopback-recover /absolute/private-dir/renewed-seat.ndjson --inert < initial-seat.ndjson
```

The handoff directory must be canonical, owned by you and mode 0700. Place the renewed grant for **the same thread** in that directory as a single-link regular file mode 0600, atomically replacing the designated file. Use **Use renewed grant** in the existing window after the replacement daemon is listening. The window doesn't automatically follow or retry new grants, never prints the token, and resumes from the last server-confirmed ACK. Stale, foreign, symlinked and non-private handoffs are refused. If the original worker died, **Last seen running (fenced)** is historical, not a live status: the new owner doesn't start or stop that job and the controls stay unavailable. An unrelated run that really completed shows its independently verified result. There is no fallback to local storage, automatic command replay or real network login.

### Attach a private test file from the native loopback window

For this bounded developer preview, explicitly choose an owner-only client directory and exactly two local .bin filenames to show as selectable cards. Use synthetic files of 1 to 65,536 bytes. It is not a system-wide file browser or an unrestricted file picker. With the daemon running and a private seat handoff ready:

```sh
"$desktop" --preview-loopback-files /absolute/private-client-dir first.bin second.bin --inert < private-seat.ndjson
```

The client directory must be owned by you and mode 0700; the files must be regular, single-link, owner-only mode 0600. The window has no server data directory or owner ID. Select a named card and then **Attach selected**. The UI shows bytes acknowledged over the loopback socket and a verified attachment only after the server validates exact bytes and commits both the scoped file link and receipt. A disconnect discards uncommitted bytes. To try again, explicitly reselect the file and attach; an already committed identical label and digest is not linked again. A second seat cannot view, download or link the file, even if it knows the ID. Binary cards publish attachment metadata on the thread only. The general stock upload endpoint is not enabled.

### Try an inert approval in the scoped remote window

Provision a test thread with the native preview CLI using provider `codex-approval` or `acp-approval`. Use a fresh preview root from this revision, start the loopback daemon for that thread and a sibling, and open its explicit loopback grant in the normal remote window. Queue then Start. The native fixture peer sends the actual method shape for Codex command approval or ACP one-time permission. After the verified pending event reaches the authorized window, **Approve once** and **Deny** are actionable. Stop or expiry cancels the request without executing anything. The result is a fixed inert receipt, never a real tool action. The exact run/approval ID and peer request are bound durably. Reconnect on the same daemon can recover pending state; another scope or a daemon that doesn't own the live run cannot answer it. An exact duplicate returns the original command receipt without acting again. An old decision sent under a different command ID, an “always allow” attempt, or a mismatched request fails closed. The local-only Start route does not launch these gated presets; they are restricted to the scoped loopback preview.


### Try one inline PNG with the inert ACP preset

Provision a test thread with provider `acp-image` using the native preview CLI.
For this preview only, use the exact bundled synthetic image bytes below, not your own files:

```sh
printf '%s' 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGP4/x8AAwAB//wl3FEAAAAASUVORK5CYII=' \
  | /usr/bin/base64 -D > /absolute/private-client-dir/test.png
chmod 600 /absolute/private-client-dir/test.png
"$desktop" --preview-loopback-files /absolute/private-client-dir first.bin test.png --inert < private-seat.ndjson
```

Click the PNG card, **Attach selected**, type an inert prompt, then **Queue** and
**Start next**. A successful send consumes the draft reference; a later text-only
prompt sends no image. The preview checks exact MIME and SHA-256, proves scope and
advertised image capability, and passes the PNG as inline base64 to the local inert
ACP child. It shares no client file path. Other images, binary references, URI
attachments and real providers are deliberately unsupported.

### Read-only history alongside the local preview

The same regular native app can present a two-mode launcher:
`S2Blood --preview-launcher /absolute/private/workspace fixture-owner /absolute/private/history --inert`.
Select **Local workspace** for the existing inert preview or **Synthetic frozen history**
to browse a detached archive imported as described in [MIGRATION_SYNTHETIC.md](MIGRATION_SYNTHETIC.md).
The launcher opens only the chosen location. The history window has no composer,
provider, approval, or resume controls. Close the window and relaunch to switch modes.
Existing direct local, loopback, and isolated WSS research entrypoints remain separate.
