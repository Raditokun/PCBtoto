# V4.2 automatic multi-pin breadboard generation

The core generator now seats compatible TO-92 transistors, potentiometers, four-pin tactile switches, and DIP-8, DIP-14, and DIP-16 packages on one selected breadboard. It uses each catalog part's named pin offsets and requires compatible DIP pins on both sides of the center gap. The separate output project passes the same independent V4.0 electrical and physical verifier as a two-pin project. [Architecture](breadboard-generation-v42-design.md)

## Generate a project

```js
import { generateBreadboard } from './core/breadboard-generation.mjs';
import { toCDL } from './core/project.mjs';

const source = `
circuit "74HC595 on a breadboard"
part U 74hc595
net VCC U.16 U.10
net GND U.8 U.13
port input "Data" U.14
port input "Shift clock" U.11
port input "Latch clock" U.12
port output "QA" U.15
`;

const result = generateBreadboard(source, { boardType: 'bb170' });
if (result.ok) {
  console.log(toCDL(result.project));
  console.log(result.portHoles);
} else {
  console.error(result.status, result.issues);
}
```

The same API accepts a board-free schematic project and the existing board, rail, limit, and cancellation options. Board types are `bb170`, `bb400`, and `bb830`. The default `ordering: 'constrained'` uses legal seat counts and signal connections. The benchmark also tests `'largest'` and `'existing'`. Power and ground can reuse the same conductive strip when the logical circuit connects them. They do not determine functional grouping for the default multi-pin search.

The output preserves the component data, labels, logical junction map, external ports, probes, assertions, stimuli, and simulation settings. Permanent switch links contribute to physical connectivity. Switch changes remain state-dependent. Unused pins keep their own logical nets. A failed or cancelled call has no partial project. [API outcomes and limits](breadboard-generation-v41.md#use-the-core-api)

## Editable examples and rendered comparisons

Each comparison uses the studio's drawing module for both the hand-authored reference and its generated counterpart.

- [BC547B common-emitter amplifier](../examples/breadboard-v42-amplifier.cdl) · [Layout comparison](images/breadboard-v42-amplifier.svg)
- [Interconnected 74HC08 and 74HC595 on a 170-tie-point board](../examples/breadboard-v42-interconnected.cdl) · [Layout comparison](images/breadboard-v42-interconnected.svg)
- [NE555 and 74HC595 with separate supplies](../examples/breadboard-v42-timer-shift.cdl) · [Layout comparison](images/breadboard-v42-timer-shift.svg)

![Hand-authored reference and generated layouts of a 74HC08 connected to a 74HC595](images/breadboard-v42-interconnected.svg)

The driven split-supply test applied 5 V to the timer and 4.5 V to the shift register. It compared 251 clock and port samples between the source and generated circuit within 100 nV. The timer output switched between its low and high states and the two supply domains remained distinct.

## Benchmark results

All **66 of 66 known-feasible default-limit cases** generated and passed independent validation after writing and reopening their CDL. The 78-case suite includes all 42 original V4.1 inputs and controls. Each positive case has an independently verified physical reference. The generator receives the logical source and board selection. The benchmark uses reference geometry after generation for the comparison. [Raw V4.2 results](../benchmarks/breadboard-generation/results-v42.json) · [Fresh pre-edit V4.1 replay](../benchmarks/breadboard-generation/results-v42-v41-baseline.json)

### Generation success by board and package

Counts include every known-feasible default-limit case. A circuit can appear in several package rows.

| Board | Verified / known feasible |
| --- | ---: |
| 170 tie points | 22 / 22 |
| 400 tie points | 23 / 23 |
| 830 tie points | 21 / 21 |

| Package class | Verified / known feasible |
| --- | ---: |
| Two-pin component present | 49 / 49 |
| TO-92 | 6 / 6 |
| Potentiometer | 3 / 3 |
| Four-pin tactile switch | 3 / 3 |
| DIP-8 | 10 / 10 |
| DIP-14 | 9 / 9 |
| DIP-16 | 11 / 11 |

### V4.1 compatibility and dense packing

All 31 previously successful cases retained their recorded geometry, validation results, and search counters. Of the other 11 original inputs, two improved. The previous unsupported TO-92 case generated successfully. The 16-resistor case needing 32 isolated terminal strips on a 34-strip board changed from search exhaustion to a valid layout. Its candidate checks fell from **256,904 to 3,192**, placement attempts from **815 to 16**, and backtracks from **800 to zero**. The default limits stayed fixed.

In that dense case, static largest-first and V4.1 ordering each exhausted the budget. The constrained search considered live seat domains, discarded equivalent lead-reversed seats, and prioritized strips with the fewest available partners. A branch was pruned when placing a part would leave too few usable strips for the remaining independent leads. This reduced duplicate branching without a restart or higher limits.

| Ordering trial | V4.1 ordering | Largest-first | Constrained-first |
| --- | --- | --- | --- |
| Dense isolated resistors, bb170 | Exhausted, 800 backtracks | Exhausted, 800 backtracks | Generated, zero backtracks |
| NE555 with six access sockets, bb170 | Generated, four backtracks | Generated, zero backtracks | Generated, four backtracks |
| 74HC393 and four LEDs, bb400 | Generated, eight jumpers | Generated, nine jumpers | Generated, eight jumpers |
| Other three ordering trials | All generated | All generated | All generated |

Constrained-first recovered the dense case and largest-first did better on the socket-constrained timer. The timer fixture exercised five reconstruction attempts under the default order before reserving six distinct, electrically correct supply access holes.

### Physical metrics

Totals cover the 34 successful cases containing multi-pin components. Reference designs have varying placement styles, including seeded variations. Distances and area use editor units.

| Metric | Hand-authored | Generated |
| --- | ---: | ---: |
| Jumpers | 118 | 86 |
| Crossings | 91 | 38 |
| Wire length | 20,258.77 | 9,936.11 |
| Wire bends | 0 | 0 |
| Wire overlaps | 0 | 12 |
| Occupied area | 1,520,050 | 804,809 |
| Component collisions | 0 | 0 |

The original 31 matched successful cases retained 60 jumpers, 46 crossings, wire length 12,234.19, 15 overlaps, and occupied area 991,579 in total. The additional multi-pin comparisons show the visual overlap trade-off. Straight jumpers can cross each other or a component's drawing. The validator checks actual copper continuity, package seating, and jumper sockets. Routing optimization belongs to V4.3.

### Runtime and memory

Measured on Windows x64 with Node 24.22.3 and an AMD Ryzen 5 5600G. Each case ran five calls in a fresh process. Timing includes the generator's independent safety gate. It excludes startup, the benchmark's second verification, and geometry measurement. Peak RSS is the process high-water mark.

| Cohort | Calls | Median | 95th percentile | Slowest | Peak RSS |
| --- | ---: | ---: | ---: | ---: | ---: |
| V4.1, all original cases | 210 | 12.92 ms | 48.14 ms | 196.79 ms | 106.12 MiB |
| V4.2, all original cases | 210 | 8.75 ms | 29.88 ms | 48.43 ms | 106.32 MiB |
| V4.1, 31 matched successes | 155 | 14.44 ms | 49.77 ms | 196.79 ms | 106.12 MiB |
| V4.2, 31 matched successes | 155 | 12.27 ms | 32.19 ms | 48.43 ms | 106.32 MiB |
| V4.2, successful multi-pin cases | 170 | 9.81 ms | 31.40 ms | 49.79 ms | 109.69 MiB |
| V4.2, full suite | 390 | 9.13 ms | 31.26 ms | 49.79 ms | 109.69 MiB |

The pre-edit replay's slowest sample exceeded the earlier published V4.1 run's 58.54 ms. The table gives both distribution and worst observed values so that single-run variance is visible.

### CPU and allocation profiles

V8 sampled 30 calls on each of four fixtures. Footprint enumeration accounted for 48.3% of sampled in-generator CPU on the split-supply timer case and 42.3% on the counter and LEDs. The 40-resistor case spent 38.5% on ranking and 26.7% on independent validation. On the recovered dense case, independent validation and ranking accounted for 31.2% and 25.3% respectively.

Footprint enumeration reuses a pad buffer and resolves exact grid coordinates through a table built once per call. Ranking combines pin occupancy and ownership in one scan. In separate unprofiled batches of 30 calls, the four fixtures showed 485–676 KiB more JS heap after forced garbage collection than before the batch. The sampled allocation totals in the profile are cumulative allocations during instrumented work. [V8 profiles and heap measurements](../benchmarks/breadboard-generation/profiles-v42.json)

## Rejections and remaining limits

- No default-limit known-feasible cases failed. The two nondefault dense ordering trials exhausted the search, and four original V4.1 forced-budget controls returned `search-budget-exhausted`. Both cancellation controls returned `cancelled` after tentatively placing components, with their source preserved and no project returned.
- The five input and capacity controls from V4.1 included a TO-92 case that is now supported. The remaining four kept their expected outcomes. The expanded suite also rejected an incompatible legacy DIP and a 170-tie-point board with insufficient strips for three isolated DIP-16 packages. SMD footprints and unsupported catalog pin geometry still produce explicit rejections.
- The dense search improvement applies to identical two-pin footprints with isolated terminals on a nearly full board. Mixed-package and routing bottlenecks can still exhaust bounded search. Jumpers use the assigned nets' strips and available sockets, including groups already joined by permanent package links.
- V4.2 provides the core API for one solderless breadboard. Full Auto Clean integration, multi-board layouts, and editor integration are later milestones.

## Reproduce and verify

```sh
npm test
node benchmarks/breadboard-generation/run-v42.mjs --examples
node benchmarks/breadboard-generation/run-v42.mjs --profile
```

All 167 tests passed. The old unsupported multi-pin assertion became a positive TO-92 regression test, and the dense budget test still verifies exhaustion under a smaller candidate limit. Fresh replays matched all 32 V4.0 decisions, all 71 V2.1 scenarios, and all 148 V3.3 scenarios across four variants. [V4.0 decisions](auto-clean-v40-validation.md) · [V3.3 benchmark](auto-clean-v33-benchmark.md)
