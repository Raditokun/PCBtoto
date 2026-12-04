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
| V4.5.0 | Solderless assembly plan model, dependency ordering, and independent target and connectivity validation. | [Build Assistant design and evidence](build-assistant-v450.md) |

## Upcoming

| Milestone | Status | Scope |
| --- | --- | --- |
| Beta | In progress | Test realistic circuits, simulations, the AI-assisted editor workflow, persistence, and browser performance. Fix defects in supported workflows. [Beta test plan](BETA_TEST_PLAN.md) |
| Windows desktop packaging | In progress | Tauri 2 x64 installer, shared editor, and optional local workspace service. [Windows desktop](DESKTOP_WINDOWS.md) |
| V4.5.1 | Next Build Assistant stage | Build Assistant action and interactive solderless breadboard tutorial. |
| V4.5.2 | Planned | Incremental guided soldering for verified perfboard, stripboard, and supported through-hole PCB layouts. |
| V4.5.3 | Planned | Persisted progress, stale-plan handling, inspection and measurement records, preparation checklist, and optional print. |
| V5 | After V4.5 and desktop packaging | Automatic PCB component placement and trace routing. Beta retains its manual acceptance checks. |
| Compatibility expansion | After V5 | Additional footprints, Arduino, ESP32, sensors, and external modules. |

The completed TO-220 regulator support and preflight guidance remain part of the baseline. [Editor guide](breadboard-generation-v44.md#adapting-simulation-schematics) · [Handoff](HANDOFF.md)

## Digital Logic Analyzer

This feature has its own roadmap. The Build Assistant, desktop packaging, Beta, and V5 retain their recorded status and sequencing.

| Stage | Status | Scope |
| --- | --- | --- |
| 1 | Complete | Circuit classification, bounded combinational truth tables and verified structural and canonical equations. [Core and CLI](logic-analyzer-stage1.md) |
| 2 | Complete | Gray-code Karnaugh maps, deterministic grouping, and independently verified SOP/POS minimization. [Stage 2](logic-analyzer-stage2.md) |
| 3 | Complete | State transition and excitation tables, reachability, and diagram data for supported single-clock D and JK circuits. [Stage 3](logic-analyzer-stage3.md) |
| 4 | Next analyzer stage | Interactive analyzer, signal and state selection, state diagrams, and timing diagram integration. |
| 5 | Planned | Editable Excel and Word exports with compatibility and end-to-end performance verification. |
