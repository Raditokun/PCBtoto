# Auto Clean V2.1 benchmark

V2.1 preserved electrical connectivity in **71 of 71 scenarios** across 36 designs. Compared with V2, it used **4.3% less total wire**, produced **30.2% fewer bends** and **88.0% fewer overlaps**, and moved components **17.4% less** in total. Median runtime fell from 90.3 to 65.1 ms. The largest observed process peak fell from 100.36 to 78.18 MiB.

Total crossings fell 7.6%, with much of that improvement concentrated in dense designs. Crossings increased in 43 scenarios and the median rose from 15 to 28. The component movement median also rose from 376 to 419 workspace units. [Per-scenario regressions](auto-clean-v21-scenarios.md) · [Raw measurements](../benchmarks/auto-clean/results-v21.json)

## Method

- The run uses the unchanged V2 corpus, the same 36 designs and 71 scenarios, and the two existing seeds, `1931` and `20261128`. The 10-, 25-, 50-, 100-, and 250-component tiers are all represented. Each version receives the exact same serialized project and options. The rerun reproduced the historical V1 and V2 output geometry on all six geometry metrics for every case.
- V1 uses the pinned Git revision. V2 uses a pinned source patch whose two optimizer files are checked against the published source hashes. V2.1 uses Balanced and the same conventions options in the current workspace. Each scenario runs in fresh Node 24.22.3 x64 processes on Windows with an AMD Ryzen 5 5600G. The runner rotates the order of the three versions between scenarios. Each timing and memory observation is from one process per scenario, so these figures describe the run and include normal runtime variation. [V2 historical report](auto-clean-benchmark.md)
- Geometry measures the output visible in the scenario's view. Length and movement are in workspace units. Crossings count unique intersection points per link pair, excluding their shared electrical endpoint. Overlap counts intersecting collinear segment pairs. Movement sums the distances from original component positions. Collisions count intersecting component body pairs.
- Elapsed time covers the optimizer call. Peak RSS is the process high-water mark immediately after the call, and peak RSS rise subtracts the high-water mark recorded just before it. Idle RSS and idle heap were measured after module import and forced GC, before reading the fixture. RSS includes the Node runtime. The browser smoke test separately checked worker lifecycle.

## Aggregate results

Geometry and time are sums across 71 cases. Memory values are means across independent processes.

| Measurement | V1 | V2 | V2.1 | V2.1 vs. V2 |
| --- | ---: | ---: | ---: | ---: |
| Crossings | 82,727 | 81,989 | 75,766 | −7.6% |
| Wire length | 4,616,107 | 4,821,266 | 4,616,240 | −4.3% |
| Bends | 11,684 | 13,359 | 9,327 | −30.2% |
| Overlapping segments | 434 | 674 | 81 | −88.0% |
| Component movement | 2,426,829 | 987,214 | 815,776 | −17.4% |
| Component collisions | 119 | 119 | 119 | 0% |
| Elapsed time (ms) | 9,092.0 | 9,782.7 | 8,476.2 | −13.4% |
| Peak RSS (MiB) | 62.44 | 65.51 | 60.70 | −7.3% |
| Peak RSS rise (MiB) | 15.90 | 18.89 | 14.05 | −25.6% |
| Idle RSS (MiB) | 46.42 | 46.51 | 46.52 | +0.01 MiB |
| Idle heap used (MiB) | 5.14 | 5.20 | 5.22 | +0.02 MiB |
| Equivalent netlists | 71/71 | 71/71 | 71/71 | 0 |

## Medians

| Measurement | V1 | V2 | V2.1 |
| --- | ---: | ---: | ---: |
| Crossings | 7 | 15 | 28 |
| Wire length | 17,597 | 17,619 | 17,345 |
| Bends | 104 | 89 | 61 |
| Overlapping segments | 0 | 0 | 0 |
| Component movement | 376 | 376 | 419 |
| Component collisions | 0 | 0 | 0 |
| Elapsed time (ms) | 85.1 | 90.3 | 65.1 |
| Peak RSS (MiB) | 61.51 | 61.71 | 57.77 |
| Peak RSS rise (MiB) | 14.92 | 15.17 | 11.13 |
| Idle RSS (MiB) | 46.44 | 46.52 | 46.54 |
| Idle heap used (MiB) | 5.13 | 5.18 | 5.22 |

## Worst observed results

Each row uses the largest observed value for each version. The maxima can come from different scenarios.

| Measurement | V1 | V2 | V2.1 |
| --- | ---: | ---: | ---: |
| Crossings | 18,290 | 18,043 | 16,092 |
| Wire length | 554,698 | 554,665 | 517,464 |
| Bends | 626 | 884 | 564 |
| Overlapping segments | 109 | 127 | 21 |
| Component movement | 407,933 | 355,063 | 355,063 |
| Component collisions | 40 | 40 | 40 |
| Elapsed time (ms) | 420.1 | 639.5 | 567.5 |
| Peak RSS (MiB) | 93.88 | 100.36 | 78.18 |
| Peak RSS rise (MiB) | 47.25 | 53.59 | 31.27 |
| Idle RSS (MiB) | 46.64 | 46.70 | 46.89 |
| Idle heap used (MiB) | 5.45 | 5.47 | 5.22 |

No version returned a non-equivalent circuit. V2.1 introduced no component collisions in the corpus. The remaining 119 collisions were already present in circuits where movement was disabled.

## Where the regressions came from

V2 chose the placement before the final routing pass. Its placement scoring favored short moves and layout conventions on provisional wire paths. The routing pass then optimized a different cost on a fixed arrangement. In dense layouts that extra pressure could produce detours. V2 also allowed new segment overlaps when a path removed at least three crossings. On the 250-component RC ladder with seed `20261128`, V2 moved components 1,341 units, compared with 357,705 units in V1. Wire length rose from 136,798 to 215,894 and bends rose from 511 to 884. V2.1 kept the 1,341-unit placement and finished at 212,327 length, 521 bends, and 21 overlaps.

The profiling run used V8 CPU stack sampling and heap allocation sampling at an 8 KiB interval. Stage counts attribute each active sample to its outermost optimizer stage. The allocation estimates include objects collected by GC during the call. They estimate allocation traffic and are separate from the peak resident-memory measurements above.

| Scenario / Version | Placement samples | Routing samples | Measurement samples | Validation samples | Other samples | Sampled allocation (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Divider banks 250 / V1 | 183 | 69 | 121 | 6 | 10 | 442.3 |
| Divider banks 250 / V2 | 358 | 116 | 174 | 8 | 10 | 925.2 |
| Divider banks 250 / V2.1 | 31 | 349 | 99 | 7 | 16 | 259.8 |
| LED bank 250 / V1 | 0 | 110 | 121 | 8 | 8 | 307.5 |
| LED bank 250 / V2 | 0 | 150 | 183 | 6 | 8 | 468.4 |
| LED bank 250 / V2.1 | 0 | 373 | 101 | 6 | 13 | 285.6 |

Both profiles use seed `20261128`. In V2's divider banks run, placement took 358 samples and repeatedly built indexes and measured crossings for each draft. Querying the index created a Set and a cell-key array per query. Geometry scoring also recreated clearance rectangles and path segments, and A* allocated typed buffers per route. V2.1 shortlists placement with pin spans, reuses segments and clearance geometry, visits indexed segments without allocating a query Set, and reuses A* buffers across wires. Sampled allocation traffic fell **71.9%** on the divider banks case and **39.0%** on the LED bank case. [Divider banks profile](../benchmarks/auto-clean/profiles-v21.json) · [LED bank profile](../benchmarks/auto-clean/profile-v21-led-bank.json)

## Per-scenario regressions and limits

- **Crossings** increased in 43 cases versus V2. The largest increase was `divider-banks-50/20261128`, from 546 to 676. Its starting layout had 1,135 crossings. **Wire length** increased in nine cases, most on `feedback-loops-50/20261128`, from 12,916 to 14,890. **Bends** increased in three cases. **Overlap** increased in one case, `feedback-loops-100/20261128`, from zero to one.
- **Movement** increased in eight cases. The largest increase was `matched-bridges-25/1931`, where a compact rearrangement moved parts a total of 9,422 units compared with 61 in V2. Users who want to limit individual moves can set **Maximum part movement**. The benchmark used the automatic setting, which allows larger graph-based moves.
- **Runtime** increased in nine cases. The largest increase was `led-bank-250/20261128`, from 347.2 to 565.8 ms. Trying short orthogonal paths before bounded A* spent more time evaluating routing interactions on the dense existing paths. It reduced that scenario's crossings from 18,043 to 16,092 and bends from 657 to 564. Fourteen scenarios had higher peak RSS, with the largest increase 2.41 MiB.
- V2.1 improved 69 layouts and kept two unchanged. The locked control had no improvement in any version. `led-blink/1931` kept its starting layout because the extra bends exceeded the regression allowance. V2.1 reached search budgets in 19 cases and returned verified improvements in those cases. [All 71 scenario deltas](auto-clean-v21-scenarios.md)
- The router can retain old routes, including diagonals, when it cannot find an acceptable orthogonal alternative. Thresholds protect the starting layout, so they cannot guarantee a win against every earlier algorithm's output. Component placement on breadboards, perfboards, and stripboards stays out of scope. The idle Node heap rose by about 41 KiB at the median. The browser test found no Auto Clean worker before Preview and verified termination after cancellation and completion.

## Editor screenshots and verification

Both captures use the original seeded `rc-ladder-10/20261128` schematic and the Balanced preset in Full Auto Clean mode. The editor fit each state to the canvas. Crossings went from 34 to 4, wire length from 6,350 to 1,359, bends from 20 to 9, and collisions from one to zero.

**Before**

![Seeded RC ladder with diagonal detours and overlapping components](images/auto-clean-v21-before.png)

**After Apply**

![Cleaned RC ladder with aligned components and orthogonal wires](images/auto-clean-v21-after.png)

The browser smoke test exercised all four preset choices in the settings list, custom weight and threshold inputs, cancellation during optimization, preview without changing the project, Apply, and serialized project restoration through Undo and Redo. All 49 automated tests passed, including the existing 47.

## Reproduce

```powershell
npm test
npm run benchmark:auto-clean
node benchmarks/auto-clean/profile.mjs
node benchmarks/auto-clean/profile.mjs --match led-bank-250/20261128 --out benchmarks/auto-clean/profile-v21-led-bank.json
```
