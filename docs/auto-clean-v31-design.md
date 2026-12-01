# Auto Clean V3.1 design

V3.1 searches for physical breadboard placements of fully seated, supported two-pin components. The V2.1 optimizer remains the entry point for schematic work, free placement, and Wires Only. The existing editor worker dispatches physical Arrange Components and Full Auto Clean requests to the new solver. Projects containing only perfboard or stripboard still offer Wires Only.

## Reusable modules and affected files

| File | Responsibility |
| --- | --- |
| `core/physical-placement.mjs` | Supplies V3.0 geometry, seating, occupancy, protected jumper records, and independent validation. The new search shares its stable electrical anchors. |
| `core/prototyping.mjs` and `core/project.mjs` | Provide spatial hole lookup, coordinate transforms, endpoint identities, and electrical extraction. |
| `core/auto-clean.mjs` and `core/auto-clean-objectives.mjs` | Supply exact route measurements, the V2.1 router, preset weights, and regression limits. |
| `core/breadboard-auto-clean.mjs` | Holds the bounded placement search, temporary strip ownership, and jumper reconstruction. |
| `web/auto-clean-worker.mjs` and `web/app.mjs` | Dispatch the new modes and show verified component movement, jumper count, and occupied area in the existing preview. Apply continues to create one undo entry. |
| `benchmarks/physical-placement/` and `test/breadboard-auto-clean.test.mjs` | Cover reproducible search performance, supported and fixed parts, jumper reconstruction, electrical equivalence, and cancellation. |

## Search and validation

1. Index the incumbent layout once using the V3.0 model. A strip with other seated pins, jumper ends, or a protected anchor belongs to its current logical net. Treat split rails as separate segments and keep parts out of rail holes. Retain the original as the fallback.
2. Visit a bounded neighborhood of the original pins and nearby electrical targets. Derive exact positions from hole coordinates and rotated pin offsets. Reject conflicting strip ownership, occupied pins, body collisions, and moves beyond the user limit before building a project. Rank a short list using connection distance, occupied area, movement, and placement preferences.
3. For shortlisted moves, reconstruct jumpers only on the affected board and nets. Retarget eligible internal ends when a pin vacates an unanchored strip. Extract provisional nets after omitting a bounded set of local editable jumpers, then restore each jumper that still connects separate portions of its net. If a protected anchor is disconnected, reconnect its existing strip through free holes. Keep external and cross-board connections and solder links fixed.
4. Independently validate each promising draft against a cached, private snapshot of the original. Measure the wire geometry with V2.1, use the selected preset and regression limits, and retain the most recent verified improvement. Full Auto Clean runs the V2.1 router once on the selected layout. Rebuild both physical models and verify the final output against the original before returning it.

## Electrical risks

- Keeping the same logical endpoints is insufficient when a move leaves a shared terminal strip. The independent validator checks implicit contacts, named and measured holes, grounded or split-rail anchors, and generated net assertions.
- A displaced polarized part keeps its named pin offsets. The search assigns strips to those identities before considering a rotated pose. Locked or unsupported parts serve as obstacles and anchors. DIPs and transistors stay stationary.
- A free hole can still be inaccessible under a neighboring body. Cheap geometry checks screen candidates, and V3.0 confirms legal occupancy and clearance before preview.
- A local search can miss a solution that requires simultaneous moves or jumper changes across boards. When all candidates fail validity, thresholds, or score, the original layout remains available.

## Acceptance

Run the 28 original seeded physical scenarios and the expanded placement fixtures. Record routing and physical measurements, accepted moves, rejected candidates, budget exhaustion, cancellation, runtime, and peak process memory. Rerun all 71 V2.1 scenarios. Exercise Preview, Cancel, Apply, Undo, and Redo in the editor and capture an actual before-and-after pair.
