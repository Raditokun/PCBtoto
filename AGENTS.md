# PCBtoto session guide

Use the `/browse` skill from gstack for all web browsing. Never use `mcp__claude-in-chrome__*` tools.

## Start each session

1. Read this file, [Current state](docs/CURRENT_STATE.md), and [Handoff](docs/HANDOFF.md).
2. Read the relevant [Architecture](docs/ARCHITECTURE.md), [Roadmap](docs/ROADMAP.md), and [Decisions](docs/DECISIONS.md). Use [Project context](docs/PROJECT_CONTEXT.md) for orientation and [Known issues](docs/KNOWN_ISSUES.md) for limitations.
3. Run `git status --short --branch` and `git log -5 --oneline`. Inspect any diffs before editing and preserve work already in the checkout.
4. Reconcile the documents with the actual code, tests, and benchmark evidence. Identify the latest completed milestone, unfinished work, and the next requested or approved task. Continue from that point. Treat prior conversations as optional context.

## Work and close out

- Reuse the existing architecture and preserve compatibility. Record newly confirmed issues and significant decisions as they arise. Run the relevant checks in [Testing](docs/TESTING.md).
- After significant work, update [Current state](docs/CURRENT_STATE.md), [Handoff](docs/HANDOFF.md), and [Changelog](docs/CHANGELOG.md). Update the roadmap, decisions, known issues, and testing baseline where affected. Record actual outcomes and remaining verification, then check for stale links or contradictions.
- Documentation updates are part of the definition of done. Keep paths repository-relative and keep credentials and private local workspace data outside Git.
