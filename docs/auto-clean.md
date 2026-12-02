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

The engine shares 48,000 A* expansions and 1.3 million routing comparisons across candidates. Each exact geometry pass has a two-million-comparison limit, and an index holds at most 6,000 segments. Auto Clean checks a 4.5-second deadline, and the browser terminates the preview worker at six seconds. Cancellation discards the candidate. If a budget expires, the engine can return the best candidate that already passed validation.

## Human layout conventions

`core/auto-clean-conventions.mjs` adds proposals and score terms to the existing placement search. It uses signal directions from explicit ports and recognized output pins, skips feedback cycles for left-to-right ordering, and applies power rails and passive orientation in schematic view. Grouping uses connectivity and explicit groups. Symmetry applies to explicitly grouped, matching parts with a shared terminal net. Component spacing and wire clearance are soft preferences. Overlapping component bodies and changed net membership remain hard constraints.

Set **Maximum part movement** to limit every placement proposal. The automatic setting caps the conventions proposal at 480 workspace units. Graph-based placement can move parts farther and incurs an extra score penalty for each part that moves beyond 480 units.

## V2.1 candidate selection

- V2.1 compares the original with bounded placement and routing candidates. It ranks up to three placement drafts using convention scores and pin separation, then measures up to two placement candidates exactly. Full Auto Clean can also route the original placement. A fallback placement can repair collisions if the first draft fails the regression limits.
- Each route pass tests short orthogonal paths first. A* then explores alternatives for paths with remaining interaction, obstacles, or detours. Changing a route replaces only its segments in the spatial index. Grid searches share typed buffers, and exact measurement reuses the routing index.
- Each metric has a normalization scale based on the original layout, project size, or both. The four presets change the weight distribution and regression limits. The selection step rejects a candidate dominated by the current best on all guarded geometry and movement metrics, then uses the weighted score for trade-offs. Fewer existing component collisions take precedence. A new collision, a moved lock, or a changed netlist disqualifies the candidate.
- The limits compare crossings, length, bends, and overlaps with the original. The overlap percentage uses the greater of the original overlap count or the number of visible links as its scale. Positive length and bend limits include bounded allowances for clearing body intersections, straightening diagonal routes that started with zero bends, and repairing existing component collisions. Zero disables all allowances for that metric. The exact formulas and defaults are in `core/auto-clean-objectives.mjs`.

Run `npm run benchmark:auto-clean` to compare all three versions in fresh Node processes using the same seeded inputs. [V2.1 benchmark report](auto-clean-v21-benchmark.md) · [V2 historical report](auto-clean-benchmark.md)

## V3.0 physical placement foundation

V3.0 added the independent physical model and validator for proposed placements and jumper changes. [V3.0 design](auto-clean-v30-design.md) · [Validation results](auto-clean-v30-validation.md)

## V3.1 two-pin breadboard placement

Arrange Components and Full Auto Clean can move supported, fully seated two-pin parts on their original breadboard. An incremental search screens hole occupancy and strip ownership, reconstructs internal jumpers for shortlisted placements, and verifies the final project against the original. Full Auto Clean also runs the V2.1 router. Wires Only, schematic cleanup, and PCB routing use their existing entry points. [V3.1 design](auto-clean-v31-design.md) · [Benchmark and editor screenshots](auto-clean-v31-benchmark.md)

## V3.2 multi-pin placement

The same search handles compatible TO-92 transistors, potentiometers, the generic four-pin tactile switch, and catalog DIP-8, DIP-14, and DIP-16 parts. It tests every named pin's rotated offset, checks footprint rules, and reconstructs all affected nets together. The tactile switch models two permanently paired terminals per side and a momentary contact between the sides. [V3.2 design](auto-clean-v32-design.md) · [Benchmark, profiles, and editor screenshots](auto-clean-v32-benchmark.md)

## V3.3 coordinated breadboard placement

Quick retains the V3.2 greedy pass. Balanced examines nearby swaps and small group moves within the remaining search budget. Deep explores more alternatives and can repeat from a verified layout. Each coordinated candidate releases occupancy for its own members, reconstructs affected jumpers as one transaction, and passes the same independent validation as an individual move. [V3.3 design](auto-clean-v33-design.md) · [Benchmark, profiles, and editor screenshots](auto-clean-v33-benchmark.md)

## V4.0 schematic-to-breadboard validation

The core API reads a schematic or coordinate-free CDL and checks whether a hand-authored breadboard can implement the same circuit. It checks the actual conductive strips, rails, and jumpers independently of matching schematic labels. [V4.0 design](auto-clean-v40-design.md) · [API usage and validation results](auto-clean-v40-validation.md)

## V4.1 two-pin breadboard generation

The core API generates a separate breadboard project from a schematic or CDL on a selected 170-, 400-, or 830-tie-point board. It places compatible two-pin parts, constructs jumpers, and verifies the completed project with V4.0. [API, example projects, and benchmark](breadboard-generation-v41.md)

## V4.2 multi-pin breadboard generation

The same core API now handles supported TO-92, potentiometer, tactile, DIP-8, DIP-14, and DIP-16 footprints. It preserves named pins and permanent links, and independently validates interconnected chips on the selected board. [API, rendered comparisons, and benchmark](breadboard-generation-v42.md)

## V4.3 generated layout cleanup

Generated breadboards can optionally run the existing wire router or Full Auto Clean. The API verifies placement, copper continuity, and port access again before selecting an optimized layout. [API, rendered comparisons, benchmark, and profiles](breadboard-generation-v43.md)
