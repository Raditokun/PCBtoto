# Auto Clean V2 benchmark report

**1 December 2026** · Baseline `388eb4de4f3efbf8186b915d7c0cf3aab964b802` · Node.js 24.22.3 · Windows x64 · AMD Ryzen 5 5600G

This is the historical V1–V2 comparison. The current runner benchmarks all three versions and uses the same pinned V1 and V2 implementations. [V2.1 benchmark report](auto-clean-v21-benchmark.md)

The expanded optimizer preserved the electrical netlist in **71 of 71 scenarios**. It found a lower-scoring valid layout for all 70 perturbed inputs and preserved the clean, locked control. Compared with the baseline outputs, total crossings fell 0.9% and cumulative component movement fell 59.3%. The tradeoffs were longer wires, more bends and overlaps, and higher active memory use in the largest cases. [Per-case results](../benchmarks/auto-clean/results.json)

## Corpus and method

- The corpus contains 36 designs. It combines five shipped examples, 30 generated designs, and one locked straight-wire control. The generated families cover RC ladders, divider banks, clock fanout trees, digital feedback loops, matched bridges, and LED banks. Each family has 10-, 25-, 50-, 100-, and 250-component designs. [Corpus generator](../benchmarks/auto-clean/corpus.mjs)
- Seeds `1931` and `20261128` produce two variants per design, with different position and bend perturbations. The generator keeps physical board seating fixed and perturbs only schematic positions, unseated positions, or visual wire paths. The runner checks each seeded variant against its reference netlist before timing it.
- The runner extracts the original optimizer and its dependencies from the pinned Git commit. It runs both versions with the same input and mode in fresh Node processes, alternating run order. Each row records baseline and improved before/after metrics, elapsed optimizer time, process peak RSS, preserved-path count, and netlist equivalence. Timings are one observation per version and seed. [Runner](../benchmarks/auto-clean/run.mjs)
- Peak RSS is the process high-water mark. The report records it after loading the fixture and optimizer, then again after the timed call. It includes the Node runtime and represents active benchmark memory. Browser idle heap was outside this measurement.

```sh
npm run benchmark:auto-clean
npm run benchmark:auto-clean -- --match divider-banks-250 --out divider-banks.json
node --test test/auto-clean.test.mjs
```

## Layout results

These are sums across the 71 scenarios. Length and displacement use workspace units. Alignment sums the horizontal and vertical distance from the five-unit grid. Displacement measures movement from the seeded input. Both versions used the same input geometries. Their weighted scores include different terms, so the table compares the underlying measurements.

| Metric | Seeded input | Baseline output | Expanded output | Cases better / worse than baseline |
| --- | ---: | ---: | ---: | ---: |
| Wire crossings | 110,609 | 82,727 | 81,989 | 26 / 25 |
| Total wire length | 5,973,654 | 4,616,107 | 4,821,266 | 27 / 37 |
| Wire bends | 11,790 | 11,684 | 13,359 | 22 / 36 |
| Component collisions | 780 | 119 | 119 | 0 / 0 |
| Component alignment penalty | 12,697 | 2,127 | 2,127 | 0 / 0 |
| Component displacement | 0 | 2,426,829 | 987,214 | 14 / 9 |
| Wire overlaps | 1 | 434 | 674 | 17 / 18 |
| Wire segments through unrelated bodies | 13,995 | 7,853 | 7,965 | 19 / 17 |
| Equivalent netlists | 71 | 71 | 71 | 0 / 0 |

The expanded engine reduced its signal-flow penalty in 14 cases, power and ground placement penalty in seven, symmetry penalty in 10, component-spacing penalty in 51, and wire clearance penalty in 54. The seeded corpus relies heavily on diagonal detours, so it did not show a reduction in the tight-parallel-run metric. A separate orthogonal fixture verifies that the parallel spacing preference eliminates a tight run and can be disabled. [Regression tests](../test/auto-clean.test.mjs)

## Execution and memory

Each specified component count has 12 generated scenarios. P95 uses the nearest-rank method. Memory columns report median peak RSS through the end of optimization.

| Components | Cases | Median ms baseline / expanded | P95 ms baseline / expanded | Peak RSS MiB baseline / expanded | Expanded search budget hits |
| --- | ---: | ---: | ---: | ---: | ---: |
| 10 | 12 | 21.5 / 20.8 | 64.1 / 45.2 | 58.2 / 57.2 | 0 |
| 25 | 12 | 46.7 / 52.6 | 236.2 / 146.4 | 60.6 / 59.1 | 0 |
| 50 | 12 | 133.6 / 117.4 | 271.6 / 296.5 | 65.9 / 65.6 | 4 |
| 100 | 12 | 230.1 / 214.2 | 286.7 / 366.9 | 68.6 / 75.1 | 9 |
| 250 | 12 | 306.8 / 353.8 | 479.4 / 689.4 | 80.7 / 94.8 | 10 |
| All | 71 | 95.5 / 105.6 | 362.9 / 378.0 | 65.0 / 65.3 | 23 |

The median peak RSS before optimization was 50.4 MiB for both versions. The highest measured peak rose from 97.5 to 115.1 MiB. The slowest expanded case was `divider-banks-250/20261128` with 373 wires. It took 689 ms and used its 1.3 million route comparison budget, retaining 369 existing paths.

A separate V8 CPU profile of that case captured 513 samples inside Auto Clean. Placement and candidate scoring accounted for 270 samples, measurement and validation for 143, and route search for 100. Path analysis, segment interaction, and spatial queries dominated the profile. Repeated scoring of dense layouts is the main bottleneck in this case. The spatial index and edge cache help routing, while crowded nets and long segments still generate many comparisons.

## Unsuccessful cases and limitations

- The locked straight-wire control returned the original project. Cancellation and deadline tests also returned the original snapshot. All timed corpus runs returned a result, including 23 runs that retained validated partial improvements after a search budget ended.
- `rc-ladder-250/20261128` retained 1,212 crossings after cleanup versus 456 in the baseline output and used more wire length. Its expanded run retained 322 existing paths after exhausting the expansion budget. `divider-banks-50/20261128` rose from 173 to 333 bends and from one to 41 overlaps relative to the baseline. `feedback-loops-250/20261128` rose from zero to 104 overlaps. These cases show the tradeoffs of bounded placement and orthogonal routing.
- The heuristic treats port direction and recognized drivers as evidence for left-to-right flow. Feedback ordering, dense buses, and circuits with ambiguous signal direction can still need manual layout. Symmetry depends on matching grouped parts with a shared terminal net. Power and ground conventions position schematic symbols, and explicit bus or rail drawing remains manual.
- Schematic and free-placement layouts support placement cleanup. The physical breadboard, perfboard, and stripboard workflow keeps parts in place and cleans jumper paths. The engine rejects changes to net membership, pin seating, locked positions, and new component collisions. The preview can retain pre-existing defects and paths the bounded search could not improve.
- The browser check verified that opening Auto Clean settings starts zero optimizer workers. Preview starts a temporary worker, and cancellation releases it and preserves the editor state. The benchmark measures solver time and excludes browser drawing and worker startup. [Architecture and limits](auto-clean.md)
