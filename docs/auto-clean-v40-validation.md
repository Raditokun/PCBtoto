# V4.0 schematic-to-breadboard validation

V4.0 validates a hand-authored breadboard against a schematic or CDL circuit. This milestone provides a callable core API. Automatic placement, jumper generation, and editor integration are later milestones. [Architecture](auto-clean-v40-design.md)

## Use the core API

```js
import {
  normalizeLogicalCircuit,
  checkBreadboardFootprints,
  validateLogicalBreadboard
} from './core/logical-breadboard.mjs';

const source = `
circuit "LED and resistor"
part R resistor resistance=330
part D led
net VCC R.p1
net LIMITED R.p2 D.anode
net GND D.cathode
`;

const logical = normalizeLogicalCircuit(source);
const preflight = checkBreadboardFootprints(source, { boardType: 'bb170' });
const result = validateLogicalBreadboard(source, handAuthoredProject);
```

`handAuthoredProject` is a version 1 project containing one explicit `bb170`, `bb400`, or `bb830`. For this LED circuit, place the resistor from A2 to A6 and the LED anode and cathode at D6 and D7. The A6/D6 strip makes the connection without a jumper. Keep each label on its physical net. The corpus includes this reference on a rotated board. [Reference fixtures](../benchmarks/breadboard-mapping/corpus.mjs)

- The APIs accept CDL text or a schematic project object. Logical CDL accepts positionless `part`, `junction`, and `use` instructions. Use `board off` to explicitly identify a schematic when supplying old-style positions. Legacy CDL preserves its default board semantics when every pose is supplied, and a logical source with seated pins or hole endpoints is rejected.
- If the schematic uses a junction called `OUT`, call `validateLogicalBreadboard(source, candidate, { junctions: { OUT: '@B.E6' } })` to map it to its physical hole. Transfer any port, probe, label, or pin assertion anchored there to the corresponding hole in the candidate.
- `valid` is true only when footprint, occupancy, electrical partitions, and preserved metadata all pass. `physicalValid` and `equivalent` report separate checks. A null result means the check could not run. `issues` lists the reasons for rejection. The API leaves both supplied projects untouched.
- Preflight checks package eligibility and necessary capacity bounds. A board can pass preflight and still need a different footprint arrangement or more free jumper holes.

## Validation benchmark

The benchmark used 15 original, hand-authored reference layouts and 17 cases with deliberate defects or unsupported inputs. Each positive fixture defines its expected named pin connectivity separately from its physical seats and jumper endpoints. The suite covers rotated 170-tie-point boards, 400-tie-point boards, and 830-tie-point boards with split rails.

| Expected result | Cases | Observed |
| --- | ---: | ---: |
| Valid and electrically equivalent | 15 | 15 |
| Rejected candidate | 12 | 12 |
| Infeasible board capacity | 2 | 2 |
| Unsupported footprint | 2 | 2 |
| Source already uses physical contacts | 1 | 1 |

The tests separately drive the divider, RC filter, and momentary switch with the same simulated 5 V source attached to their preserved external terminals. They compare probe samples within 100 nV and confirm that the switch output falls and recovers as the button closes and opens. The divider and RC assertions pass for both representations.

### Representative physical metrics

The figures below describe the hand-authored references in editor coordinate units. They are measurements of the fixture geometry. All accepted fixtures had zero body collisions.

| Reference | Jumpers | Crossings | Wire length | Bends | Overlaps | Occupied area |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| LED and resistor | 0 | 0 | 0 | 0 | 0 | 7,596 |
| Voltage divider | 1 | 0 | 171.00 | 0 | 0 | 32,390 |
| NE555 timer | 6 | 4 | 887.15 | 0 | 0 | 45,136 |
| Interconnected ICs | 3 | 0 | 760.00 | 0 | 0 | 66,729 |
| Repeated LED channels | 8 | 3 | 2,149.43 | 0 | 0 | 79,048.5 |
| Split rails and independent supplies | 4 | 1 | 488.81 | 0 | 0 | 63,074 |

### Runtime and memory

Measured on Windows x64 with Node v24.22.3 and an AMD Ryzen 5 5600G. Each scenario ran 25 validations in a fresh Node process. Timings include normalization and validation, including the first call in each process, and exclude startup and routing statistics. Peak RSS includes Node, the loaded fixtures, and allocations retained by the runtime during repeated validations.

| Cases | Validations | Median | Slowest | Highest process RSS |
| --- | ---: | ---: | ---: | ---: |
| All | 800 | 2.07 ms | 12.99 ms | 111.20 MiB |
| Accepted | 375 | 2.16 ms | 10.47 ms | 111.20 MiB |
| Rejected | 425 | 1.91 ms | 12.99 ms | 110.14 MiB |

The split-rail 830-tie-point fixture had the highest RSS. Its process started the measured loop at 52.96 MiB. This run measures process working set and does not isolate allocations by stage. Validation currently builds the physical model and calculates a second topology with labels suppressed, so larger boards have more hole records to process. The raw results include all samples and diagnostics. [Raw validation results](../benchmarks/breadboard-mapping/results-v40.json)

### Rejection cases and limits

- Matching labels could not mask a missing divider jumper. Continuous rails shorted two power domains that were independent on a split rail. A jumper joining unused, single-pin nets also failed.
- The validator rejected off-grid leads, an unseated DIP, colliding bodies, an obstructed jumper hole, a hole shared by a jumper and lead, a symbolic jumper endpoint, and an orphan jumper. Missing junction mappings and changed values, probes, or firmware also failed validation.
- Package eligibility follows the existing catalog geometry. SMD parts, custom models, generic off-board sources, and legacy parts with incompatible pin geometry are unsupported. For example, the catalog's legacy `74hc00` pose uses offsets that do not match the breadboard DIP seat. The compatible `74hc08` and `74hc595` were validated with their own named pins.
- Only one explicit solderless breadboard is supported. External ports are access points and carry no excitation by themselves. Jumper paths in the hand-authored fixtures can be diagonal. Route searches, backtracking, cancellation measurements, and generation success rates belong to the generation milestones.

## Reproduce

```sh
npm test
node benchmarks/breadboard-mapping/run.mjs
node benchmarks/auto-clean/run.mjs --out benchmarks/breadboard-mapping/v40-v21-compatibility.json
```

The test suite passed 125 tests, including the existing 82. The V2.1 replay matched all 71 stored scenarios across V1, V2, and V2.1. The comparison covered fixture identity and seeds, version and corpus hashes, status and reason, search counters, changed flags, electrical equivalence, and before/after metrics. Runtime and memory samples vary between runs. [New replay results](../benchmarks/breadboard-mapping/v40-v21-compatibility.json) · [Stored baseline](../benchmarks/auto-clean/results-v21.json)
