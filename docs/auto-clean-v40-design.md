# V4.0 logical-to-breadboard mapping design

V4.0 defines the contract between a logical circuit and a single hand-authored breadboard candidate. The validator returns diagnostics and leaves both projects intact. V3.3 remains the existing physical optimizer.

## Existing architecture

| Area | Reuse and extension |
| --- | --- |
| CDL, schematic, and serialization | `core/project.mjs` expands CDL modules, validates the version 1 project schema, resolves numbered pin aliases, and serializes project data with `toCDL`. The schematic renderer projects the same components and connections using separate pose and route overlays. Add an opt-in CDL parsing mode that supplies placeholder poses for logical input. |
| Electrical connectivity | `buildNets` is shared with simulation. It applies wires, labels, ground reference, conductive strips, rails, and permanent catalog links. Use its terminal partitions as the logical source of truth. Verify physical copper separately with labels removed so labels cannot hide an open. |
| Catalog, geometry, and validation | `core/catalog.mjs`, `core/prototyping.mjs`, `core/breadboard-footprints.mjs`, and `inspectPhysicalPlacement` in `core/physical-placement.mjs` supply named pins, transforms, rail segmentation, package seating, occupancy, and collision data. The existing Auto Clean validator compares two versions of an already placed board and can grandfather stationary defects. V4.0 validates a new candidate against a board-free source and requires exact seating for every package. |
| Placement and routing | `core/breadboard-auto-clean.mjs` and `core/breadboard-coordination.mjs` relocate and reconstruct jumpers in existing layouts. `core/auto-clean.mjs` handles wire routing and scoring. V4.1–V4.3 can build on these modules once the independent check is available. |
| Editor and workers | `web/auto-clean-worker.mjs` runs Auto Clean on demand. `web/app.mjs` owns preview, cancellation, apply, and snapshots for undo and redo. V4.4 will integrate those patterns with a separate derived project. V4.0 is a core API with no editor entry point. |

## Source contract

Accept an existing schematic project or CDL. The logical input can omit component poses and can use named nets or explicit wires. A legacy project with unused board geometry can still be read as a schematic. A source with explicit hole endpoints or any implicit seating is rejected so existing physical connections cannot disappear during normalization.

Canonical nets use sorted component IDs and named pins, plus named junctions. Keep singleton nets, aliases and reference status, and preserve existing port, probe, assertion, stimulus, firmware, group, and simulation metadata. Model fixed terminal links from the catalog. Switch positions and semiconductor conduction stay in the simulator. Power and ground roles are descriptive and never identify a net. Compare numeric net assertions by the actual terminal partition they select, since net IDs may shift with board placement. Schematic pose, wire geometry, PCB layout, and project display name are outside cross-representation equivalence.

## Physical candidate contract

The candidate uses one explicit 170-, 400-, or 830-tie-point breadboard. Check native supported axial and radial two-lead parts, supported TO-92 transistors, potentiometers, tactile switches, and DIP-8/14/16. Report unsupported parts even when they are unconnected. Check dimensions and named pins against existing catalog geometry. An occupied hole, a body collision, a lead off-grid, or a misplaced DIP is grounds for rejection. A jumper must use available holes on the selected board. A mapped logical junction names one distinct physical hole. Candidate labels, ports, probes, and pin assertions can reference the mapped hole. Ports are terminal declarations and represent access points for external signals.

Compare the bidirectional terminal partition to detect both splits and merges. Establish the physical partition from hardware contacts and jumpers independently of candidate labels. Check aliases and the reference selection separately. Labels may move within their verified net. Reject jumper islands without any logical terminal. A wire drawing crossing has no electrical effect. Footprint preflight may rule out impossible boards by necessary capacity limits. Passing preflight does not prove that placement or routing is feasible.

## Files and delivery

- `core/project.mjs` adds the opt-in logical CDL parser mode while retaining the default syntax and serialization.
- `core/logical-breadboard.mjs` normalizes sources, checks footprint eligibility, and validates source-to-candidate equivalence using the existing geometry and circuit models.
- `test/logical-breadboard.test.mjs` covers geometry independence, valid hand-authored layouts, unsupported inputs, shorts, opens, physical defects, and simulation equivalence.
- `benchmarks/breadboard-mapping/` records hand-authored reference and rejection cases, runtime, peak memory, and physical metrics. `docs/auto-clean-v40-validation.md` records results and remaining limitations.

Acceptance requires correct decisions on all dedicated mapping cases, preservation of simulation inputs and observed behavior for representative valid layouts, all pre-existing tests passing, and an exact electrical and layout replay of all 71 V2.1 scenarios. Search, placement generation, routing generation, automatic board selection, workers, UI, and soldered or multi-board layouts belong to later milestones.
