# Current state

**Updated 2026-12-02** · V4.4 is implemented in the working tree. The checkout started at `ab5e2d2` on `main`, tracking `origin/main`.

**Latest implementation — V4.4.** The editor generates a verified single breadboard from a supported schematic or a coordinate-free CDL draft. Apply saves a separate editable project. Project JSON carries the logical snapshot, settings, junctions, and external ports. Reopen rechecks physical placement, connectivity, and access. [V4.4 guide and evidence](breadboard-generation-v44.md)

**Next priority — real-world usability and component compatibility.** Use the handoff to reproduce V4.4 and collect representative circuits before scoping V5. [Handoff](HANDOFF.md) · [Roadmap](ROADMAP.md)

| Status | Functionality |
| --- | --- |
| Implemented | Visual breadboard, schematic, and two-layer PCB editing. CDL and JSON project handling, simulation and electrical checks, format exchange, fabrication exports, approved local agent proposals, and browser project history. |
| Implemented | V3.3 Auto Clean in the editor with preview, cancel, apply, and undo/redo. V4.0–V4.3 logical-to-physical validation and single-board generation in the core API. |
| Implemented | V4.4 Generate Breadboard in the project menu and Circuit code pane, with three generation modes, independent preview, and portable derived-project data. |
| Partial | Model fidelity varies by catalog part. Firmware editing and physical serial work, while simulated firmware execution and MCU-driven GPIO are unimplemented. PCB exchange and fabrication tools cover the documented subset. |
| Current generation scope | One explicitly selected solderless board. Perfboard, stripboard, PCB, and multi-board work remain available through their existing editors. |

**Latest verification.** All **189 automated tests** passed. A fresh V4.3 replay generated and independently verified **66/66 feasible circuits in each of five modes**, with the same geometry as the recorded run. Generate Only matched all 78 V4.2 outcomes, and all 32 V4.0 validation cases matched. The isolated replay matched 148 V3.3 scenarios across four variants and all 71 V2.1 scenarios. The Chromium regression run covers the editor workflow, cancellation, and access maps after reopening. [Testing and compatibility baselines](TESTING.md)

Full optimization still has transient allocation and residual wire clutter. The independent validator continues to reject candidates with label-masked physical opens. [Known issues](KNOWN_ISSUES.md)

Start with [the editor orchestrator](../web/app.mjs), [generation worker](../web/breadboard-generation-worker.mjs), and [generation API](../core/breadboard-generation.mjs).
