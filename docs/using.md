# Using it

The program `build.sh` makes is called `t3b`. In its own texts it calls itself `t3`, like the original.

## Run and open

```sh
~/t3b/t3b             # in this folder, and opens the browser
~/t3b/t3b serve       # no browser: prints an address and a pairing code
```

`serve` listens on this machine only, on port 3773 or, when that is taken, a free one; `--port` picks another. Add `--lan` to let other devices
on your network in. Open the printed pairing link in a browser and it is signed in. For another browser or device,
while the server runs:

```sh
~/t3b/t3b pair
```

`~/t3b/t3b --help` lists all commands. `t3b service install` keeps it running in the background from now on, and
`t3b service uninstall` ends that. In its texts the program calls itself `t3`, like the original.

## The desktop app

On a Mac with Apple silicon, T3 Code's own desktop app can run this server. Download the app of the same version
(`T3-Code-0.1.18-nightly.20261221.6559-arm64.zip` from the project's releases on GitHub), unpack it, and make a copy:

```sh
./desktop.sh ~/Downloads/"T3 Code (Nightly).app" ~/Applications/"T3lood.app"
```

The copy sits beside the real app and can run at the same time. It keeps its data in `~/.t3-blood`, does not open
`t3code://` links, does not update itself and sends no usage data. After another `./build.sh`, delete it and make it again.
Open it from the Finder, not by running the program inside it. More in `docs/notes/desktop.md`.

## Stop

Press Ctrl+C where it runs, or send it SIGTERM. It ends the agents and terminals it started and saves everything,
which takes a second; whatever hangs is cut off after 20.

## Your data, and the way back

Data is kept in `~/.t3b`, apart from the original's `~/.t3`. To work with your existing projects and threads, quit T3
Code first (one server at a time; a second one refuses to start), copy the folder in case you change your mind, and
point the program at it:

```sh
cp -R ~/.t3 ~/.t3-before
~/t3b/t3b serve --base-dir ~/.t3        # or: export T3CODE_HOME=~/.t3
```

A database from any older release is brought up to date at the start, exactly as the original would. T3 Code's first
generation kept its data in `state.sqlite`: that file is copied into a new `statev2.sqlite` and stays as it is. The
messages of its threads follow while the server already runs.

Certificates of your own: `NODE_EXTRA_CA_CERTS=/path/to/ca.pem` makes the server trust those in the file too, as the
original does. The system's trusted ones always count, so `NODE_USE_SYSTEM_CA` is not needed.

To go back, stop this program and start the original. It is the same database, with everything done meanwhile in it.
If you had installed the background service, run `~/t3b/t3b service uninstall --base-dir ~/.t3` first.

## SQLite diagnostics

Set `T3B_SQLITE_DIAG=1` before starting the server to write a `sqlite:` JSON line to stderr on
the first tick and every 30 seconds. Leave it unset for normal use. No SQL text, arguments or
row data are logged. Each interval shows the 12 statement hashes with the most SQLite VM
steps, with executions, full-scan steps, sorts and total SQLite profile time in milliseconds.
Time includes time holding a partially read result and can round to zero for short statements.

`borrows` counts reader checkouts, including `overflows` opened after the pool wait. The separate
snapshot reader cache contributes to SQLite metrics only. `cache_hit` and `cache_miss` count page
accesses across connections; `cache_used` sums the latest cache size in bytes per open connection.
`omitted` counts hashes outside the top 12; `untracked` counts executions beyond the 1,024-template
capacity. In code, `t3.sqlite.diagnostics()` drains the current interval with all tracked hashes.

## What is missing

- `t3b update` does not know this program: it installs the original's next release. To update, build again. The
  settings offer no update either.
- In the desktop app, T3 Connect sign-in, passkeys and updating the app do not work.
- The iOS app (built from the public source, in a simulator) pairs and works by address and code. Its notifications and
  live activities need T3 Connect, which that build does not have, so they were not tried.
- Dictation was tried with real models, one of nearly every kind in the catalogue, and gives the original's text
  (`docs/notes/voice.md` lists them). Reading aloud was only tried with stand-ins for its models, and on Linux
  neither was tried with real ones.
- The remote services (T3 Connect, GitHub, trackers, the agents' own servers) were only tried against made-up ones.
- Browsers that accept Brotli but not gzip get the client uncompressed. There is no such browser.
- On Linux: agents share the server's memory limits instead of getting a systemd scope each, and
  showing a file in the file manager opens its folder.

## Working on it

`GUIDE.md` tells how the source is laid out and how to compare it with the original in a lab. `blood check`,
`blood test`, and `./harness/rebuild.sh LAB` are the daily commands. `harness/bench.mjs`, `harness/soak.mjs` and
`harness/overload.mjs` measure speed, memory over time, and behaviour under load; `harness/crash.mjs` asks everything
with odd texts, because one trap in one request ends the whole server. `harness/mobile.mjs LAB`
asks both servers what the phone asks.
