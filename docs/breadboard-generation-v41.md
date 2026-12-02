# V4.1 automatic two-pin breadboard generation

V4.1 builds a separate, editable breadboard project from a logical schematic or CDL. It places supported two-pin components, reserves accessible holes, and connects the strips that need jumpers. Every returned layout passes independent V4.0 validation against the original source. [Architecture](breadboard-generation-v41-design.md)

## Use the core API

```js
import { generateBreadboard } from './core/breadboard-generation.mjs';
import { toCDL } from './core/project.mjs';

const source = `
circuit "LED and resistor"
part R resistor resistance=330
part D led
net VCC R.p1
net LIMITED R.p2 D.anode
net GND D.cathode
port input "Supply" R.p1
port input "Return" D.cathode
`;

const result = generateBreadboard(source, { boardType: 'bb170' });
if (result.ok) {
  console.log(toCDL(result.project));
  console.log(result.portHoles);
} else {
  console.error(result.status, result.issues);
}
```

Choose `bb170`, `bb400`, or `bb830`. The 170-tie-point board has no rails. The 400- and 830-tie-point boards also accept `rails: 'split'` or `rails: 'continuous'`. The selected board is fixed for that call.

The generator supports the V4.0-compatible two-pin resistor, capacitor, LED, diode, and inductor types from the catalog. It keeps the exact part type and values. V4.0-eligible multi-pin parts are reported as unsupported by this milestone. Logical ports are access points for external sources or signals.

A successful result includes the version 1 `project`, independent `validation`, and separate `junctions` and `portHoles` maps. The project brings across labels, groups, notes, locks, firmware, probes, stimuli, assertions, and simulation settings. A port still identifies its original terminal. Its access map identifies an available hole electrically connected to that terminal. Numeric net assertions are rebound to the corresponding physical net. Keep the junction map when you want to repeat independent validation later.

| Status | Meaning |
| --- | --- |
| `generated` | The project passed independent electrical and physical validation. |
| `invalid-source` | The schematic, CDL, or source metadata could not be normalized. |
| `unsupported` | A named component has no eligible two-pin footprint for this milestone. |
| `infeasible` | A necessary board capacity or footprint condition failed. |
| `search-budget-exhausted` | The bounded search ended without a complete verified layout. |
| `cancelled` | The cancellation signal or callback stopped the search. |
| `internal-validation-failure` | The final safety check rejected the constructed candidate. |
| `invalid-options` | The board selection, rail configuration, or search limits were invalid. |

`issues` contains diagnostic codes and, where applicable, affected component IDs, nets, boards, or limits. A failed result omits the project. The API accepts an already-aborted `signal` or a `shouldCancel` function for cooperative cancellation during synchronous work. Durations are checked at poll points. Parsing and final independent validation run as individual synchronous calls.

| `limits` option | Default | Maximum |
| --- | ---: | ---: |
| `maxTimeMs` | 2,500 | 10,000 |
| `candidateChecks` | 450,000 | 3,000,000 |
| `placementAttempts` | 4,000 | 20,000 |
| `backtracks` | 800 | 4,000 |
| `backtrackDepth` | 12 | 350 |
| `branchWidth` | 16 | 64 |
| `jumperAttempts` | 48 | 256 |
| `jumperChecks` | 300,000 | 2,500,000 |

## Open generated examples

The CDL files are ordinary Ohmwork projects. Import them in the existing editor to inspect the parts and jumper endpoints. The images use the same renderer as the breadboard view.

- [LED and series resistor project](../examples/breadboard-v41-led.cdl) · [Rendered layout](images/breadboard-v41-led.svg)
- [RC low-pass filter project](../examples/breadboard-v41-filter.cdl) · [Rendered layout](images/breadboard-v41-filter.svg)
- [Four LED channels project](../examples/breadboard-v41-led-bank.cdl) · [Rendered layout](images/breadboard-v41-led-bank.svg)

![Four generated LED channels on a 400-tie-point breadboard](images/breadboard-v41-led-bank.svg)

## Generation benchmark

The corpus includes all seven applicable V4.0 two-pin references, compatible variants on all three board sizes, series and parallel resistor networks, isolated terminals, and seeded circuits of 12, 24, and 40 resistors. Every known-feasible case has an independently verified physical reference. The generator receives the source and board selection. Reference layouts are used for comparison afterward.

| Cases | Count | Observed |
| --- | ---: | --- |
| Known-feasible, default limits | 32 | 31 generated and independently verified, one exhausted |
| Unsupported or invalid source | 3 | All returned the expected rejection |
| Proven capacity failure | 2 | Both returned the expected rejection |
| Forced search limits on a feasible layout | 4 | All returned `search-budget-exhausted` |
| Cancellation during placement | 1 | Cancelled after five components were tentatively placed |

The default-limit success rate was **96.9%**. All 31 successful projects passed independent verification after serialization to CDL and parsing back. The same source ordering variants produced identical poses, wires, and search counts. The driven RC filter test compared the original and generated probe traces within 100 nV and confirmed the timed assertion passed.

### Layout comparison

Totals cover the 31 generated/reference pairs. The reference fixtures include alternate board sizes and repeated seeds. Distances and area use editor units. Component collisions were zero on both sides.

| Metric | Physical references | Generated |
| --- | ---: | ---: |
| Jumpers | 182 | 60 |
| Crossings | 467 | 46 |
| Wire length | 46,902.64 | 12,234.19 |
| Bends | 0 | 0 |
| Wire overlaps | 8 | 15 |
| Occupied area | 1,574,934 | 991,579 |

The four-LED case used four jumpers instead of eight on the reference. One tentative placement was rejected because it would have consumed a required jumper socket. The ten-branch parallel resistor case backtracked four times and generated four jumpers against 18 in its reference. The aggregate overlap count increased. This milestone uses straight jumper paths and does not optimize routing around component bodies.

### Runtime and memory

Measured with Node 24.22.3 on Windows x64 and an AMD Ryzen 5 5600G. Each scenario ran five calls in its own Node process. Timing includes the generator's final safety check and excludes startup, the benchmark's second verification, and geometry measurements. Peak RSS is the process high-water mark and includes the Node runtime and loaded input.

| Calls | Count | Median | Slowest | Highest process RSS |
| --- | ---: | ---: | ---: | ---: |
| All | 210 | 10.88 ms | 58.54 ms | 107.59 MiB |
| Successful | 155 | 14.23 ms | 58.54 ms | 107.59 MiB |

The 40-resistor case with seed 20261128 recorded both the slowest call and highest process RSS. Its starting RSS was 56.60 MiB. The raw data includes timing samples, placement and socket checks, attempts, backtracks, and per-scenario geometry for both layouts. [Raw benchmark results](../benchmarks/breadboard-generation/results-v41.json)

### Unsuccessful cases and limits

- The known-feasible 170-tie-point case with 16 resistors and 32 isolated lead nets exhausted 800 backtracks. The search reached 15 placements after 256,904 candidate checks and never reached jumper construction. The independently verified reference confirms the case fits. The bounded heuristic can miss layouts in near-full strip packings.
- The four forced budget cases stopped on the backtrack, candidate, jumper, and elapsed-time limits. The cancellation control stopped on poll 100 during placement. None of these outcomes exposed a partial project.
- A case with 62 distinct component nets fit the raw hole count of a 400-tie-point board. It required 62 terminal strips where 60 were available, so preflight proved it infeasible. The other proven capacity failure exceeded the 170-tie-point board's lead capacity.
- The jumper builder uses the strips assigned to component pins or junctions. It can miss layouts that would need an additional relay strip for jumper fan-out. The bounded placement and socket choices can also miss a valid arrangement after earlier commitments.
- V4.1 delivers a core API. Multi-pin generation, automatic board selection, routing optimization, worker integration, and editor commands are later milestones.

## Reproduce and verify

Use the V4.1 implementation for this historical replay. The current benchmark retains the same inputs and records which outcomes changed with multi-pin support. [V4.2 benchmark](breadboard-generation-v42.md)

```sh
npm test
node benchmarks/breadboard-generation/run.mjs --examples
```

All 154 tests passed. Fresh replays matched all 32 V4.0 decisions and all 71 V2.1 scenarios. V3.3's 148-scenario replay matched stored poses, routes, geometry metrics, and search counters across all four variants. [V4.0 validation](auto-clean-v40-validation.md) · [V3.3 benchmark](auto-clean-v33-benchmark.md)
