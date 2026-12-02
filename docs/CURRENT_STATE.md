# Current state

**Updated 2026-12-02** · Code baseline `960695d` on `main`, verified at `origin/main`.

**Latest completed implementation — V4.3.** The core `generateBreadboard()` API offers Generate Only, Optimize Wires, and Full Auto Clean. Optimized results independently pass the physical and logical validators, including access-hole checks. An unsuccessful optimization retains the verified generated layout. Explicit cancellation returns no project. [V4.3 API and evidence](breadboard-generation-v43.md)

**Active work — repository continuity.** The checkout was clean at the code baseline. The pending handoff changes are documentation and the README links. **Next planned implementation — V4.4 Generate Breadboard editor integration.** Its implementation has not started. [Handoff](HANDOFF.md) · [Roadmap](ROADMAP.md)

| Status | Functionality |
| --- | --- |
| Implemented | Visual breadboard, schematic, and two-layer PCB editing. CDL and JSON project handling, simulation and electrical checks, format exchange, fabrication exports, approved local agent proposals, and browser project history. |
| Implemented | V3.3 Auto Clean in the editor with preview, cancel, apply, and undo/redo. V4.0–V4.3 logical-to-physical validation and single-board generation in the core API. |
| Partial | Model fidelity varies by catalog part. Firmware editing and physical serial work, while simulated firmware execution and MCU-driven GPIO are unimplemented. PCB exchange and fabrication tools cover the documented subset. |
| Planned or outside the current generator | Generate Breadboard editor controls and worker orchestration. The core generator accepts one explicit supported solderless board. Automatic multi-board partitioning and generation of perfboard, stripboard, or PCB copper are outside that scope. |

**Latest fresh test run.** `npm test` passed **182/182** on Node 24.22.3. **Recorded V4.3 milestone evidence.** Each of five modes passed all **66 feasible cases** from the 78-input cohort, and Generate Only matched all 78 V4.2 outcomes. Full Balanced lowered overlaps from 27 to 11 and raised total wire length by 16.7%. [Testing and compatibility baselines](TESTING.md)

**Blockers.** None identified for beginning V4.4 after approval. Its design still needs a decision on persisting derived projects and their access maps. Full optimization's transient memory and residual wire clutter are recorded limitations. [Known issues](KNOWN_ISSUES.md)

Start with [the browser orchestrator](../web/app.mjs), [the existing Auto Clean worker](../web/auto-clean-worker.mjs), and [the generation API](../core/breadboard-generation.mjs) for the next milestone.
