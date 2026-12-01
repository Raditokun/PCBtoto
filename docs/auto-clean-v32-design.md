# Auto Clean V3.2 design

Extend the V3.1 one-component search to move supported multi-pin footprints. The independent validator remains the final gate for every applicable preview. The editor uses the existing local worker, presets, and history. Perfboards and stripboards retain Wires Only.

## Reusable modules and affected files

| Module | Change |
| --- | --- |
| `core/catalog.mjs`, `core/physical.mjs` | Reuse each package's named pins and signed workspace offsets. Add a generic four-pin tactile switch with a documented 0.1-inch breadboard grid and two permanently paired contact groups. Keep the existing two-pin button unchanged. |
| `core/breadboard-footprints.mjs` | Describe legal board-relative orientations, body envelopes and clearance, terminal groups, and center-gap requirements. Known legacy symbol geometries and custom or ambiguous footprints remain fixed. |
| `core/project.mjs` and `core/physical-placement.mjs` | Extract the tactile switch's permanent terminal links and share footprint rules with the independent validator. Keep the simulated switch contact conditional on the existing pressed state. |
| `core/breadboard-auto-clean.mjs` | Use the same candidate loop for every named pin. Reuse transformed offsets and scratch ownership maps, and reconnect every affected logical net in one bounded candidate. Benchmark ID order against larger footprints first under the same limits and seed. |
| `web/app.mjs` and `web/drawing.mjs` | Explain eligible packages and use the existing momentary controls and history for the new component. The Auto Clean worker entry point remains unchanged. |
| `test/` and `benchmarks/physical-placement/` | Add phase-specific geometry, topology, and automatic-movement cases. Replay the 72 V3.1 and 71 V2.1 scenarios. Measure runtime, peak RSS, and CPU and heap allocation profiles. Capture an editor before-and-after pair. |

## Implementation sequence

1. V3.2a generalizes the candidate and reconstruction loops. Verify TO-92 transistors with different existing pin orders, a potentiometer, and the four-pin tactile switch before enabling DIP movement.
2. V3.2b enables fully seated catalog PDIP-8 parts, including NE555 and LM358. The existing pin mapping must land on rows E and F, with aligned columns across the center gap.
3. V3.2c enables catalog PDIP-14 and PDIP-16 parts with the same geometry rule. Larger packages, sockets, parts with display-only pin coordinates, and bespoke pin mappings stay stationary.

## Electrical risks and guardrails

- All pins keep their original identities and offsets. Two transistor variants can share a package and place their collector and emitter on opposite leads. No rule substitutes one pin order for another.
- Each candidate assigns a logical owner to every occupied strip. The tactile model joins the two terminals on each side in electrical extraction and keeps the two sides isolated while open. Its allowed mounting orientations prevent the breadboard copper from bypassing the switch.
- Larger packages can change several implicit connections at once. Build a provisional topology, apply bounded internal jumper edits, and check every affected net's stable anchors. Reject the entire candidate if any required bridge is impossible or any protected anchor changes meaning.
- DIP body geometry, pin spacing, and center gap are checked on the rotated physical board. Existing legacy boards and older symbol-style IC records cannot be assumed to fit modern package coordinates. No package offsets or pin names are inferred from an IC label.
- Keep the verified incumbent throughout the search. Decline a move that needs unavailable holes, changes a locked or external connection, or cannot fit inside the deadline and candidate limits. Full mode runs the same V2.1 router before the final independent validation.
