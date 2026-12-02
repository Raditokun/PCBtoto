# Development roadmap

Milestone labels describe engineering work. The npm package version is stored separately in [package.json](../package.json). Check [Current state](CURRENT_STATE.md) and [Handoff](HANDOFF.md) before starting.

## Completed

| Milestone | Delivered | Evidence |
| --- | --- | --- |
| V1 | Auto Clean routing, schematic placement, preview, and history workflow. | [Auto Clean rollout](auto-clean.md) |
| V2 | Human layout conventions and a seeded benchmark corpus. | [V2 benchmark](auto-clean-benchmark.md) |
| V2.1 | Normalized candidate scoring, regression guards, and bounded routing improvements. | [V2.1 benchmark](auto-clean-v21-benchmark.md) |
| V3.0 | Breadboard physical model and independent comparison of physical layouts. | [V3.0 validation](auto-clean-v30-validation.md) |
| V3.1 | Placement and jumper reconstruction for compatible two-pin parts. | [V3.1 benchmark](auto-clean-v31-benchmark.md) |
| V3.2 | Placement and reconstruction for supported multi-pin and DIP packages. | [V3.2 benchmark](auto-clean-v32-benchmark.md) |
| V3.3 | Coordinated physical placement, swaps, grouping, and Quick, Balanced, and Deep effort. | [V3.3 benchmark](auto-clean-v33-benchmark.md) |
| V4.0 | Logical source normalization, footprint preflight, and cross-representation verification. | [V4.0 validation](auto-clean-v40-validation.md) |
| V4.1 | Automatic two-pin generation on one explicitly selected breadboard. | [V4.1 API and benchmark](breadboard-generation-v41.md) |
| V4.2 | Multi-pin and IC generation, including the recovered dense resistor fixture. | [V4.2 API and benchmark](breadboard-generation-v42.md) |
| V4.3 | Opt-in routing and Full Auto Clean on generated boards, with independent validation and safe fallback. | [V4.3 API and benchmark](breadboard-generation-v43.md) |

## Next planned milestone — V4.4 Generate Breadboard editor integration

V4.4 depends on the V4.3 core API and the editor's existing preview, persistence, and history patterns. Implementation starts when requested or approved. Record the decision for storing a derived project and its junction and port maps before wiring up Apply.

Acceptance criteria for the integration:

- A user can start generation from a logical circuit, select a supported board and cleanup mode, and see eligibility, progress, and meaningful failure or fallback diagnostics.
- Generation runs in a temporary browser worker. Cancel, completion, errors, and timeouts release worker resources. An outdated preview cannot apply to a changed source.
- Preview presents only verified results. Apply creates a separate derived layout and preserves the original. Save and reopen preserve the mapping for independent access checks. Use the editor's existing history and persistence paths where applicable.
- Regression checks cover preview, cancel, stale requests, apply, reopen, and applicable undo/redo. Preserve the earlier generator and Auto Clean baselines. [Execution order](HANDOFF.md) · [Testing](TESTING.md)

Future extensions require their own scope. The current milestone remains single-board editor integration. [Current generation limits](KNOWN_ISSUES.md)
