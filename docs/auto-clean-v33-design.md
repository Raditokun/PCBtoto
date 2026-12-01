# Auto Clean V3.3 design

V3.3 keeps V3.2's greedy placement pass and adds a bounded search over complete, coordinated placements. The original worker, wire router, footprint rules, and independent validator remain the normal execution path. The V3.2 comparison uses the pinned repository revision `fe66eec`.

## Architecture and affected files

| Module | Responsibility |
| --- | --- |
| `core/breadboard-auto-clean.mjs` | Retains the greedy baseline and exact scoring. Shares a single jumper reconstruction transaction between individual and coordinated candidates. Validates each candidate against the original and independently verifies the final preview. |
| `core/breadboard-coordination.mjs` | Produces nearby swaps, local groups, translations, rotations, and arrangements of repeated motifs. Supplies deterministic search budgets for Quick, Balanced, and Deep. |
| `core/physical-placement.mjs` and `core/breadboard-footprints.mjs` | Provide unchanged occupancy, package geometry, board boundaries, protected anchors, and independent validation. |
| `core/auto-clean.mjs` and `core/auto-clean-objectives.mjs` | Continue to own exact wire measurements, routing, scoring presets, and regression limits. |
| `web/app.mjs` | Lets the user select effort independently of scoring preset in breadboard placement modes. The worker, preview, cancellation, and history paths remain in place. |
| `test/` and `benchmarks/physical-placement/` | Exercise atomicity, functional grouping, repeated circuits, strategy comparisons, performance repetitions, and profile sampling. |

## Incremental rollout

1. **V3.3a swaps.** Exchange the poses of a pair within its original board. Check both footprints and every pin with their original occupancy released. Reconstruct the entire transaction once, then check the prepared validator and original regression limits. Verify a layout where either individual move is invalid before adding group proposals.
2. **V3.3b groups.** Build a local graph from small signal nets and explicit groups. Exclude shared power, ground, and high-fanout nets from automatic grouping. Propose 2–4-part translations, rotations, and bounded rearrangements. Detect repeated motifs using part types and the named pins on their internal edges. Align compatible motifs without exchanging components or scaling pin geometry.
3. **V3.3c alternatives and effort.** Quick uses the greedy baseline. Balanced ranks a short list of swaps and group candidates. Deep evaluates more alternatives and can retry from a verified incumbent. Every effort shares the existing total candidate, validation, and time limits. Benchmark swaps, groups, and repeated organization separately before selecting default strategies.

## Correctness risks

- A pad or strip can be freed only for a member of the transaction. Fixed jumpers, externally anchored strips, and other parts remain in place. Two destination pins cannot claim the same hole, and a strip cannot receive conflicting net owners. Physical overlap or a mismatched package rejects the complete candidate.
- A swap can exchange the logical ownership of two previously occupied strips. Retarget internal jumpers only when the old ownership is released unambiguously. Build the provisional graph with all placements and ensure that every affected net's stable anchors reconnect before verification.
- Split rails, named nets, probes, assertions, solder links, and fixed endpoints remain authoritative. A detected motif is a layout preference and never grants permission to merge nets or exchange identities.
- Use the existing geometry regression caps plus explicit limits on extra jumpers and board area for coordinated candidates. Every phase retains the original and the best verified layout. When a time limit interrupts enumeration, hardware speed can affect which candidate reaches verification first.

## Benchmark acceptance

Compare pinned V3.2 and all three efforts on the full existing corpus and targeted atomic fixtures. Measure successful moves by strategy, geometry and failures per scenario, independent validity, runtime, peak RSS, and sampled allocation traffic. Repeat dense and multi-board cases in fresh processes and compare runtime distributions. Replay the 71 stable V2.1 cases. Confirm Preview, Apply, Cancel, Undo, Redo, and Wires Only gating in the browser and capture an actual coordinated result before and after Apply.
