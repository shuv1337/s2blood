# S2Blood Desktop (Blood Rune — Early WIP)

This directory contains the native Blood UI (soon to be renamed **Blood Rune**)
desktop client port for S2Blood, folded into `shuv1337/s2blood` so the server
([`src/`](../src)) and desktop client evolve together in one repository.

## Provenance & Current Status

- **Imported from:** `s2blood-native` (`blood/desktop/` at commit `0c6249e607186a261cb70ce91c35b0677497a82e`), MIT-licensed; the historical preview CLI and loopback flow in [`PREVIEW.md`](PREVIEW.md) come from `blood/PREVIEW.md` at the same commit.
- **Toolchain status:** Originally developed against Blood `0.0.25` (`pkg/ui` and `pkg/ui/tokens` from [anomalyco/blood](https://github.com/anomalyco/blood)). The repository target is now **Blood `0.0.26`**.
- **Build status (WIP):** The root `t3b` server (`package.blood`, `src: "src"`) builds independently of `desktop/`. The `desktop/` package currently references un-imported prototype core packages (`s2blood.*` and `s2blood_wss_desk.*`) from its original prototype workspace and does **not** yet compile standalone against `t3b`'s `src/` Effect RPC server.

## Architecture & What Is Reusable

The 19 `.blood` source modules (~3,183 LOC) plus the `package.blood` manifest already establish working native Blood UI patterns:

- **MVU window & scene loop:** `ui.Window`, `ui.Scene<Msg>`, `ui.View<Msg>`, `ui.Box`, `ui.Style`, `ui.kit.button`, and `ui.FieldSpec`.
- **Non-blocking network + UI loop:** `poll_inputs_with` interleaving native UI events with non-blocking socket polling (`main.blood`, `preview_remote_window.blood`, `composer_window.blood`, `scoped_window.blood`).
- **Headless verification harness:** `SurfaceMode.Headless` offscreen rendering, `sh.screenshot(...)`, and synthetic click/key routing (`proof_click`, `scoped_key`, `preview_idle_tests.blood`, `preview_remote_start_tests.blood`).
- **Session & queue state machines:** Explicit ACK-cursor replay, held-job queue ordering/reordering, cancel held, stop owned, approval accept/decline fencing, attachment upload progress, and renewed-grant rotation.

## Bridge Plan to `t3b` (Blood `0.0.26`)

1. Retarget `desktop/package.blood` dependencies (`ui`, `ui.tokens`) to Blood `0.0.26`, add the missing `tls`, `tls.io`, and `http` packages, and decouple from the un-imported prototype core packages (`s2blood.*` / `s2blood_wss_desk.*`).
2. Implement the S2Code wire client adapter targeting `t3b`:
   - Environment discovery (`GET /.well-known/t3/environment`)
   - Session auth (`POST /oauth/token`, Bearer / DPoP) and short-lived WebSocket tickets (`POST /api/auth/websocket-ticket/rpc`)
   - Effect RPC (`RpcSerialization.layerJson`) over `/ws?orchestrationProtocol=2` (`Request`/`Ack`/`Interrupt`/`Ping`/`Eof` and `Chunk`/`Exit`/`Defect`/`Pong`)
   - Shell & thread snapshot/delta replay (`orchestration.subscribeShell`, `orchestration.subscribeThread`) with strict no-auto-replay on reconnect and `(env, gen, id)` run fencing.
3. Preserve headless offscreen smoke tests (`SurfaceMode.Headless`) against isolated synthetic fixtures and mock agents only.

See [PREVIEW.md](PREVIEW.md) for the historical inert preview CLI and loopback flow documented with the original prototype.
