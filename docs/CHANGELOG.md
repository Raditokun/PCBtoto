# Development changelog

For current progress use [Current state](CURRENT_STATE.md). Dates below correspond to the recorded Git checkpoints or verification dates.

## 2026-12-04

- **Digital Logic Analyzer Stage 3** added opt-in state tables, diagram data, reachability, and verified excitation and next-state equations for single-clock D and JK circuits. [Sequential analysis](logic-analyzer-stage3.md)
- **Digital Logic Analyzer Stage 2** added opt-in Karnaugh maps, exact bounded SOP/POS covers, and grouping explanations in text and LaTeX. Both forms matched an independent reference for every three- and four-variable function. [Stage 2 design and evidence](logic-analyzer-stage2.md)
- **Digital Logic Analyzer Stage 1** added output-cone classification, bounded truth tables and verified equations, clock and stateful-model metadata, a CLI command, and a one-shot browser worker. [Stage 1 design and usage](logic-analyzer-stage1.md)

## 2026-12-02

- **V4.5.0** added on-demand solderless assembly plans with exact lead and jumper references, dependency ordering, and independent copper replay. It also added an eligibility guide and performance benchmark. [Build Assistant](build-assistant-v450.md)
- Rebuilt the Windows x64 0.1.0 installer with V4.5.0 and verified the contents of the NSIS archive. [Windows desktop](DESKTOP_WINDOWS.md)
- Added a saved Breadboard **Labels** toggle for floating component names, notes, and net labels on the canvas and in breadboard previews. [Breadboard controls](../README.md#breadboards-perfboard-and-stripboard)
- Opened Beta stabilization with 30 realistic circuit cases, analytical references, browser evidence, and a manual testing guide. Fixed coordinate-free CDL import and Apply Code in the editor. [Beta report](BETA_TEST_REPORT.md)
- Added single-board generation for catalog 7805, 7812, and LM317 TO-220 regulators, with seating, copper, and access regression coverage. Preflight now gives package-specific guidance for adapting simulation schematics. [Editor guide](breadboard-generation-v44.md#adapting-simulation-schematics) · [7805 fixture](../benchmarks/breadboard-generation/fixtures/7805-supply.cdl)
- **V4.4** added Generate Breadboard in the editor with an on-demand worker, preflight, verified preview, editable derived projects, and JSON portability for access mappings. [V4.4 workflow and results](breadboard-generation-v44.md)
- Established repository-based project context and a cross-device handoff. Verified `main` and its remote baseline, reran all 182 tests, and passed a five-mode V4.3 timer smoke replay. [Handoff](HANDOFF.md)
- **V4.3** added optional Optimize Wires and Full Auto Clean after generation, independent physical and access verification, guarded fallback, and benchmark renders. [V4.3 report](breadboard-generation-v43.md)
- **V4.2** added compatible TO-92, potentiometer, tactile, and DIP-8/14/16 generation, including interconnected ICs. Recovered the dense resistor case within the original limits. [V4.2 report](breadboard-generation-v42.md)
- **V4.1** added bounded two-pin generation with strip ownership, socket reservation, and deterministic jumper construction. [V4.1 report](breadboard-generation-v41.md)
- **V4.0** added geometry-independent logical sources and independent logical-to-physical validation. The 32-case suite distinguishes valid, invalid, unsupported, and infeasible inputs. [V4.0 validation](auto-clean-v40-validation.md)
- **V3.3** added coordinated physical moves, swaps, group search, and the Quick, Balanced, and Deep effort levels. [V3.3 report](auto-clean-v33-benchmark.md)

## 2026-12-01

- **V3.2** extended physical placement and jumper reconstruction to compatible multi-pin discretes and DIP packages. [V3.2 report](auto-clean-v32-benchmark.md)
- **V3.1** added connectivity-preserving two-pin placement and jumper reconstruction. [V3.1 report](auto-clean-v31-benchmark.md)
- **V3.0** established physical footprint, seating, occupancy, and independent validation primitives. [V3.0 validation](auto-clean-v30-validation.md)
- **V1–V2.1** introduced Auto Clean routing and preview, added schematic layout conventions and the benchmark corpus, and refined normalized scoring, regression limits, and performance. [Auto Clean rollout](auto-clean.md) · [V2.1 report](auto-clean-v21-benchmark.md)

## 2026-11-28

- Applied the approved security remediation, including workspace access controls and bounds on large parsing and export operations. [Remediation](../security-reports/remediation/README.md)
