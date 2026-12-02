# V4.2 multi-pin breadboard generation design

V4.2 extends the V4.1 generator to handle compatible packages with more than two leads. It uses the same version 1 project, incremental placement state, bounded search, and independent V4.0 safety check.

## Reused modules and planned changes

| Module | Role |
| --- | --- |
| `core/breadboard-generation.mjs` | Extend cached seating domains to keep a hole for every named lead. Check strip ownership per lead and preserve the existing placement and rollback path. |
| `core/breadboard-footprints.mjs`, `core/physical-placement.mjs`, and `core/prototyping.mjs` | Reuse catalog lead offsets, orientation constraints, body envelopes, the DIP center gap, and physical holes. |
| `core/breadboard-connections.mjs` | Reuse reserved sockets and capacity-aware spanning connections. Account for conductive groups already joined by permanent package links. |
| `core/logical-breadboard.mjs` | Keep the V4.0 package preflight and source-to-physical verifier as the final safety gate. |
| Tests and benchmarks | Retain the V4.1 inputs, compare ordering choices and dense-board search, and verify generated projects after CDL serialization. |

## Placement and electrical constraints

For each part type and legal rotation, align its first catalog lead with a breadboard hole and resolve every other lead by its own named offset. Reuse the catalog's footprint checks for isolated terminals, approved rows, and pin spacing. DIP candidates start on the center-gap banks. Cache the domain by package and local pin partition so components with the same constraints reuse their legal seats.

Track holes, obstructed sockets, strip owners, and permanent links during placement and rollback. A permanent link joins physical strips only when the catalog declares that link between the corresponding named pins. A momentary switch's changing contact is still simulated. Pinless strip islands and unintended shorts remain grounds for rejection.

Compare static largest-first, the V4.1 ordering, and constrained-first ordering by the number of legal seats and relevant signal connections. Use implicit strip reuse to connect power and ground where practical. Shared supply rails do not establish functional groups.

## Dense-board experiment

The V4.1 dense fixture placed 15 of 16 identical-footprint resistors before exhausting its backtracking allowance. It required 32 of 34 terminal strips, with every component lead on its own net. Equivalent placement branches differed mainly in part order and lead orientation.

Test forward checking over live seat domains, prioritization of the most constrained free strips, and symmetry pruning for physically equivalent seats in isolated, same-footprint packings. Keep the existing work and time limits. Measure the known-feasible fixture in the original cohort and record any remaining exhausted cases. Bounded search failure does not prove infeasibility.

## Milestones and boundaries

1. Verify TO-92 parts with different pin orders, potentiometers, and the permanently paired sides of a tactile switch.
2. Enable and verify compatible DIP-8 parts, including the NE555 and LM358.
3. Enable and verify compatible DIP-14 and DIP-16 parts, including interconnected ICs and unused pins.
4. Compare the original 42 V4.1 cases and the expanded corpus. Record ordering results, timing, memory, and profiler samples. Provide editable circuits and rendered reference comparisons.

Each complete project must pass the unchanged V4.0 validator. The existing V3.3 optimizer stays separate. This milestone covers one solderless breadboard and continues to expose the core API. Routing optimization, multi-board layouts, and editor integration belong to later milestones.
