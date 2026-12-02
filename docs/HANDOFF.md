# Development handoff

**Checkpoint 2026-12-02.** The committed baseline at `180980a` includes the Beta corpus, coordinate-free editor import, and Tauri 2 Windows packaging. The current increment adds the Breadboard toolbar **Labels** toggle for the floating component and net overlays. All 205 tests passed, and Chromium confirmed wire geometry and project data were preserved and the preference survived reload. The toggle still needs a check in installed WebView2. [Current state](CURRENT_STATE.md) · [Windows desktop](DESKTOP_WINDOWS.md)

The Beta baseline passed all 203 tests, the pinned compatibility replays, and 30 Chromium editor workflows. Five physical builds and three human workflow sessions are pending. Retain the frozen NPN result and the GEN-03 regression when evaluating new evidence. Queue V5 after desktop packaging verification. [Beta report](BETA_TEST_REPORT.md) · [Roadmap](ROADMAP.md)

## Resume here

1. Read [AGENTS.md](../AGENTS.md), [Current state](CURRENT_STATE.md), and [Known issues](KNOWN_ISSUES.md). Run `git status --short --branch`, `git log -5 --oneline`, and `npm test`.
2. Use the [Beta test plan](BETA_TEST_PLAN.md) and [Testing](TESTING.md#beta-reproduction) to reproduce the matrix, editor workflows, and portability checks.
3. Assemble and measure the five circuits in the [manual guide](BETA_MANUAL_TESTING.md). Retain output readings, part orientation, access locations, and any problems and reproduction steps.
4. Ask three people to complete the [volunteer workflow](BETA_MANUAL_TESTING.md#volunteer-workflow). Have one start from the documentation without coaching. Collect the [feedback template](BETA_FEEDBACK_TEMPLATE.md) and record any supported-workflow defects.

## Transfer the checkpoint

The dedicated [Beta fixtures](../benchmarks/beta/README.md) coexist with the pinned compatibility cohorts. The editor opts into positionless parsing through `core/project-file.mjs` and the project worker. Build the Windows setup locally using the [desktop build commands](DESKTOP_WINDOWS.md#build-and-test).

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
