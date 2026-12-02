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
| V4.4 | Editor generation, preflight and verified preview, separate derived projects, and portable access-map verification. | [V4.4 workflow and verification](breadboard-generation-v44.md) |

## Upcoming

| Milestone | Status | Scope |
| --- | --- | --- |
| Beta | In progress | Test realistic circuits, simulations, the AI-assisted editor workflow, persistence, and browser performance. Fix defects in supported workflows. [Beta test plan](BETA_TEST_PLAN.md) |
| Windows desktop packaging | In progress | Tauri 2 x64 installer, shared editor, and optional local workspace service. [Windows desktop](DESKTOP_WINDOWS.md) |
| V5 | After desktop packaging | Automatic PCB component placement and trace routing. Beta retains its manual acceptance checks. |
| Compatibility expansion | After V5 | Additional footprints, Arduino, ESP32, sensors, and external modules. |

The completed TO-220 regulator support and preflight guidance remain part of the baseline. [Editor guide](breadboard-generation-v44.md#adapting-simulation-schematics) · [Handoff](HANDOFF.md)
