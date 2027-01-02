# Blood Rune desktop

This workspace builds the native S2Blood client with Blood 0.0.28 or 0.0.26.
Run these commands from `desktop/`:

```sh
./build.sh check
./build.sh test
./build.sh --release -o s2blood-desktop
./s2blood-desktop
```

From the repo root, use `./desktop/build.sh`. The wrapper prefers installed
Blood 0.0.28, then 0.0.26, then `blood` on `PATH`; set `BLOOD` to choose a
specific binary.

On Linux, install Clang 19 or newer, a Vulkan driver, wgpu-native v29 and the
development packages for Wayland, XCB, xkbcommon, FreeType, HarfBuzz and
Fontconfig. The wrapper uses `tools/wgpu-clang` unless `BLOOD_CC` is set.
It finds `webgpu/webgpu.h`, `webgpu/wgpu.h` and `libwgpu_native` via
`WGPU_NATIVE_INCLUDE_DIR` and `WGPU_NATIVE_LIB_DIR`, `WGPU_NATIVE_PREFIX`,
the system prefixes (`/usr/local`, `/usr`), `pkg-config wgpu-native`, or
`~/.local/wgpu-native`. A prefix needs `include/` and `lib/` or `lib64/`.
For the fetched UI package, Blood accepts headers in system include roots:
if a custom install produces an “outside package root” error, install the
headers in `/usr/include` or `/usr/local/include` rather than symlinking them
from outside those roots. The library can still be selected separately with
`WGPU_NATIVE_LIB_DIR` and `WGPU_NATIVE_INCLUDE_DIR`.
`S2BLOOD_ALLOW_HEADLESS_STUB=1` allows builds without WebGPU for tests that
do not render. To verify the real renderer, run:

```sh
./s2blood-desktop --demo --headless-shot demo.png
```

## Connect

On first launch, Settings opens to **Environments**. Add a pairing code for
write access or a read-only bearer token for browsing. Both inputs are masked.
Pairing exchanges the one-use code for a bearer; the code is not saved. Reconnect
fetches a new ticket, reloads the shell and reopens the selected thread without
replaying writes. Remove closes and forgets the environment, deleting its managed
token file. An externally supplied token file is left where it is.

When a connection drops, the conversation shows a banner with its state and a
**Reconnect** button. The desktop reconnects by itself up to five times, after
about 1, 2, 5, 10 and 30 seconds, then waits for **Reconnect**. The count
starts again once a connection has held for ten seconds, so a server that
accepts and drops at once is not retried forever. A server that has sent
nothing for 45 seconds counts as dropped. Once the connection is back, the open
thread reloads.

If the server refuses the session (HTTP 401 or 403), the banner reads "Session
expired or revoked. Pair again in Settings." and nothing is retried. The saved
environment and its token are left as they are: remove the environment in
Settings, then add it again with a new pairing code or token. A token file this
computer cannot read is a local fault, not a refused session, and shows the
ordinary banner.

Saved environments, light/dark theme, inspector visibility and the selected
environment survive restarts. The desktop stores metadata in `settings.json`
and managed bearers in separate per-environment files. It creates the profile
directory with mode `0700` and its files atomically with mode `0600`. It refuses
symlinked paths (including their parent directories) and group/world-accessible
profile and credential files. The profile lives under
`$XDG_CONFIG_HOME/s2blood-desktop/`, falling back to
`$HOME/.config/s2blood-desktop/`. Use `--state-dir <directory>` or
`S2BLOOD_DESKTOP_CONFIG_DIR` to use a different profile; the flag takes precedence.

Use an `https://` origin for remote servers. HTTPS uses TLS 1.3 and upgrades to
secure WebSocket (`wss://`). Saved environments and pairing permit plaintext only
on loopback (`localhost`, `127.0.0.1`, `[::1]`). Supply the origin without a path,
userinfo, query string or fragment.

```sh
./s2blood-desktop --env http://127.0.0.1:3773 --token-file writer.token \
  --ro-env http://127.0.0.1:3774 --ro-token-file reader.token
./s2blood-desktop --config environments.json
```

For `--env`, omitting `--token-file` uses `S2BLOOD_TOKEN`. For `--ro-env`,
omitting `--ro-token-file` uses `S2BLOOD_RO_TOKEN`. A token file holds the
raw token without the `Bearer` prefix. CLI environments are session overrides:
their credentials are not saved to the desktop profile. `--ro-env` locks its
server to read-only for the launch. If discovery fails, reconnect the read-only
server before opening writable connections. Enter pairing codes in Settings or
in an explicit private `--config` file to keep them off the command line.

```json
[
  {"label":"Development","url":"http://127.0.0.1:3773","readOnly":false,"tokenFile":"writer.token"},
  {"label":"Review","url":"http://127.0.0.1:3774","readOnly":true,"tokenFile":"reader.token"}
]
```

Each entry requires `label`, `url`, `readOnly` and `tokenFile` or, for a
writable server, `pairCode` in place of `tokenFile`. Relative file paths
resolve from the launch directory. Configuration entries never inherit
environment tokens. Use mode `0600` for the file passed to `--config` and for
token files, and keep them out of version control. `--config` and `--demo` do
not load or update the desktop profile.

## Use the workbench

- Open a thread from the sidebar or the search palette (Ctrl/Cmd+K).
  For a new thread, choose a project with its **+** button or cycle writable
  projects in the header. The first send creates the thread. Opening a thread,
  or going back or forward, puts the keyboard in its composer.
- Enter sends or queues, Shift+Enter adds a line, and Ctrl/Cmd+Enter interrupts
  an active run before sending. With nothing written, Ctrl/Cmd+Enter stops the
  run. Choose runtime and interaction modes when creating a thread. Existing
  threads display their server modes.
- A message that could not be sent returns to its composer with its
  attachments, above anything written since. If you have moved to another
  thread, it waits in that thread's draft. A side chat's message waits with the
  side chat, also when you open another thread before the side chat again. A
  message that was counted as queued leaves the count. A warning stands above
  the composer the message returned to, and only there: "Message could not be
  sent — draft restored.", or "Connection dropped while sending — check the
  thread before resending." when the connection dropped before the server
  answered, because the message may have arrived. It stays through other
  threads and reconnects, and ends when a later message from that draft goes
  out or you empty the draft. The desktop never sends a message a second time
  by itself. A connection carries sixteen unanswered messages at most, and one
  more comes straight back.
- Attach a local file from the main or side composer. Enter its path and choose
  **Upload** (10 MiB for images, 50 MiB for other files). A pasted path may be
  quoted, start with `~/` or be a `file://` address. While the file uploads you
  can keep writing the message, and **Cancel** or Escape gives the upload up.
  Switching side tabs keeps the text and completed uploads with each chat while
  the parent thread stays open. Switching away cancels an unfinished upload.
- Respond to approvals and answer single-choice, multi-select or free-text
  questions. Multi-select cards show selection limits. At the maximum
  (`maxItems`), deselect an option before choosing another.
- Expand a **SHELL** card to follow what its command prints while it runs. A
  finished command shows its stored output. The card keeps the last 400 lines
  of output and of stderr, notes **Output truncated** when earlier lines were
  left out, and **Copy** copies the output followed by stderr. Colours and
  cursor movement are not drawn. Each pane follows one card at a time, and
  read-only connections can follow output too.
- Use the branch control in the header to **Switch here** to a local branch or
  **Use worktree** for an existing checkout. Switching worktrees requires a
  project at the repository root. Switch before creating a thread or while
  the open thread is idle. The active file preview reloads in the new checkout.
  When Git refuses, the status line says what to do: commit or stash local
  changes, use the worktree that holds the branch, wait for a thread that is
  working in the checkout, or reopen the menu. It never shows the server's
  paths, remotes or Git output.
- Back and Forward follow thread visits across environments. Ctrl/Cmd+I
  toggles the inspector, which opens by default at 1360 points or wider.
  Select **Changes** for the latest turn diff, or open a related conversation
  alongside the main timeline. File links preview up to 160 lines near the target.
- HTML pages from `html_render` and `html_preview`, created documents and images
  appear as cards with their format, size and status. Select a card to inspect it.
  Text files in the checkout open in the file viewer. Other cards show their details
  and, when the thread includes it, up to 160 lines of page source. Pages never run
  in the desktop, and it requests no asset links. The artifact view hides link
  queries, fragments and credentials. The server omits the source of pages whose
  tool input exceeds 16 KB.
- On servers that advertise **Lead supervision**, the inspector lists active leads
  and supervised workers. Select a thread to open it. The header shows its
  role, and the inspector shows the mode ceiling from the thread, its supervisors
  and server policy. Remote bindings open only on an existing connection, and
  a read-only connection can only link to another read-only connection.
  Each thread on this environment shows whether its run is running, waiting,
  failed, done or idle. Archived or unavailable workers are counted below the
  list, also when it is folded.
  Supervision itself is read-only, including on writable connections.
- **Fork** starts a side chat from the latest stable point. **Add to chat**
  inserts a conversation link into the main draft and puts the keyboard there.
  Read-only connections skip VCS and diff requests and disable composers,
  runtime responses and mutations.
- `--light` and `--dark` select the initial theme. `--demo` opens the offline
  sample. With live endpoints, `--headless-shot` opens the first non-archived
  main thread and, on wide screens, its first available side chat. Captures include live data.
  With `--env` or `--ro-env`, a headless capture skips the saved desktop profile.
- Add `--settings <section>` to a live or demo capture to open a specific
  Settings panel. For example, `--demo --settings providers --headless-shot providers.png`
  shows the offline provider panel. Use `connections` for Environments,
  `snap-shot` for SnapShots, `scheduled-tasks` for Scheduled tasks, and
  `archived` for Archive.

Settings uses the selected environment, falling back to the open thread or
current project. Switch environments from the scope bar. Read-only connections
use the server configuration for provider status and MCP startup failures.
They skip active discovery and reject writes, including secret reference checks.
On writable connections, save credentials in the secret provider and use
Settings to verify the reference.

### Scheduled tasks

Open **Settings → Scheduled tasks** or use the sliders beside **Scheduled
tasks** in the inspector. The list follows the selected environment and shows
each task's schedule, enabled state and last run. **Details** shows the full
prompt and next run when available. Run timestamps use Pacific time; recurring
wall-clock schedules show the server's time zone. Until the list arrives the
inspector reads "Loading scheduled tasks…", and "Scheduled tasks unavailable.
Reconnect to retry." when the server refuses it.

On writable connections, choose **Pause**, **Resume** or **Run now**.
Already-running tasks and webhooks cannot be triggered manually. To remove
a task, expand **Details**, select **Delete** and confirm **Delete permanently**.
The list updates from the server subscription. `--ro-env` allows inspection
and blocks all task mutations in both the UI and network worker. Creating
tasks and editing their schedules or prompts are unavailable in the desktop.

## Implementation and tests

`app/bridge.blood` owns the network manager on a worker task. `app/projection.blood`
decodes protocol 2 snapshots and updates. `app/live.blood` connects them to the
workbench, virtualized timeline and diff inspector. Thread IDs are scoped to
their environment. Both the UI and worker enforce read-only access.

`app/integration_tests.blood` runs two loopback HTTP/WebSocket servers and
exercises the native scene, streaming and actions without external credentials.
It also checks the sidebar and palette with 12,000 threads.
`app/recovery_tests.blood` does the same for dropped and silent connections,
refused sessions, messages that did not go out and command output.

The MIT-licensed prototype came from `s2blood-native` at
`0c6249e607186a261cb70ce91c35b0677497a82e`. [PREVIEW.md](PREVIEW.md)
documents that historical prototype.
