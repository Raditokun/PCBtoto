# Current state

**Updated 2026-12-02.** V4.4 is committed at `ab3d17e` on `main` and `origin/main` at session start. The current increment extends preflight guidance and verified package support.

The editor generates a verified single breadboard from a supported schematic or a coordinate-free CDL draft. Apply saves a separate editable project. Project JSON carries the logical snapshot, settings, junctions, and external ports. Reopen rechecks physical placement, connectivity, and access. [V4.4 guide and evidence](breadboard-generation-v44.md)

**Next priority — real-world usability and component compatibility.** The first increment used bundled templates and the existing 7805 simulation circuit. Observe users with their own circuits and use their findings to prioritize further package support and scope V5. [Handoff](HANDOFF.md) · [Roadmap](ROADMAP.md)

| Status | Functionality |
| --- | --- |
| Implemented | Visual breadboard, schematic, and two-layer PCB editing. CDL and JSON project handling, simulation and electrical checks, format exchange, fabrication exports, approved local agent proposals, and browser project history. |
| Implemented | V3.3 Auto Clean in the editor with preview, cancel, apply, and undo/redo. V4.0–V4.3 logical-to-physical validation and single-board generation in the core API. |
| Implemented | V4.4 Generate Breadboard in the project menu and Circuit code pane, with three generation modes, independent preview, and portable derived-project data. |
| Implemented | Generation of the catalog 7805, 7812, and LM317 TO-220 regulators on all three solderless sizes. Preflight explains how to adapt virtual sources, ground symbols, instruments, and abstract logic in a schematic copy. |
| Partial | Model fidelity varies by catalog part. Firmware editing and physical serial work, while simulated firmware execution and MCU-driven GPIO are unimplemented. PCB exchange and fabrication tools cover the documented subset. |
| Current generation scope | One explicitly selected solderless board. Perfboard, stripboard, PCB, and multi-board work remain available through their existing editors. |

**Latest verification.** All **192 automated tests** passed on Node 24.22.3. The Chromium replay passed all **17 editor checks**, including the 7805 preview and the revised simulation diagnostics. A fresh V4.3 replay matched the recorded search results and geometry and independently verified **66 circuits in each of five modes** after CDL reopen. Generate Only matched all 78 V4.2 outcomes, and all 32 V4.0 validation cases matched. [Testing and compatibility baselines](TESTING.md)

Full optimization still has transient allocation and residual wire clutter. The independent validator continues to reject candidates with label-masked physical opens. [Known issues](KNOWN_ISSUES.md)

Start with [the editor orchestrator](../web/app.mjs), [generation worker](../web/breadboard-generation-worker.mjs), and [generation API](../core/breadboard-generation.mjs).
