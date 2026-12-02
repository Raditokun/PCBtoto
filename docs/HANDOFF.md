# Development handoff

**Checkpoint 2026-12-02.** V4.4 was already committed at `ab3d17e` on `main` and `origin/main` when this session started. The current increment adds TO-220 regulator generation and more specific preflight guidance. [Current state](CURRENT_STATE.md) · [Verification](TESTING.md)

All 192 tests and the 17-check Chromium replay passed. On the 7805 fixture, Full Balanced fell back to the verified board after independent copper validation rejected the optimized layout. The initial usability findings came from bundled circuits. Observed user sessions and physical builds are still pending.

## Resume here

1. Read [AGENTS.md](../AGENTS.md), [Current state](CURRENT_STATE.md), and [Known issues](KNOWN_ISSUES.md). Run `git status --short --branch`, `git log -5 --oneline`, and `npm test`.
2. Start the editor with `npm start`. Paste the [7805 supply fixture](../benchmarks/breadboard-generation/fixtures/7805-supply.cdl) into **Circuit code**. Generate a 170-point board, open the access section, and Apply. Reopen it from the project menu and check the verification badge. Copy it to another browser profile with **Project JSON** and check the three port mappings and the Tap junction again. [Browser replay](TESTING.md#v44-browser-regression)
3. Observe users doing the workflow with their own schematics or CDL. Record the source, expected behavior, selected board and rails, and exact preflight or fallback message for each unsuccessful attempt. Keep representative cases with the benchmark fixtures when they can be shared.
4. Start broader footprint compatibility from the observed package failures. Add seating, pin mapping, copper, and access tests before expanding an eligibility check. Keep the label-masked physical-open regression in GEN-03 and use the completed V4.3 cohort for comparison. [Next priority](ROADMAP.md#next-priority--usability-and-component-compatibility)

## Transfer the checkpoint

Review and commit the current changes before syncing them. Footprint rules live in `core/breadboard-footprints.mjs`, regulator artwork in `web/drawing.mjs`, and preflight messages in `web/breadboard-generation.mjs`. The regulator fixture is separate from the pinned V4.3 benchmark cohort.

On the destination computer, install a [supported Node version](TESTING.md#setup-on-a-new-computer). If needed, clone the repository, then run the following from a clean checkout after the checkpoint is available on the remote.

```sh
git status --short --branch
git switch main
git pull --ff-only origin main
git log -5 --oneline
npm test
npm start
```

Open the checkout in Codex and start from `AGENTS.md`. The browser library and local published workspace are device-local. Export personal circuits as Project JSON and transfer them privately. The destination server can issue fresh workspace credentials.
