# Auto Clean architecture and rollout

Auto Clean creates an editable layout candidate from a validated project snapshot. The editor presents the candidate and its measurements before the user decides whether to apply it.

## Existing architecture

| Area | Reuse |
| --- | --- |
| Project model and CDL | `core/project.mjs` validates projects, canonicalizes pin aliases, locates endpoints, and round-trips layout metadata. Physical part positions and schematic positions are stored separately. |
| Electrical connectivity | `buildNets` resolves physical pins, junctions, explicit wires, aliases, ground, breadboard strips and rails, and implicit pin seating. Its net partitions are the source of truth for the equivalence check. |
| Arrangement and manual routing | `core/layout.mjs` contains connection-based placement and a small orthogonal route heuristic. Reuse its connection-based placement and preserve the quick manual wire tool. Auto Clean evaluates more paths against obstacles and interactions with other wires. |
| Breadboard and PCB | `core/prototyping.mjs` provides transformed holes, rails, and board footprints. PCB copper and fabrication geometry remain in `core/pcb.mjs`. |
| ERC and simulation | Existing ERC identifies physical hole conflicts, including socket exceptions. Simulation already consumes the extracted netlist. Regression tests can compare ERC and sampled simulation outputs without running a simulation for each cleanup candidate. |
| Editor history and preview | `web/app.mjs` already validates changes, stores undo snapshots, and resimulates committed edits. Reuse its dialog controls and SVG drawing for preview. Apply one validated project through the normal history transaction. |

## Proposed design

- A pure optimizer takes a project plus view, cleanup mode, color preference, and scoring weights. It uses finite candidate, routing, and geometry budgets. Search order and tie-breaking are stable and elapsed time is recorded separately.
- Route conductors with an orthogonal, obstacle-aware A* search. Penalize crossings, overlap, distance, and bends. Use exact pin and hole coordinates for the endpoints, with component bodies as routing obstacles. Leave a route unchanged if the search cannot find an acceptable replacement.
- Use the existing electrical graph to suggest grouped placements. Test grid-aligned candidates with the original orientation. Keep locks and existing seated positions fixed. Optimize schematic positions separately from physical placement. No graph-layout dependency is needed for these bounded, electrically validated candidates.
- Compare sorted net membership, names, reference, and hole contacts before and after. Reject a candidate that changes the complete net partition or pin seating, fails project validation, or introduces component overlaps or hole conflicts. Conductors that cross visually retain their original endpoints and junctions. Preserve component identity, properties, device models, files, probes, assertions, and PCB fabrication data.
- Run only after the user requests a preview. Use a dedicated cancellable Web Worker. Show the candidate and before/after measurements. Apply checks the source snapshot again and commits one undo entry. Cancel stops pending work and discards the candidate.

## Milestones and affected files

1. **Wires Only.** Build the metrics, topology comparison, and routing search in `core/auto-clean.mjs`. Verify on existing CDL examples and an original obstacle fixture. Preserve all board holes, rails, attached pins, and solder connections.
2. **Placement and combined cleanup.** Reuse suggestions from `core/layout.mjs`. Add Arrange Components and Full Auto Clean for schematics and free-placement circuits. Support position locks and independently stored schematic paths through `core/project.mjs`. Include the schematic path map in `core/exports.mjs` change summaries. Keep breadboard, perfboard, and stripboard placement fixed during this rollout. PCB copper remains in the PCB editor.
3. **Editor and regression coverage.** Integrate the worker, preview, and history in `web/auto-clean-worker.mjs`, `web/app.mjs`, `web/drawing.mjs`, and `web/styles.css`. Add the placement lock to `web/panels.mjs`. Document the workflow in `README.md`. Tests in `test/auto-clean.test.mjs` measure crossings, path length, bends, overlaps, component collisions, and time, and verify electrical equivalence, preservation, and repeatable results. Smoke-test Preview, Cancel, Apply, Undo, and Redo in the browser.

## Verification and limits

Run `node --test test/auto-clean.test.mjs` to reproduce the before/after measurements on generated variations of LED Blink, RC Low-Pass, Two-Board HC Inverter, and JK Ripple Counter. An original fixture tests routing around a component body. The suite also covers locked positions, solder links, stripboard cuts, firmware, simulation equivalence, and schematic route metadata.

Each routing pass has fixed search and geometry budgets. The browser cancels a preview that runs for six seconds. A bounded search retains paths it cannot replace safely. Right-angle paths can use more length than diagonal paths, so the preview reports the individual measurements alongside the weighted score.
