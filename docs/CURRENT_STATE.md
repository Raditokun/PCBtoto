# Current state

**Updated 2026-12-04.** Digital Logic Analyzer Stage 3 and V4.5.0 assembly planning are complete. The checkout builds on V4.4, the Beta automation, Tauri 2 Windows packaging, and the breadboard Labels toggle. Beta stabilization and desktop release verification are in progress.

The editor generates a verified single breadboard from a supported schematic or a coordinate-free CDL draft. Apply saves a separate editable project. Project JSON carries the logical snapshot, settings, junctions, and external ports. Reopen rechecks physical placement, connectivity, and access. [V4.4 guide and evidence](breadboard-generation-v44.md)

**Next Build Assistant stage.** V4.5.1 connects the planner to an interactive solderless tutorial. V5 automatic PCB placement and trace routing follows V4.5 and Windows release verification. Beta still needs measurements from five physical builds and workflow feedback from three testers. Broader footprint and module compatibility follows V5. [Build Assistant](build-assistant-v450.md) · [Windows desktop](DESKTOP_WINDOWS.md) · [Beta report](BETA_TEST_REPORT.md) · [Handoff](HANDOFF.md) · [Roadmap](ROADMAP.md)

**Next Logic Analyzer stage.** Stage 4 brings the reports, state diagram data, and timing tools into the interactive editor. [Analyzer roadmap](ROADMAP.md#digital-logic-analyzer)

| Status | Functionality |
| --- | --- |
| Implemented | Visual breadboard, schematic, and two-layer PCB editing. CDL and JSON project handling, simulation and electrical checks, format exchange, fabrication exports, approved local agent proposals, and browser project history. |
| Implemented | V3.3 Auto Clean in the editor with preview, cancel, apply, and undo/redo. V4.0–V4.3 logical-to-physical validation and single-board generation in the core API. |
| Implemented | V4.4 Generate Breadboard in the project menu and Circuit code pane, with three generation modes, independent preview, and portable derived-project data. |
| Implemented | Generation of the catalog 7805, 7812, and LM317 TO-220 regulators on all three solderless sizes. Preflight explains how to adapt virtual sources, ground symbols, instruments, and abstract logic in a schematic copy. |
| Implemented | Breadboard toolbar **Labels** toggle for floating component names, notes, and net labels. The editor saves the setting locally and uses it in breadboard previews. |
| Implemented | V4.5.0 core produces and validates ordered assembly plans for one physically verified bb170, bb400, or bb830 and its logical source. |
| Implemented | Digital Logic Analyzer Stage 1 classifies selected output cones and generates bounded combinational truth tables and verified equations through the core, CLI, and on-demand worker. |
| Implemented | Digital Logic Analyzer Stage 2 adds opt-in Gray-code maps, independently verified groups, and exact minimum SOP/POS within configured bounds. |
| Implemented | Digital Logic Analyzer Stage 3 adds verified sequential tables, graph data, reachability, and excitation and next-state equations for supported single-clock D and JK circuits. |
| Partial | Model fidelity varies by catalog part. Firmware editing and physical serial work, while simulated firmware execution and MCU-driven GPIO are unimplemented. PCB exchange and fabrication tools cover the documented subset. |
| Current generation scope | One explicitly selected solderless board. Perfboard, stripboard, PCB, and multi-board work remain available through their existing editors. |

**Latest verification.** All **247 automated tests** passed. Stage 3 matched representative transient simulation results and verified report generation and cancellation in Chromium. The independent Stage 2 reference still matches both forms for all three- and four-variable functions. The prior V4.5.0 checkpoint passed 212 tests and Chromium verified the assembly module. The Labels browser check verified wire geometry, schematic labels, and preference reload. [Stage 3 verification](logic-analyzer-stage3.md#verification-and-performance) · [V4.5.0 verification](build-assistant-v450.md#verification-and-runtime)

The Windows x64 0.1.0 installer was rebuilt with V4.5.0. Archive inspection verified the executable, assembly module, and uninstaller. Installed runtime verification remains open. [Windows desktop](DESKTOP_WINDOWS.md)

The Beta baseline passed all **203 automated tests** and **17 V4.4 browser checks**. The Beta matrix returned **450/450** independently verified layouts across 30 circuits, five board configurations, and three modes. Chromium completed all 30 editor workflows. Simulation met **60/61** frozen checks. The NPN low-side switch missed its 0 V floor by about 21 µV in the simplified model. [Beta evidence and remaining checks](BETA_TEST_REPORT.md)

Full optimization still has transient allocation and residual wire clutter. The independent validator continues to reject candidates with label-masked physical opens. [Known issues](KNOWN_ISSUES.md)

Start with [the editor orchestrator](../web/app.mjs), [generation worker](../web/breadboard-generation-worker.mjs), and [generation API](../core/breadboard-generation.mjs).
