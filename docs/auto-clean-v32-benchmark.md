# Auto Clean V3.2 benchmark

Both placement orders returned **108 of 108 independently valid, electrically equivalent layouts**. Each order includes all **72 V3.1 physical scenarios**. The default Full Auto Clean moved 76 components across 38 of 54 seeded layouts. A multi-pin component moved in 23 layouts, with verified moves for TO-92 transistors, a potentiometer, a four-pin tactile switch, and DIP-8, DIP-14, and DIP-16 chips. [V3.2 design](auto-clean-v32-design.md) · [Per-scenario results for both orders](../benchmarks/physical-placement/results-v32.json)

## Method and placement order

The benchmark uses the original 18 V3.1 designs and nine new multi-pin designs, each with seeds `1931` and `20261128`. It runs Arrange and Full with Balanced settings on the same 54 seeded layouts. Each version and order runs in a fresh Node 24.22.3 process on Windows x64 with an AMD Ryzen 5 5600G. The runner alternates order across cases and measures wall time and peak process RSS before the independent result check. Each timing and memory figure is one observation per case.

| Full Auto Clean across all 54 layouts | Seeded inputs | Existing order | Largest first |
| --- | ---: | ---: | ---: |
| Wire crossings | 1,772 | 968 | 984 |
| Wire length | 165,780 | 139,736 | 139,652 |
| Bends | 848 | 539 | 539 |
| Overlapping segments | 0 | 0 | 0 |
| Jumper count | 424 | 434 | 433 |
| Occupied breadboard area | 3,528,675 | 3,047,885 | 3,048,837 |
| Component displacement | 0 | 5,584 | 5,521 |
| Component collisions | 0 | 0 | 0 |
| Components moved | — | 76 | 77 |
| Median wall time | — | 80.9 ms | 82.4 ms |
| Worst observed wall time | — | 290.4 ms | 284.1 ms |
| Highest process peak RSS | — | 127.27 MiB | 126.85 MiB |
| Independent validation and netlist equivalence | — | 54/54 | 54/54 |

Existing ID order remains the default. It produced 16 fewer crossings and a slightly lower observed median. Largest first moved one additional component, used slightly less wire, and had a slightly lower observed peak RSS. Arrange produced 1,443 crossings with the existing order and 1,465 with largest first. Its respective medians were 61.4 and 62.6 ms.

## V3.1 cohort comparison

These figures compare Full outputs on the same 36 prior inputs. V3.1 uses the recorded baseline run. The V3.2 timings are from the new run.

| Measurement | V3.1 | V3.2 existing order |
| --- | ---: | ---: |
| Wire crossings | 863 | 838 |
| Wire length | 86,966 | 84,921 |
| Bends | 400 | 376 |
| Overlapping segments | 0 | 0 |
| Components moved | 47 | 56 |
| Median elapsed time | 92.1 ms | 92.6 ms |
| Highest process peak RSS | 129.81 MiB | 127.27 MiB |
| Independent validation and netlist equivalence | 36/36 | 36/36 |

The **71 V2.1 replay scenarios** matched the stored geometry measurements, outcomes, search counters, and electrical equivalence. The automated suite passed **73 tests**. The earlier regression about keeping transistors and DIPs fixed now explicitly exercises the original two-pin scope. Its preservation assertions still run. [V3.1 baseline](../benchmarks/physical-placement/results-v31.json) · [V2.1 replay](../benchmarks/physical-placement/v32-v21-compatibility.json)

## Actual multi-pin moves

| Full example using seed `1931` | Components moved | Crossings before → after |
| --- | --- | ---: |
| TO-92 amplifier | BC547B and 2N3904, with opposite collector and emitter ordering | 13 → 6 |
| Four-pin tactile switch | Switch with both permanent pairs and the momentary contact preserved | 5 → 2 |
| Op-amp follower | LM358 DIP-8 | 18 → 2 |
| Anchored timer | NE555 DIP-8 with two added power bridges | 13 → 5 |
| Rotated logic board | 74HC04 DIP-14 | 14 → 1 |
| Split-rail register | 74HC595 DIP-16 | 37 → 6 |
| Interconnected ICs | 74HC393 and 74HC595 | 50 → 22 |

Adversarial tests reject an incorrect transistor pin mapping, a tactile orientation that bridges the two switch sides, a DIP seated on the wrong rows, package and hole collisions, and incomplete reconstruction. Removing either of the timer's two added jumpers independently fails the netlist check. The tactile simulation passes assertions before and after the momentary contact closes. [Tests](../test/multipin-auto-clean.test.mjs)

## CPU, allocations, and cancellation

The separate V8 profile runs used the pinned V3.1 commit and the current V3.2 implementation on identical inputs. The heap profiler sampled allocations at 8 KiB, including allocations collected during the call. These totals represent allocation traffic. The process peak RSS above comes from the unprofiled benchmarks.

| Full profile | V3.1 sampled allocation | V3.2 existing order | V3.2 largest first |
| --- | ---: | ---: | ---: |
| Rotated two-board case, seed `20261128` | 170.31 MiB | 166.36 MiB | 166.12 MiB |
| Interconnected ICs, seed `1931` | 28.69 MiB | 49.45 MiB | 53.16 MiB |

The rotated board remains the peak-RSS case. In the V3.2 existing-order profile, validation accounted for 52 CPU samples, geometry metrics for 45, and jumper reconstruction for 32. Candidate generation accounted for nine. Board indexing and set updates remained prominent in the allocation profile. On the interconnected-IC case V3.1 moved zero parts and V3.2 moved two. V3.2 performed additional placement, reconstruction, geometry, and validation work, with higher observed allocation traffic. [CPU stage and allocation samples](../benchmarks/physical-placement/profiles-v32.json)

The solver retains the 3,600 preliminary placements, 96 shortlisted moves, two passes, and 4.5-second time budget. A multi-pin shortlist can try one additional wire geometry with obsolete bends removed from wires attached to a moved pin. Each candidate can edit up to 48 existing local jumpers and add up to 16 bridges for the supported package sizes. It reuses hole geometry and the prepared validator and rebuilds the final topology independently before preview. Both seeds of the dense 170-hole control reached the candidate budget and returned verified improvements. The cooperative cancellation test returned the original after 197 evaluations and 31.4 ms of total work, including work before the cancel request.

## Unsuccessful cases and limits

- The existing-order Arrange run returned 15 inputs unchanged. Both locked DIP-16 seeds kept their original placements. Full could clean their wiring. Both repeated LED chain seeds also retained their original placements. The dense mixed board with seed `20261128` had no accepted component move.
- Four Full cases used longer wire than their own inputs, six occupied more board area, and two added bends. The two Arrange overlap regressions were absent in Full. The per-case report includes the individual measurements and search rejection reasons.
- Larger packages still require a compatible existing catalog model and legal seating on rows E and F. Wider DIPs, sockets, incompatible legacy pin layouts, custom footprints, and the legacy two-pin button stay fixed. The four-pin tactile footprint models a generic 0.1-inch grid layout. Check the physical lead spacing of any specific switch before treating the model as a package match.
- The search moves one package at a time. It can miss an arrangement that requires simultaneous moves or jumper changes outside the affected board and nets.

## Before and after in the editor

The captures show `dip8-anchored-timer/1931` at the same zoom. Full Auto Clean moved the NE555 one column, added two power jumpers, and reduced crossings from 13 to 5 and wire length from 2,748.2 to 2,459.4. Occupied area increased from 46,768 to 61,740.

**Before**

![NE555 seated across the gap with tangled existing wires](images/auto-clean-v32-before.png)

**After Apply**

![NE555 shifted one column with two added rail-side jumpers and fewer wire crossings](images/auto-clean-v32-after.png)

The browser confirmed Preview leaves the saved project untouched, Cancel during optimization terminates the worker and preserves the circuit, and Undo and Redo restore the exact saved states after Apply. No Auto Clean worker existed before Preview. Stripboard kept Arrange and Full disabled.

## Reproduce

```powershell
npm test
node benchmarks/auto-clean/run.mjs --out benchmarks/physical-placement/v32-v21-compatibility.json
node benchmarks/physical-placement/run-v32.mjs --verify-v21
node benchmarks/physical-placement/profile-v32.mjs
```
