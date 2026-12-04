# Development handoff

**Checkpoint 2026-12-04.** Digital Logic Analyzer Stage 3 is complete. All 247 tests passed, including simulator comparisons for the synchronous counter and physical D/JK cases. Stage 4 is next on the analyzer roadmap. V4.5.0 is complete, with V4.5.1 as the first guided editor stage. [Current state](CURRENT_STATE.md) · [Logic Analyzer](logic-analyzer-stage3.md) · [Build Assistant](build-assistant-v450.md)

The Beta baseline passed all 203 tests, the pinned compatibility replays, and 30 Chromium editor workflows. Five physical builds and three human workflow sessions are pending. Retain the frozen NPN result and the GEN-03 regression when evaluating new evidence. Desktop release verification remains open, including checking the Breadboard Labels toggle in installed WebView2. V5 follows V4.5 and desktop release verification. [Beta report](BETA_TEST_REPORT.md) · [Windows desktop](DESKTOP_WINDOWS.md) · [Roadmap](ROADMAP.md)

## Resume here

1. Read [AGENTS.md](../AGENTS.md), [Current state](CURRENT_STATE.md), and [Known issues](KNOWN_ISSUES.md). Run `git status --short --branch`, `git log -5 --oneline`, and `npm test`.
2. For V4.5.1, pass the current physical board and the independently preserved derivation source and access maps into the [assembly API](build-assistant-v450.md#core-api). Resolve each operation's stable IDs against the existing renderer and validate eligibility before offering exact instructions.
3. Use the [Beta test plan](BETA_TEST_PLAN.md) and [Testing](TESTING.md#beta-reproduction) to reproduce the matrix, editor workflows, and portability checks.
4. Assemble and measure the five circuits in the [manual guide](BETA_MANUAL_TESTING.md). Retain output readings, part orientation, access locations, and problems with reproduction steps.
5. Ask three people to complete the [volunteer workflow](BETA_MANUAL_TESTING.md#volunteer-workflow). Have one start from the documentation without coaching. Collect the [feedback template](BETA_FEEDBACK_TEMPLATE.md) and record any supported-workflow defects.
6. For Logic Analyzer Stage 4, consume the existing version 1 worker results. Use the state graph's edge-to-row references for selection, preserve the before/after output distinction, and use the simulation worker for timing. [Stage 3 report](logic-analyzer-stage3.md#reading-the-report) · [Analyzer roadmap](ROADMAP.md#digital-logic-analyzer)

## Transfer the checkpoint

The dedicated [Beta fixtures](../benchmarks/beta/README.md) coexist with the pinned compatibility cohorts. The editor opts into positionless parsing through `core/project-file.mjs` and the project worker. Build the Windows setup locally using the [desktop build commands](DESKTOP_WINDOWS.md#build-and-test).

The V4.5.0 x64 setup is `Ohmwork Circuit Studio_0.1.0_x64-setup.exe` under `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`. The 26.69 MiB archive contains the matching release executable, assembly module, and uninstaller. On this build machine, using the cached Tauri tools resolved the blocked NSIS download. The NSIS compiler required a process outside the restricted sandbox.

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
