# V4.3 generated breadboard routing design

V4.3 adds optional Auto Clean to the verified breadboard generation pipeline. Calling `generateBreadboard` without optimization continues to run V4.2 and returns its existing result shape.

## Reused modules and changes

| Module | Role |
| --- | --- |
| `core/breadboard-generation.mjs` | Keep normalization, seating, jumper construction, and initial validation. Invoke cleanup only after generation has a verified fallback. |
| `core/auto-clean.mjs` | Use the existing obstacle-aware router in Wires Only mode. |
| `core/breadboard-auto-clean.mjs` and `core/breadboard-coordination.mjs` | Use V3.3 Full mode for physical moves, swaps, grouping, reconstruction, and the final routing pass. |
| `core/auto-clean-objectives.mjs` | Reuse the existing presets, weights, and regression thresholds. |
| `core/physical-placement.mjs` | Verify board geometry, named pin seating, collisions, fixed anchors, and permitted jumper changes against the generated baseline. |
| `core/logical-breadboard.mjs` | Verify the final copper and metadata independently against the original schematic or CDL. Add an optional access check that reuses the verified topology and occupancy. |
| `core/generated-breadboard-cleanup.mjs` | Coordinate stage budgets, diagnostics, final mapping verification, and fallback selection. |

## API and selection

Pass `optimization: { mode: 'wires' }` or `optimization: { mode: 'full', effort: 'balanced' }` with the existing board options. The optimization object accepts the existing preset, effort, weights, thresholds, conventions, colors, and applicable Auto Clean limits. The default leaves optimization disabled. The adapter uses the existing optimizer score and adds final safeguards for access, board area, jumper count, and route regressions relative to the generated baseline. It retains the verified baseline when an attempt produces no usable candidate. A Full attempt can fall back through Wires Only within the same remaining time.

The generation time limit serves as the shared deadline when cleanup is enabled. Cleanup has a separate allowance within the time left and reserves time for final verification. Every accepted layout must complete both independent checks. Reaching an internal candidate cap can yield a complete verified incumbent within the wall-time allowance. A timeout or limit without a verified incumbent retains the original generated project. Explicit cancellation anywhere in the operation returns no project.

## Junctions, ports, and validation

Keep each logical junction at its original hole. Some junctions are only present in the returned mapping. The independent logical comparison therefore supplies the full mapping, including junctions absent from the project's annotations. Reject cleanup that disconnects, covers, or occupies a mapped junction.

For component-pin ports, keep the original access hole if it remains vacant, clear of bodies, and on the same physical net. Otherwise select an available hole on that same copper net and return the updated mapping. A junction-bound port keeps its junction hole. Both strict verification and rebuilding use the copper partition after suppressing labels.

Validate physical placement against the generated baseline and then compare the complete optimized circuit against the original source. A rejected attempt records its reason and metrics without disclosing its project. Benchmarks repeat verification after writing and reopening CDL.

## Benchmark and scope

Replay all 78 V4.2 inputs under Generate Only, Optimize Wires, and Full Quick, Balanced, and Deep with a shared preset. Compare geometry, resource budgets, allocation samples, accepted and rejected layouts, and physical access. Evaluate reduced move penalties using existing weight overrides on representative circuits. Use the studio drawing module for the rendered comparisons. Worker and editor integration belong to V4.4.
