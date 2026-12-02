# Development handoff

**Checkpoint 2026-12-02.** V4.3 is complete at code revision `960695d` on `main`. The remote `origin/main` pointed to that revision at the start of this handoff. The working tree was clean. This session added the context documents and README links. Those documentation changes are ready for a separate commit. Recheck Git on each machine. [Current state](CURRENT_STATE.md)

**Last verification.** All 182 tests passed. CLI validation passed for LED Blink. A fresh V4.3 split-supply timer replay passed all five modes, including reopening and independent access validation. The full benchmark evidence remains in Git. No additional check is pending for the documentation handoff. [Testing](TESTING.md)

## Resume V4.4 when approved

1. Read [AGENTS.md](../AGENTS.md), [Current state](CURRENT_STATE.md), and [V4.4 acceptance criteria](ROADMAP.md#next-planned-milestone--v44-generate-breadboard-editor-integration). Confirm the checkout and review any newer changes before editing.
2. Review [the V4.3 API and maps](breadboard-generation-v43.md#use-the-core-api) and the current [editor preview and history flow](../web/app.mjs). First decide how a separately saved derived project will preserve its `junctions` and `portHoles` through save and reopen. Keep original logical source and legacy project compatibility.
3. Add a temporary generation worker that calls [the existing core generator](../core/breadboard-generation.mjs). Follow [the existing Auto Clean worker](../web/auto-clean-worker.mjs) and editor cleanup lifecycle for completion, timeout, error, cancellation, and stale source checks.
4. Add board and cleanup selection, progress and diagnostics, and verified Preview, Apply, and Cancel. Connect Apply to the chosen derived-project persistence and existing editor history where applicable.
5. Test first-generation and cleanup previews, stale input, cancellation, apply, saved access maps on reopen, and applicable undo/redo. Run `npm test` and the relevant compatibility fixtures before updating the handoff. [Testing](TESTING.md)

The initial storage decision and measured Full cleanup memory matter for this integration. The existing validators remain the authority for physical copper and access. [Decisions](DECISIONS.md) · [Known issues](KNOWN_ISSUES.md)

## Transfer the checkpoint

On the current machine, review and commit the documentation by explicit paths. Publish the commit when you authorize the remote update.

```sh
git status --short --branch
git add -- AGENTS.md README.md docs/PROJECT_CONTEXT.md docs/CURRENT_STATE.md docs/ARCHITECTURE.md docs/DECISIONS.md docs/ROADMAP.md docs/KNOWN_ISSUES.md docs/TESTING.md docs/HANDOFF.md docs/CHANGELOG.md
git diff --cached --stat
git commit -m "docs: establish persistent project context and cross-device handoff"
git push origin main
```

On the other machine, install a [supported Node version](TESTING.md#setup-on-a-new-computer). For a new checkout run `git clone https://github.com/Raditokun/PCBtoto.git` and `cd PCBtoto`. From a clean checkout, run:

```sh
git status --short --branch
git switch main
git pull --ff-only origin main
git log -5 --oneline
npm test
npm start
```

Open the checkout in a new Codex session and start with [AGENTS.md](../AGENTS.md). When Git reports local changes or a divergent branch, inspect those changes before integrating. Git transfers repository files. Export any personal circuit you need as Project JSON and import it on the other computer using a private transfer method. The browser library and local published workspace are device-local. The destination server can issue fresh credentials.
