# V4.1 two-pin breadboard generation design

V4.1 converts a schematic project or coordinate-free CDL into a separate version 1 project containing a complete single-breadboard circuit. The core API is `generateBreadboard(source, options)`. The caller selects the board size and can choose the rail configuration where the board supports rails.

## Existing modules and planned changes

| Module | Use in generation |
| --- | --- |
| `core/project.mjs` | Reuse the project schema, CDL parser, named pin aliases, and electrical topology. Build an ordinary project that the existing tools can open and simulate. |
| `core/logical-breadboard.mjs` | Reuse V4.0 normalization and footprint preflight from one preparation call. Independently validate the completed candidate against the original source. The existing validation rules remain authoritative. |
| `core/breadboard-footprints.mjs` and `core/prototyping.mjs` | Enumerate exact named pin seats using catalog offsets, supported rotations, board dimensions, terminal strips, and rail segmentation. Limit V4.1 to V4.0-eligible two-pin components. |
| `core/physical-placement.mjs` | Share the existing body envelope calculation. Generation uses these envelopes to track collisions and blocked holes. |
| `core/breadboard-auto-clean.mjs` and `core/auto-clean.mjs` | V3.3 reconstruction repairs jumpers around moved, already seated components and protects existing anchors. Generation starts with empty strips, so it constructs fresh connections. The existing router and optimizer stay separate for the V4.3 integration. Reuse the existing wire metrics in the benchmark. |
| `core/breadboard-generation.mjs` | Add seat enumeration, bounded placement, strip ownership, junction and port hole assignment, jumper construction, and structured outcomes. |
| Tests, benchmarks, and examples | Validate newly generated projects, compare with hand-authored references, and record rejected or exhausted cases. Render representative generated projects with the repository's drawing code where available. |

## Placement and connections

1. Normalize the source and check the chosen board. Reject unsupported parts with their exact component IDs. Use V4.0 capacity bounds and count the distinct logical nets that need terminal strips for component leads. Treat each normalized partition, including a singleton, as a separate electrical identity.
2. Cache exact seats per catalog type on the board. Place the most constrained components first. Prefer existing strips of the same net, proximity to related parts, and compact placement. Use a reproducible candidate order and a bounded backtracking window.
3. Incrementally track lead occupancy, blocked holes, strip ownership, and the number of usable sockets per strip. Check capacity as parts are placed, including the sockets needed to connect occupied strips. Reserve distinct holes for junctions and supply or signal access where needed. An external junction on a supply net can use a separate rail segment.
4. Connect each net's remaining conductive groups with a capacity-aware spanning tree. Track the remaining free sockets per group and reject joins that would leave an isolated group without an exit. Use individually available holes for each jumper and emit straight wire geometry.
5. Materialize an ordinary project with the same component IDs, values, locks, and simulation metadata. Translate junction-bound metadata to physical holes. Resolve numeric net assertions against the resulting topology. Call the V4.0 validator on the complete candidate. Return the project, junction map, and port access holes only on success.

## Electrical correctness and resource limits

- Strip ownership is keyed by the complete logical partition. Descriptive supply names, color, orientation, and visual alignment have no authority over connectivity.
- Each candidate uses named lead offsets. Rotating an asymmetric component changes its pose while retaining the connection assigned to each pin. A jumper and a component lead cannot occupy the same hole. A footprint cannot obstruct a reserved access hole.
- Each search branch and leaf reconstruction is bounded by explicit work counters and a deadline. Poll cooperative cancellation during search and immediately before and after final validation. Source data stays untouched on every outcome.
- Capacity checks prove infeasibility only when a necessary condition fails. Heuristic pruning, unavailable access holes in a particular placement, and budget exhaustion report search failure. Results are deterministic given the same normalized input and limits when execution does not hit the deadline.
- The final V4.0 check independently verifies copper continuity, seating, named pin membership, and metadata. It is called for a complete proposal. A failed safety check returns diagnostics without a project.

V4.1 delivers a synchronous core API with cooperative cancellation. Multi-pin placement, automatic board selection, Auto Clean integration, workers, PCB routing, multi-board partitioning, and editor controls are outside this milestone.
