# Auto Clean V3.3 benchmark

All four variants returned **148 of 148 independently valid, electrically equivalent outputs**. Quick matched pinned V3.2 placements, jumper endpoints, and routes on all 148 cases. Balanced moved 135 components across 59 of 74 seeded layouts, compared with 92 across 42 for V3.2. Deep moved 143 across 59. [Design](auto-clean-v33-design.md) · [Raw comparison](../benchmarks/physical-placement/results-v33.json)

## Full Auto Clean comparison

The corpus contains the 27 V3.2 designs and ten coordination designs. Both existing seeds run in Arrange and Full using Balanced scoring. The runner uses fresh Node 24.22.3 x64 processes on Windows with an AMD Ryzen 5 5600G and alternates execution order. V3.2 runs from the pinned Git revision. Timing and RSS in this table are single observations per case.

| Measurement across 74 Full layouts | Seeded inputs | V3.2 | Quick | Balanced | Deep |
| --- | ---: | ---: | ---: | ---: | ---: |
| Wire crossings | 1,806 | 998 | 998 | 1,022 | 1,025 |
| Wire length | 193,220 | 167,725 | 167,725 | 163,005 | 157,129 |
| Wire bends | 848 | 587 | 587 | 563 | 515 |
| Overlapping segments | 38 | 38 | 38 | 25 | 25 |
| Jumper count | 502 | 518 | 518 | 519 | 518 |
| Occupied breadboard area | 4,066,090 | 3,555,773 | 3,555,773 | 3,528,508 | 3,441,634 |
| Component collisions | 0 | 0 | 0 | 0 | 0 |
| Component displacement | 0 | 6,296 | 6,296 | 8,690 | 11,534 |
| Functional grouping penalty | 95,040 | 79,781 | 79,781 | 79,179 | 78,712 |
| Alignment penalty | 17,980 | 14,750 | 14,750 | 14,693 | 14,940 |
| Component spacing penalty | 142.46 | 239.05 | 239.05 | 239.05 | 239.05 |
| Median runtime | — | 74.9 ms | 76.3 ms | 84.6 ms | 91.1 ms |
| Worst observed runtime | — | 302.2 ms | 359.9 ms | 312.0 ms | 298.8 ms |
| Highest process peak RSS | — | 131.63 MiB | 130.99 MiB | 131.91 MiB | 132.94 MiB |

Length and displacement use workspace units. Occupied area uses squared workspace units. Balanced shortened Full wire length by 2.8% against V3.2 and reduced overlaps by 34.2%. It increased total Full crossings by 24 and used one additional jumper. Deep shortened wire by 6.3%, with 27 additional crossings and more component movement. In Arrange, crossings fell from 1,473 with V3.2 to 1,402 with Balanced and 1,386 with Deep. Arrange medians were 56.8, 58.7, 71.8, and 81.8 ms for V3.2, Quick, Balanced, and Deep. [Per-scenario regressions](auto-clean-v33-regressions.md)

## What coordination added

| Arrange example, seed `1931` | V3.2 wire length | Balanced | Deep | Result |
| --- | ---: | ---: | ---: | --- |
| Two occupied slots | 1,190.0 | 810.0 | 810.0 | A resistor and diode exchanged slots. Either half of the swap alone fails occupancy validation. |
| Parallel load pair | 689.0 | 613.1 | 385.8 | Both resistors moved together and kept their shared strip connections. |
| Three-part load bank | 689.0 | 613.1 | 385.8 | Three resistors moved together. |
| Dense board with locked parts | 689.0 | 613.1 | 423.6 | A two-part group moved while every locked component stayed fixed. |
| Anchored group jumper | 841.0 | 727.1 | 385.8 | Balanced retargeted a jumper. Deep found a layout where that jumper was redundant. |
| Coupled DIPs | 3,633.8 | 3,536.3 | 3,536.3 | Both chips remained seated across the center gap after a verified swap. |
| Staggered LED channels | 2,276.5 | 2,200.5 | 2,181.5 | Group translation reduced length. The repeated-layout difference went from 171 to 95 in Balanced. |
| Coordinated rotation | 841.0 | 689.0 | 689.0 | A 180° rotation moved two parts and preserved their pin identities. |
| Protected swap control | 1,190.0 | 1,190.0 | 1,190.0 | A measured strip prevented the swap. All efforts kept the input. |

Balanced selected 32 coordinated transactions in each mode, with four swaps, 26 translations, and two rotations. Deep selected 62, with four swaps, 56 translations, and two rotations. Balanced selected 27 two-part, four three-part, and one four-part transactions. Deep selected 51 two-part, ten three-part, and one four-part transactions. The single-component phase accepted 136 individual moves across each mode in all three efforts. These are accepted search actions. A part can move again in a later transaction.

| Isolated strategy on 22 Arrange layouts | Probes | Shortlisted | Layouts with a selected coordinated move |
| --- | ---: | ---: | ---: |
| Swaps | 52 | 4 | 4 |
| Groups | 288 | 54 | 18 |
| Repeated motif templates | 8 | 4 | 0 |

Repeated motif templates stay experimental. Functional grouping still detects the three LED channels through their matching named signal connections and keeps the common power and ground outside the group graph. Group moves can improve those channels using the measured repetition penalty. The isolated template proposals did not beat their incumbents. [Isolated strategy runs and rejection reasons](../benchmarks/physical-placement/results-v33.json)

## Repeated timings and resource profiling

The table reports five fresh Full runs per variant as median and minimum–maximum wall time. This separates routine timing spread from the extra coordinated work.

| Case | V3.2 | Quick | Balanced | Deep |
| --- | ---: | ---: | ---: | ---: |
| Rotated two-board case | 207.3 ms (200.8–214.8) | 213.2 ms (206.1–218.2) | 220.1 ms (215.7–233.5) | 230.8 ms (224.2–262.3) |
| Dense 170-hole case | 296.6 ms (276.3–312.1) | 291.8 ms (288.3–300.9) | 300.2 ms (289.4–310.8) | 302.0 ms (293.1–306.7) |
| Dense locked group | 50.2 ms (49.7–52.9) | 51.7 ms (48.0–56.3) | 56.4 ms (55.7–59.4) | 63.1 ms (60.8–64.7) |

| Profiled allocation traffic | V3.2 | Quick | Balanced | Deep |
| --- | ---: | ---: | ---: | ---: |
| Rotated two-board case | 168.26 MiB | 169.40 MiB | 176.97 MiB | 180.34 MiB |
| Dense 170-hole case | 170.20 MiB | 170.69 MiB | 169.22 MiB | 167.22 MiB |
| Dense locked group | 25.23 MiB | 25.27 MiB | 26.49 MiB | 32.26 MiB |

The V8 profiler samples allocations at 8 KiB, including those collected during the call. The resulting traffic differs from peak RSS. In the rotated case, the Balanced profile had 58 CPU samples in validation, 38 in exact geometry, 36 in jumper reconstruction, and 12 in coordinated alternatives. Board indexing and set updates remained prominent. Both dense 170-hole seeds used their existing greedy budget before reaching the coordinated pass. Their runtime ranges overlap across all variants. The dense locked group and rotated case show additional work at higher efforts. [CPU stage counts and sampled allocations](../benchmarks/physical-placement/profiles-v33.json)

## Bounds, failures, and editor verification

- The original total budget remains 3,600 preliminary candidates, 96 shortlisted placements, and a 4.5-second deadline. Balanced uses up to 48 coordinated probes and nine shortlisted alternatives within the remaining budget. Deep uses up to 132 and 26 across at most three coordinated rounds. In Full, the coordinated phase consumed 994 probes and 130 shortlists for Balanced and 2,889 probes and 317 shortlists for Deep. The coordinated phase reached its own limit in eight Balanced cases and twelve Deep cases. Wall-time pressure can affect which candidates finish on different hardware.
- Five Balanced and six Deep Full cases had more crossings than their V3.2 outputs. Balanced did not increase wire length in any Full case. Deep did so in one. The two protected-swap seeds returned unchanged because reassigning a measured strip would change its net. Coordinated moves remain local to one board. The search can miss improvements that need a larger group or several unattractive moves before a gain. [Measured regressions by scenario](auto-clean-v33-regressions.md)
- The cooperative cancellation case stopped after 20 coordinated probes and returned the original. In the browser, Cancel terminated the active preview worker and preserved the saved project. The worker audit found zero idle Auto Clean workers. The effort control was independent of the scoring preset and hidden for Wires Only. Stripboard still offered only Wires Only.
- All 82 tests passed, including the prior 73. The earlier router integration test explicitly uses Quick for its V3.2 length comparison. All 71 V2.1 replay scenarios matched their stored geometry, outcomes, search counters, and netlist equivalence. [V2.1 replay](../benchmarks/physical-placement/v33-v21-compatibility.json)

## Before and after in the editor

Both captures use `anchored-group-rewire/1931` at the same zoom. Quick Arrange found no applicable move. Deep Full moved both resistors together, preserved the measured strip, reduced wire length from **841 to 421**, and removed one redundant jumper. Occupied area fell from **16,848 to 5,084**. The preview left the project untouched until Apply. Undo and Redo restored the exact saved states.

**Before**

![Two parallel resistors distant from their source and an extra jumper to the observed strip](images/auto-clean-v33-before.png)

**After Apply**

![Both parallel resistors nearer the source with two remaining jumpers](images/auto-clean-v33-after.png)

## Reproduce

```powershell
npm test
node benchmarks/auto-clean/run.mjs --out benchmarks/physical-placement/v33-v21-compatibility.json
node benchmarks/physical-placement/run-v33.mjs --verify-v21
node benchmarks/physical-placement/run-v33.mjs --profiles-only
```
