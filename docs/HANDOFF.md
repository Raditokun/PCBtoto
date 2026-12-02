# Development handoff

**Checkpoint 2026-12-02.** V4.4 is implemented in the working tree on `main`. The session started at `ab5e2d2`, tracking `origin/main`. The recommended commit message is `feat: integrate verified breadboard generation in the editor`. [Current state](CURRENT_STATE.md) · [V4.4 verification](breadboard-generation-v44.md#verification)

## Resume here

1. Read [AGENTS.md](../AGENTS.md), [Current state](CURRENT_STATE.md), and [Known issues](KNOWN_ISSUES.md). Run `git status --short --branch`, `git log -5 --oneline`, and `npm test`.
2. Start the editor with `npm start`. Paste the positionless example in [the V4.4 guide](breadboard-generation-v44.md) into **Circuit code**. Generate a 170-point board, open the access section, and Apply. Reopen it from the project menu and check the verification badge. Copy it to another browser profile with **Project JSON** and check the maps again. [Browser replay](TESTING.md#v44-browser-regression)
3. Observe users doing the workflow with their own schematics or CDL. Record the source, expected behavior, selected board and rails, and exact preflight or fallback message for each unsuccessful attempt. Keep representative cases with the benchmark fixtures when they can be shared.
4. Start broader footprint compatibility from the observed package failures. Add seating, pin mapping, copper, and access tests before expanding an eligibility check. Keep the label-masked physical-open regression in GEN-03 and use the completed V4.3 cohort for comparison. [Next priority](ROADMAP.md#next-priority--usability-and-component-compatibility)

## Transfer the checkpoint

Review and commit the working-tree changes before syncing. The implementation touches `core/breadboard-generation.mjs`, `core/logical-breadboard.mjs`, `web/app.mjs`, `web/index.html`, `web/styles.css`, and the two `web/breadboard-generation*.mjs` modules. It also adds `test/breadboard-editor.test.mjs`, two browser replay files under `tools/`, and the V4.4 documentation, screenshots, and browser report under `docs/`. [Changed paths by responsibility](breadboard-generation-v44.md#implementation)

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
