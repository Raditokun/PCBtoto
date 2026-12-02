# Current state

**Updated 2026-12-02.** V4.4 is complete, including the TO-220 and preflight improvements. The baseline at `180980a` includes the Beta automation and Tauri 2 Windows packaging. Beta stabilization and desktop release verification are in progress.

The editor generates a verified single breadboard from a supported schematic or a coordinate-free CDL draft. Apply saves a separate editable project. Project JSON carries the logical snapshot, settings, junctions, and external ports. Reopen rechecks physical placement, connectivity, and access. [V4.4 guide and evidence](breadboard-generation-v44.md)

**Next priority.** Finish Windows release verification before starting V5 automatic PCB placement and trace routing. Beta still needs measurements from five physical builds and workflow feedback from three testers. Broader footprint and module compatibility follows V5. [Windows desktop](DESKTOP_WINDOWS.md) · [Beta report](BETA_TEST_REPORT.md) · [Handoff](HANDOFF.md) · [Roadmap](ROADMAP.md)

| Status | Functionality |
| --- | --- |
| Implemented | Visual breadboard, schematic, and two-layer PCB editing. CDL and JSON project handling, simulation and electrical checks, format exchange, fabrication exports, approved local agent proposals, and browser project history. |
| Implemented | V3.3 Auto Clean in the editor with preview, cancel, apply, and undo/redo. V4.0–V4.3 logical-to-physical validation and single-board generation in the core API. |
| Implemented | V4.4 Generate Breadboard in the project menu and Circuit code pane, with three generation modes, independent preview, and portable derived-project data. |
| Implemented | Generation of the catalog 7805, 7812, and LM317 TO-220 regulators on all three solderless sizes. Preflight explains how to adapt virtual sources, ground symbols, instruments, and abstract logic in a schematic copy. |
| Implemented | Breadboard toolbar **Labels** toggle for floating component names, notes, and net labels. The editor saves the setting locally and uses it in breadboard previews. |
| Partial | Model fidelity varies by catalog part. Firmware editing and physical serial work, while simulated firmware execution and MCU-driven GPIO are unimplemented. PCB exchange and fabrication tools cover the documented subset. |
| Current generation scope | One explicitly selected solderless board. Perfboard, stripboard, PCB, and multi-board work remain available through their existing editors. |

**Latest verification.** All **205 automated tests** passed. In Chromium, the Labels toggle hid overlays on selected parts, preserved wire geometry and schematic labels, and remembered its setting across reloads.

The Beta baseline passed all **203 automated tests** and **17 V4.4 browser checks**. The Beta matrix returned **450/450** independently verified layouts across 30 circuits, five board configurations, and three modes. Chromium completed all 30 editor workflows. Simulation met **60/61** frozen checks. The NPN low-side switch missed its 0 V floor by about 21 µV in the simplified model. [Beta evidence and remaining checks](BETA_TEST_REPORT.md)

Full optimization still has transient allocation and residual wire clutter. The independent validator continues to reject candidates with label-masked physical opens. [Known issues](KNOWN_ISSUES.md)

Start with [the editor orchestrator](../web/app.mjs), [generation worker](../web/breadboard-generation-worker.mjs), and [generation API](../core/breadboard-generation.mjs).
