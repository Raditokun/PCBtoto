# Project context

PCBtoto is the repository for **Ohmwork Circuit Studio**, a local-first browser workbench for circuit design, simulation, breadboard prototyping, and two-layer PCB layout. Its long-term goal is AI-assisted circuit development in which a person or agent describes a circuit in Circuit Description Language (CDL), checks its behavior in simulation, generates a physical breadboard, and improves the layout while preserving the circuit.

The main users are electronics learners, educators, hobbyists, and prototypers. Use the editor to build and inspect circuits, the CLI to run repeatable checks or exports, and the local workspace API or MCP integration to let an agent propose a circuit for review. The simulator and automatic layout engines run locally.

## What the workbench covers

- Edit the same circuit as a schematic, on a breadboard, or in CDL. Use named nets, pin numbers, probes, ports, stimuli, and assertions.
- Simulate transient, DC, and AC behavior using the shared catalog. Inspect measurements, digital timing, and electrical rule checks.
- Use the Digital Logic Analyzer core or CLI to classify a circuit, derive truth tables and Boolean equations, and optionally produce verified Karnaugh maps and minimum SOP/POS for supported combinational outputs. [Stage 1](logic-analyzer-stage1.md) · [Stage 2](logic-analyzer-stage2.md)
- Use sequential analysis for supported one-clock D and JK circuits to derive state tables, reachability, diagram data, and excitation equations. [Stage 3](logic-analyzer-stage3.md)
- Lay out breadboards, perfboards, or stripboards manually. Auto Clean improves existing layouts. Generate Breadboard builds a verified editable breadboard from a supported schematic or CDL draft and preserves its access mappings in Project JSON.
- Derive and validate structured solderless assembly plans through the core API. The guided editor workflow follows in V4.5.1. [Build Assistant](build-assistant-v450.md)
- Route and check two-layer PCBs, exchange supported KiCad boards or Tinkercad EAGLE XML exports, and export fabrication and simulation data.
- Store firmware source, read physical serial output in supporting browsers, create custom components, and review agent proposals through the local workspace. [Usage and feature limits](../README.md)

## Stack and repository

The application uses plain JavaScript ES modules, HTML, CSS, and SVG. Node runs the local HTTP server, CLI, MCP integration, tests, and benchmarks. The browser uses Web Workers for expensive tasks. The browser version runs directly from source. The Tauri Windows build uses pinned npm and Cargo dependencies to package the shared editor. [Testing](TESTING.md) · [Windows desktop](DESKTOP_WINDOWS.md)

| Path | Responsibility |
| --- | --- |
| [core/](../core/) | Project schema, CDL, net extraction, catalog, simulation, ERC, PCB, generation, and cleanup. |
| [web/](../web/) | Browser editor, SVG rendering, inspectors, scope, dialogs, history, and workers. |
| [tools/](../tools/) | Local server, workspace access, CLI, MCP, and server-side work isolation. |
| [test/](../test/), [benchmarks/](../benchmarks/) | Regression tests, seeded fixtures, benchmark runners, and reference results. |
| [examples/](../examples/), [docs/](./) | Runnable circuits, milestone reports, renderings, and persistent development context. |

Build around the shared circuit model. Keep heuristic search bounded and repeatable within its limits, retain validated fallbacks, and prove electrical and physical correctness independently before presenting generated layouts. Preserve older project files and entry-point behavior. [Decisions](DECISIONS.md) · [Architecture](ARCHITECTURE.md)

| Term | Meaning |
| --- | --- |
| CDL | Readable circuit source with components, connections, and optional analysis and layout metadata. |
| Net | A set of electrically connected terminals. On a breadboard, strips, rails, and seated leads can connect terminals without explicit wires. |
| ERC / DRC | Electrical rule checking for the circuit and design rule checking for PCB geometry. |
| Auto Clean | Optimization of an existing layout. Generation can optionally invoke it after producing a verified physical project. |
| Generated layout | A derived physical project with separate logical-junction and port-access maps returned by the generation API. |
