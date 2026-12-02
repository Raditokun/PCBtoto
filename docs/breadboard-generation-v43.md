# V4.3 routing and Auto Clean for generated breadboards

The generator can optionally run the existing obstacle-aware router or the V3.3 physical optimizer. It first builds and independently verifies a complete board. Cleanup works from that verified project and returns an improvement only if it passes both the physical comparison and the logical copper check. [Architecture](breadboard-generation-v43-design.md)

## Use the core API

```js
import { generateBreadboard } from './core/breadboard-generation.mjs';
import { toCDL } from './core/project.mjs';

const source = `
circuit "Gate and shift register"
part U 74hc08
part V 74hc595
net VCC U.vcc V.vcc
net GND U.gnd V.gnd
net DATA U.1y V.ds
`;

const result = generateBreadboard(source, {
  boardType: 'bb170',
  optimization: { mode: 'full', effort: 'balanced', preset: 'readable' }
});
if (result.ok) {
  console.log(toCDL(result.project));
  console.log(result.optimization);
}
```

| Mode | API | Effect |
| --- | --- | --- |
| Generate Only | Omit `optimization` or pass `{ mode: 'none' }` | Return the V4.2 generated project and result shape. |
| Optimize Wires | `{ mode: 'wires' }` | Route existing jumpers without changing placement or socket endpoints. |
| Full Auto Clean | `{ mode: 'full', effort: 'quick' \| 'balanced' \| 'deep' }` | Reuse V3.3 placement, jumper reconstruction, and routing. Try Wires Only within the same budget if the Full proposal fails validation or the regression checks. |

Optimization accepts the existing `preset`, `weights`, `thresholds`, `conventions`, `standardColors`, and mode-specific Auto Clean limits. Readable is the default for generated boards. Balanced is the default Full effort. The elapsed-time allowance defaults to 350 ms for Wires Only and 550, 850, or 1,200 ms for Full Quick, Balanced, or Deep. `optimization.limits.timeMs` overrides the cleanup allowance. The top-level `limits.maxTimeMs` bounds the complete operation and takes precedence when less time is available. Cleanup reserves part of that time for final verification.

An optimized result reports `optimization.status`, the selected mode or fallback reason, attempted candidates' diagnostics, and stage timings. A fallback returns the original verified board. Project and mapping records are only returned for a completed generation. With optimization enabled, the existing `shouldCancel` callback receives the phase name at cooperative poll points. The phases are `generation`, `initial-validation`, `optimization`, `physical-validation`, and `final-validation`. An explicit cancellation returns `cancelled` even if generation already built a verified board.

Keep `junctions` and `portHoles` with the derived project if you need to reverify access after reopening CDL. Call `validateLogicalBreadboard(source, reopened, { junctions, portHoles })` for the strict check. Junction sockets stay on their mapped holes. When a named component-pin port loses its previous access hole, cleanup can return a different vacant socket on the same verified copper net. Printed labels play no role in that socket assignment.

### Layout safeguards

Candidates must pass the existing Auto Clean scoring and regression thresholds. The adapter also disallows increases in overlap and body hits. Wire length can grow by at most 40% or 38 editor units, whichever gives more room. Occupied area can grow by 15% or 400 square editor units, whichever gives more room. The area allowance rises to 25% when a candidate removes at least two overlaps and at least half of the original overlaps. Jumper growth is capped at 10%, rounded up, with a maximum of two additional jumpers. A circuit with zero jumpers retains zero. These are upper limits. An outcome still needs the existing optimizer's improvement and both validators' approval.

## Editable examples and before-and-after renders

Each panel uses the studio drawing module with the generated baseline and the exact optimized project.

- [74HC393 and four LED channels](../examples/breadboard-v43-counter-leds.cdl) · [Before and after](images/breadboard-v43-counter-leds.svg)
- [NE555 and 74HC595 on separate supplies](../examples/breadboard-v43-timer-shift.cdl) · [Before and after](images/breadboard-v43-timer-shift.svg)
- [Resistor blocks on an 830-tie-point board](../examples/breadboard-v43-resistor-blocks.cdl) · [Before and after](images/breadboard-v43-resistor-blocks.svg)

![Generated and optimized 74HC393 and LED layouts](images/breadboard-v43-counter-leds.svg)

## Benchmark

All five modes ran the same 78 inputs using the Readable preset for cleanup. Each mode successfully generated all 66 feasible layouts and preserved all 12 negative or cancelled outcomes. Generate Only matched the previous V4.2 geometry and search results on all 78 cases. Every successful benchmark call was serialized to CDL, reopened, and independently checked for copper, physical placement, and access. The cleanup modes also passed physical comparison against the generated baseline. [Raw results and per-case outcomes](../benchmarks/breadboard-generation/results-v43.json)

### Geometry

Totals use the first measured result for each of the 66 feasible cases. Distances and area use editor units.

| Metric | Generate Only | Wires Only | Full Quick | Full Balanced | Full Deep |
| --- | ---: | ---: | ---: | ---: | ---: |
| Overlaps | 27 | 19 | 11 | 11 | 11 |
| Crossings | 84 | 67 | 67 | 67 | 67 |
| Component-body hits | 122 | 48 | 42 | 42 | 42 |
| Wire length | 22,170.30 | 26,185.48 | 26,351.83 | 25,876.83 | 25,876.83 |
| Bends | 0 | 130 | 129 | 129 | 129 |
| Jumpers | 146 | 146 | 149 | 149 | 149 |
| Occupied area | 1,868,618 | 1,868,618 | 1,896,191 | 1,896,191 | 1,896,191 |
| Component collisions | 0 | 0 | 0 | 0 | 0 |
| Accessible port entries | 41 | 41 | 41 | 41 | 41 |
| Protected junction entries | 14 | 14 | 14 | 14 | 14 |
| Group spread | 30,798 | 30,798 | 30,836 | 30,836 | 30,836 |
| Alignment penalty | 818.5 | 818.5 | 800.5 | 800.5 | 800.5 |

Full Balanced cut overlaps by **59.3%**, crossings by **20.2%**, and body hits by **65.6%**. Aggregate wire length grew **16.7%** and occupied area grew **1.5%**. The three added jumpers were one per split-supply timer variant. No primary benchmark result needed to rebind a port. A targeted test moved a port's component, rejected its old socket, rebuilt the mapping, and verified the replacement on the physical net.

The counter and LED layout removed five of six overlaps with eight jumpers throughout. Its occupied area rose from 65,130 to 79,764. The 830-tie-point resistor blocks removed all four overlaps and 23 of 24 body hits. Wire length rose from 3,842.56 to 5,309 and the jumper count held at 11. The parallel resistor case cleared all three body hits and retained one overlap.

### Selection and rejected proposals

Wires Only accepted 20 layouts and kept 46 generated baselines. Each Full effort accepted 31 layouts, including six selected through Wires Only, and kept 35 generated baselines.

- Three Full voltage-divider proposals had a physical open hidden by matching net labels. V4.0 rejected them and the pipeline kept the generated boards.
- Two seeded 400-tie-point cases reached the Full search limit and kept their original layouts.
- Six Full proposals exceeded an area or component-body guard. The adapter found a valid wires-only alternative for each in the benchmark.
- The original cancellation cases still returned no layout. Three repeated cancellations during routing and three during final verification also returned no project or access mapping.

The movement-weight study reran six representative cases with `displacement` and `excessDisplacement` set to 0.1. It produced the same selected geometry and fallback decisions as the standard weights, so generated Full mode keeps the preset's movement weighting.

### Runtime, peak RSS, and allocation profiles

Measured on Windows x64 with Node 24.22.3 and an AMD Ryzen 5 5600G. Each case and mode ran in a fresh process. The runner made two calls per case, with five calls for six complex cases. The 150 successful calls per mode include the pipeline's own validation. Startup, reopening, and benchmark-only validation are outside the measured call.

| Mode | Median | 95th percentile | Slowest | Peak process RSS |
| --- | ---: | ---: | ---: | ---: |
| Generate Only | 18.47 ms | 45.43 ms | 60.06 ms | 107.58 MiB |
| Wires Only | 26.06 ms | 80.67 ms | 145.73 ms | 140.48 MiB |
| Full Quick | 81.83 ms | 256.30 ms | 375.29 ms | 266.07 MiB |
| Full Balanced | 84.99 ms | 256.66 ms | 416.43 ms | 289.60 MiB |
| Full Deep | 81.80 ms | 255.67 ms | 425.76 ms | 265.26 MiB |

Full Balanced's median optimization stage was 59.62 ms. Among calls reaching the second verification, the median physical and logical checks were 2.11 and 2.84 ms. The staged component, socket, and copper checks keep verification costs visible in the raw data.

V8 profiled eight calls per mode for three complex inputs. The Full V3.3 stage accounted for 61.7% of sampled in-generator CPU on the resistor blocks, 91.3% on the counter and LEDs, and 85.3% on the split-supply timer. Cumulative sampled allocation traffic across eight Full calls ranged from about 1,228 to 1,522 MiB. The separately measured peak RSS is the process high-water mark. After unprofiled eight-call batches followed by forced garbage collection, observed JS heap growth across the nine profiles was 18–543 KiB. Full search and candidate evaluation dominate the added CPU and transient memory. [V8 CPU, allocation, and heap profiles](../benchmarks/breadboard-generation/profiles-v43.json)

## Simulation and compatibility

The tests compared 251 driven clock and port samples for a timer connected to a shift register in the source, generated, and cleaned projects. The separate supply voltages and output traces matched within 100 nV. A second test reproduced the tactile switch's open, closed, and reopened voltage samples under its original stimuli.

All 182 tests passed. Fresh replays matched all 32 V4.0 decisions, all 71 V2.1 scenarios, and all 148 V3.3 scenarios across four variants.

```sh
npm test
node benchmarks/breadboard-generation/run-v43.mjs --examples
node benchmarks/breadboard-generation/run-v43.mjs --profile
```

Some overlaps and body intersections remain when the existing router and placement search cannot improve them under the selected limits. The cleanup API operates on a single solderless breadboard. V4.4 is the editor integration milestone.
