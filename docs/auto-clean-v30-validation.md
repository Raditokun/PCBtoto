# Auto Clean V3.0 validation

V3.0 models physical breadboard placement and checks hand-authored candidate projects. The editor still uses the V2.1 worker, presets, preview, and history. Breadboard, perfboard, and stripboard views continue to use Wires Only. [Design and acceptance criteria](auto-clean-v30-design.md)

## Model and validator

Use `inspectPhysicalPlacement(project)` from `core/physical-placement.mjs` to inspect board transforms and boundaries, individual holes, terminal strips and rail segments, center-gap bounds, hole occupants, and fixed jumpers. Each part record shows named pin offsets and contacts, its footprint envelope, possible orientations, and whether its current seating is eligible for placement.

Use `validatePhysicalPlacement(original, candidate)` to check a complete proposed project. It returns `valid`, `equivalent`, and issue codes with affected part, hole, wire, or endpoint IDs. Schema-valid, comparable inputs also return before and after physical measurements. The validator derives seating and logical connectivity from each input and can approve a move with retargeted, added, or removed internal jumpers.

## Verification

| Check | Result |
| --- | --- |
| Existing and new automated tests | 60/60 passed |
| Seeded physical scenarios | 28/28 validated with equivalent netlists across 14 designs |
| Physical placement validation time | 1.74 ms median, 4.94 ms worst observed |
| Stable V2.1 scenarios | 71/71 matched the stored geometry measurements, search counters, status, and netlist equivalence |
| V2.1 replay performance | 66.0 ms median and 77.68 MiB highest process peak, compared with 65.1 ms and 78.18 MiB in the stable run |

The physical benchmark uses seeds `1931` and `20261128`. It perturbs jumper paths in every design and shifts components within their original terminal strips in five designs. The corpus includes a resistor and LED, voltage divider, RC filter, pushbutton, transistor switch, 555 timer, DIP logic, multiple ICs, an external Arduino, a dense 170-hole board, split rails, locks, unsupported footprints, and a circuit with no eligible movement. The JSON records crossings, wire length, bends, overlaps, movement, component collisions, jumper count, and occupied area on the reference and seeded variant. Occupied area is the sum of the per-board bounding rectangles of occupied holes and seated part bodies, clipped to their boards. Timings are one observation per fixture on Windows x64 with Node 24.22.3 and an AMD Ryzen 5 5600G. [Physical measurements](../benchmarks/physical-placement/results.json) · [Full V2.1 replay](../benchmarks/physical-placement/v21-compatibility.json)

Adversarial coverage includes unintended shorts through terminal strips and split rails, opens through lost implicit contacts, reversed LED connections, lifted or ambiguous pins, body collisions, blocked and conflicting holes, and DIPs seated on one side of the center gap. Tests also protect locked and external parts, custom footprints, solder connections, probe holes, generated net assertions, and project metadata. [Tests](../test/physical-placement.test.mjs)

## Limits

- A proposed move must start from a supported, fully seated footprint and keep every pin on a compatible hole on its original board. Legacy board and schematic-style component geometry can limit which packages fit. The footprint rectangles describe the application workspace.
- Unsupported, partially seated, ambiguously seated, and locked components stay fixed. Existing conflicts can remain only among unchanged occupants or stationary components. The validator rejects new conflicts and obstructions.
- Fixed jumper endpoints, including connections to external parts and between boards, stay anchored. Solder links remain unchanged. Internal blank terminal strips may change electrical ownership if all stable anchors preserve their original connectivity.
- The physical benchmark measures validation. It does not run a placement search or measure V3 layout quality.

## Reproduce

```powershell
npm test
node benchmarks/auto-clean/run.mjs --out benchmarks/physical-placement/v21-compatibility.json
node benchmarks/physical-placement/run.mjs --verify-v21
```
