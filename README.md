# S2Blood

S2Blood is a native [Blood](https://github.com/anomalyco/blood) port of **both**
the S2Code server and the Blood UI (soon to be renamed **Blood Rune**) desktop
client in a single repository:

- **Server ([`src/`](src)):** Adapts the native [T3lood](#t3lood) server at
  `b7abeb94d7a330656937eb180d4d5166b08e6d9d` for the S2Code protocol contract at
  `819d33588f557bae09925fd91edb656095f67904`. Active development targets
  **Blood `0.0.26`** (with `.19` and `.25` comparison branches preserved). The
  server executable is currently named `t3b`; identify a build by its Git commit
  and executable SHA-256 in its release record.
- **Desktop ([`desktop/`](desktop/README.md)):** Early WIP native Blood UI
  (Blood Rune) desktop client imported from `s2blood-native` (`0c6249e607`),
  being bridged onto `t3b`'s Effect RPC wire protocol and Blood `0.0.26`.

### Read-Only Reference Links

- Upstream T3 Code: [pingdotgg/t3code](https://github.com/pingdotgg/t3code)
- Upstream T3lood: [nihar5hah/t3lood](https://github.com/nihar5hah/t3lood)
- S2Code (primary TypeScript/Electron contract reference): [shuv1337/s2code](https://github.com/shuv1337/s2code)
- Blood language & UI packages: [anomalyco/blood](https://github.com/anomalyco/blood)

Use the [local integration guide](harness/s2blood/README.md) for the stock
contract comparison, native suite, SQLite readback, matched benchmarks and
loopback demo. Use an isolated test profile and the supplied mock agent.
Keep real accounts, workspaces and production databases out of these tests.

The original T3lood README follows. Its numbers describe upstream's T3 Code
benchmark. Use the matched S2Code runs and their raw receipts to evaluate
S2Blood.

---

<div align="center">

<img src="docs/media/film.webp" width="760" alt="The word BLOOD drops in letter by letter over its own reflection. Then blood runs down over the numbers of the Node server and leaves those of the Blood server: 638 to 136 ms to start, 267 to 36 MB of memory, 8,246 to 68,698 requests a second.">

# T3lood

**Same apps. New heart.**<br>
<sub>T3 + Blood. The 3 is also the B.</sub>

An unofficial rewrite of T3 Code's server, from TypeScript to [Blood](https://blood-lang.org).<br>
The original web client runs on it, unchanged.

<img alt="MIT license" src="https://img.shields.io/badge/license-MIT-c4281c?style=flat-square&labelColor=1a0506"> <img alt="571 tests" src="https://img.shields.io/badge/tests-571-c4281c?style=flat-square&labelColor=1a0506"> <img alt="Blood 0.0.19" src="https://img.shields.io/badge/Blood-0.0.19-c4281c?style=flat-square&labelColor=1a0506"> <img alt="macOS and Linux on ARM" src="https://img.shields.io/badge/macOS%20%C2%B7%20Linux-arm64-c4281c?style=flat-square&labelColor=1a0506">

[What you get](#what-you-get) · [Numbers](#numbers) · [Try it](#try-it) · [What works](#what-works) · [What doesn't](#what-doesnt) · [How it was made](#how-it-was-made)

</div>

> [!IMPORTANT]
> **Unofficial.** This project is derived from the MIT-licensed source of [T3 Code](https://github.com/pingdotgg/t3code). It is not
> affiliated with, endorsed by or maintained by T3 Tools, Inc. For the real thing, go to [t3.codes](https://t3.codes).
>
> **Early.** Run it beside your real installation, not instead of it.

## What you get

- **One 38 MB program** where the original brings Node and its packages. Speech, formulas and Cursor's agent add about 89 MB of optional JavaScript.
- **The same protocol, commands and database.** The original web client runs on it as it is. Stop it, start the original on the same data, and your threads are still there.
- **The same agents.** It runs the `claude`, `codex` and other programs you already have.
- **A server you can kill.** 86 `kill -9`s at random moments: no accepted message lost, no prompt sent twice.

Your agent doesn't think any faster. An answer takes as long as before; what got faster is everything around it.

## Numbers

<img src="docs/media/bench.svg" width="880" alt="Bar chart of the measures in the table below.">

<details>
<summary>The same as a table, and how it was measured</summary>

| | Original, on Node | T3lood | |
|---|--:|--:|--:|
| Start the server | 638 ms | 136 ms | 4.7× |
| Memory at rest | 267 MB | 36 MB | 7.4× |
| Memory after heavy use | 345 MB | 77 MB | 4.5× |
| CPU at rest, per minute | 0.89 s | 0.34 s | 2.6× |
| Load the thread list (1,000 threads) | 76 ms | 19 ms | 4.1× |
| Open a long thread (2,000 items) | 107 ms | 25 ms | 4.3× |
| CPU for a long answer | 0.90 s | 0.48 s | 1.9× |
| Serve files, 32 connections | 7,322 / s | 13,292 / s | 1.8× |
| Requests, 32 clients at once | 8,246 / s | 68,698 / s | 8.3× |

One Mac (M4 Pro), one server at a time in alternating order, the same database, the same stand-in agent. Medians of 5 rounds, or of
10 values for start, thread list and opening. The method was [written down](harness/BENCH.md) before the first comparison, with every
change since. Raw data: [Mac](docs/bench/mac-m4pro.json), [Linux in a virtual machine](docs/bench/linux-arm64-vm.txt).

What the numbers don't say:

- With one person using it, most clicks already felt quick on the original.
- Requests to websites open a new connection each time, which costs about 25 ms to GitHub. The original reuses them.
- Memory over days was not measured. After 2,000 turns an earlier build rested at 168 MB.

</details>

## Try it

You need a Mac with Apple silicon, Apple's command line tools, and [Blood](https://blood-lang.org) 0.0.28 or 0.0.26.
`build.sh` prefers an installed 0.0.28; set `BLOOD` to select a different binary.
The web client comes from the original's release.

```sh
blood toolchain install 0.0.28

V=0.1.18-nightly.20261221.6559
curl -fLO https://github.com/pingdotgg/t3code/releases/download/v$V/t3-$V-darwin-arm64.tar.gz
tar xzf t3-$V-darwin-arm64.tar.gz

git clone https://github.com/nihar5hah/t3lood
cd t3lood
./build.sh ../t3-$V-darwin-arm64 ~/t3b     # under a minute on an M4 Pro
~/t3b/t3b serve                            # prints a pairing link: open it
```

Its data goes to `~/.t3b`, apart from the original's `~/.t3`. Ctrl+C stops it. Like the original it can send usage statistics to T3;
`T3CODE_TELEMETRY_ENABLED=false` in front of the command prevents that.

More in [docs/using.md](docs/using.md): pairing a phone, using your existing threads and going back, the background service, and the desktop app.

<details>
<summary>On Linux (ARM)</summary>

Take `t3-$V-linux-arm64.tar.gz` instead. You need `clang` and `libsqlite3-dev`, 3 GB of free memory for the build, and `git`, `curl` and
`unzip` to run it. Ubuntu blocks the preview browser's sandbox until you run the `sudo ... browser setup` command the server prints once.
Reading formulas aloud and compressed speech need `libjavascriptcoregtk-4.1-0`. It was tried on Ubuntu 24.04 in a virtual machine only.

</details>

## What works

| | How it was checked |
|---|---|
| **Web client** | The real one, unmodified: pairing, projects, chat, approvals, questions, fork, terminal, worktrees, edit and revert, pull requests, issues, settings |
| **iPhone app** | The real one, built from its public source, in a simulator |
| **Desktop app** | A copy of the original, changed by `desktop.sh` to start this server |
| **Claude Code** | The real program, signed in |
| **Codex, OpenCode, Cursor, Pi, ACP** | Against stand-ins, compared with the original |
| **GitLab, Bitbucket** | Reading from the real sites: 97 of 98 answers identical to the original's |
| **Voice input** | 12 real speech models, the same text as the original for every recording |
| **Old data** | 39 databases back to the first version, upgraded or refused exactly as the original does |

## What doesn't

- **Windows.** The server relies on Mac and Linux system calls.
- **Linux on Intel** was never tried.
- **Codex with a live account** was never tried, nor were T3 Connect, phone notifications, or changing anything on GitLab, Azure, Bitbucket, Jira and Linear.
- **In the desktop copy**, T3 Connect sign-in, passkeys and app updates don't work.
- **No updates.** It speaks to version `0.1.18-nightly.20261221.6559` of the original. A newer client may ask for things it doesn't know.
- **Small differences.** Background steps can come in another order, and some refusals are worded differently.

There are surely more. Every new way of using it that I tried showed a few faults first. If you find one, please open an issue.

## How it was made

I asked T3 Code to rewrite itself in Blood. It said ok.

AI agents wrote nearly all of it: about 230,000 lines of Blood with its tests, for an original of about 400,000 lines without them. The original was the
specification, and never from memory. A lab ([`harness/`](harness)) runs both servers side by side, sends both the same requests, and
compares every answer, every stored event, and every request that leaves for the outside world, which is a made-up one.

```
        the same request
        ┌──────┴──────┐
   the original     T3lood
     (Node)         (Blood)
        └──────┬──────┘
     answers, events, rows,
     outgoing requests: equal?
```

| | |
|---|---|
| [`src/`](src) | the server, one namespace per module |
| [`harness/`](harness) | the lab, stand-in agents and services, benchmarks, crash and fuzz tests |
| [`GUIDE.md`](GUIDE.md) | how the code is laid out, the rules it was written by, and Blood's traps |
| [`threads.c`](threads.c), [`linux.c`](linux.c) | the only C: more threads for the runtime, and a few Mac calls on Linux |

`blood check` takes a second, `blood test` runs the 571 tests in under a minute. The animation above is a Blood program too, made with [Bloodshot](https://github.com/anomalyco/bloodshot).

## Thanks

To the T3 Code team for writing the original and making it open source, and to the [Blood](https://github.com/anomalyco/blood) team for the language.

[MIT](LICENSE). T3 Code is copyright T3 Tools Inc.; other parts are listed in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt). T3 Code, T3 Connect and T3 Tools are
marks of T3 Tools, Inc., used here only to say what this is derived from.
