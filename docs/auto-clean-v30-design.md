# Auto Clean V3.0 physical placement design

V3.0 adds a breadboard physical model and an independent validator for proposed placements. The editor continues to use V2.1. Prototyping boards still offer Wires Only, and no optimizer or UI action proposes or applies a physical move in this milestone.

## Existing modules

| Module | Responsibility |
| --- | --- |
| `core/prototyping.mjs` | Defines holes, board transforms, terminal strips, split rails, and nearest-hole lookup. Its geometry remains the source for actual contact positions. |
| `core/project.mjs` | Validates project data, resolves catalog pins and endpoint coordinates, and builds electrical nets from explicit wires, named nets, grounds, and implicit hole contacts. |
| `core/catalog.mjs`, `core/physical.mjs` | Define per-pin workspace coordinates and identities, supported packages, polarity, component properties, and physical DIP pin numbers. PCB footprints use a separate coordinate system. |
| `core/erc.mjs` | Reports conflicting hole seats and other electrical problems. Existing ERC behavior stays the same. |
| `core/auto-clean.mjs`, `web/auto-clean-worker.mjs`, `web/app.mjs` | Implement V2.1 scoring, routing, worker lifecycle, preview, Apply, and history. The new model and validator have no editor dependency and run only when explicitly invoked. |

## Proposed architecture and affected files

- Add `core/physical-placement.mjs`. Reuse board and pin geometry to expose per-board holes and strips, rail and center-gap boundaries, component body envelopes, pin seats, hole occupants, locks, and external hookups. Classify fully seated resistors, capacitors, LEDs, diodes, two-pin pushbuttons, and supported PDIPs. Partial seating, overlapping board ambiguity, custom or unknown footprints, sockets, and perfboard and stripboard remain fixed.
- Given an original and a proposed project, the validator independently validates both project schemas, rebuilds physical occupancy, and extracts both electrical topologies. It checks every moved pin against its named pin geometry and original board, rejects new hole conflicts and footprint collisions, and verifies package-specific fit. A supported PDIP must seat on rows E and F across the center gap.
- Compare the net partition of stable electrical anchors. Anchors include the component pins, junctions, rail strips, named or measured holes, and preserved external or fixed-board connections. Unused internal terminal strips can change ownership to support later jumper retargeting. Exact pin-to-hole contacts remain physical checks. Preserve input identities, annotations, values, firmware, probes, and all metadata other than physical part poses and eligible internal jumpers. Preserve the meaning of generated net numbers referenced by assertions.
- Add the 14-family seeded fixture corpus under `benchmarks/physical-placement/`, adversarial coverage in `test/physical-placement.test.mjs`, and a validation benchmark and results report. Rerun the existing 71 scenarios and compare the V2.1 output geometry and equivalence with the stable run.

## Risks and acceptance criteria

- Legacy board spacing and older symbolic DIP coordinates differ from modern package layouts. The model uses actual hole coordinates. Geometry that cannot seat every pin in the supported pattern stays fixed. Dimensions are conservative workspace envelopes and are unsuitable as fabrication dimensions.
- Hole IDs encode location. Comparing every hole's net as if it were a terminal would forbid legitimate relocation. Ignoring rail and external anchors would miss shorts on exposed or power-connected copper. Validate both the logical partition and physical seats, including split rails and unchanged external hookups.
- Existing circuits may contain legacy hole conflicts or overlapping components. A proposal can repair them. It must leave any grandfathered conflicts confined to their existing stationary participants and introduce no new ones. Unsupported geometries block only moves that would change or interfere with them.
- Tests must reject shorts through terminal strips and rails, missing or ambiguous seating, reversed polarity wiring, body and hole collisions, illegal DIP seating, and movement of locks or unsupported parts. They must accept a legal hand-authored relocation with jumper endpoint changes under the same net partition. Validate all 14 seeded fixture families, preserve the existing 49 tests, and preserve connectivity and layout output on all 71 V2.1 scenarios.

## Subsequent milestones

V3.1 can use the validator to gate candidate enumeration and jumper changes for supported two-pin parts. V3.2 can add multipin and DIP placement search. V3.3 can evaluate full physical placement and wiring in the existing worker and preview. Perfboard, stripboard, and PCB optimization are outside this rollout.
