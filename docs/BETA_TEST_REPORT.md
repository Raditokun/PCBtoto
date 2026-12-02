# Beta test report

**Status on 2026-12-02.** Beta is in progress. The circuit matrix, analytical checks, and Chromium workflow replay have run. Human usability sessions and physical measurements are pending.

## Corpus and generation

The 30 original cases cover six circuit families. Each case has a natural-language brief, coordinate-free CDL, a separate source drive, and fixed simulation checks. Development has 18 cases and the holdout has 12. All 30 had a verified sparse reference layout on the 830-tie-point board in both rail configurations. The reference constructor seats each package in its own columns and connects same-net strips with explicit jumpers. It shares catalog geometry and independent validation with the product. [Fixtures and provenance](../benchmarks/beta/README.md) · [Raw results](../benchmarks/beta/evidence/automated.json)

| Board and rails | Generate Only | Optimize Wires | Full Balanced |
| --- | ---: | ---: | ---: |
| 170, no rails | 30/30 | 30/30 | 30/30 |
| 400, continuous | 30/30 | 30/30 | 30/30 |
| 400, split | 30/30 | 30/30 | 30/30 |
| 830, continuous | 30/30 | 30/30 | 30/30 |
| 830, split | 30/30 | 30/30 | 30/30 |

All **450/450** returned layouts passed independent post-CDL-reopen seating, copper, and access validation. The 830 known-feasible denominator was **180/180** attempts, including **108/108 development** and **72/72 holdout**. The 170 and 400 counts use all attempted fixtures. No corpus cases were excluded. No invalid or partial layout was returned as successful.

Full Balanced accepted 66 optimized layouts and kept 84 verified baselines. In 33 attempts across seven distinct circuits, the independent validator rejected the Full proposal for an electrical mismatch. The returned layout verified every time. This repeats [GEN-03](KNOWN_ISSUES.md) on realistic inputs. Optimize Wires accepted 51 layouts, kept 85 already-clean baselines and kept 14 after the proposed changes exceeded the geometry limits.

| Mode, 150 runs each | Median / P95 | Peak Node RSS | Jumpers | Crossings | Body intersections | Overlaps |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Generate Only | 29.7 / 51.4 ms | 76.8 MiB | 489 | 137 | 286 | 54 |
| Optimize Wires | 43.8 / 74.1 ms | 78.3 MiB | 489 | 110 | 152 | 29 |
| Full Balanced | 111.5 / 252.3 ms | 150.4 MiB | 484 | 110 | 152 | 29 |

Generation used fresh Node processes and reports nearest-rank percentiles. Peak RSS includes Node and module startup. The elapsed and CPU samples in the raw data cover generation and its built-in checks. Reopen, independent validation, and layout metrics run afterward.

## Simulation and design correctness

**29/30 circuits and 60/61 measurements** met the fixed tolerances, including all **12/12 holdout circuits**. The RC charge was 3.165 V at one time constant. The low-pass response at cutoff was 0.707 magnitude at −45.00°. The silicon diode forward drop was 0.713 V. The common-emitter amplifier moved −0.206 V for a +0.1 V input step. The two op-amp gain and offset examples gave about 2.000 V and 1.000 V. The NE555 one-shot measured 2.420 ms. The flip-flop changed output 14 ns after the clock edge in the catalog model. [All readings and prescribed bounds](../benchmarks/beta/evidence/automated.json)

The NPN switch read −20.5 µV at its collector while on. This misses the frozen nonnegative range by 20.5 µV. A separate DC check reproduced it at 5 V input. At 3 V and 4 V the same load read +1.30 mV and +0.64 mV, with collector current close to 5 mA at all three drive levels. This isolates the discrepancy to deep saturation in the simplified BJT model. The other switch readings, emitter follower, and amplifier cases passed. Hardware readings remain pending.

The Beta circuits were authored by a coding assistant from the recorded case intents using the CDL grammar and catalog. A deliberate wrong divider ratio in the regression test yields a physically equivalent layout and a 0.455 V output against a 2.5 V requirement. That is a design error. A valid coordinate-free file raising `Invalid part` on import was a product defect. Beta fixed editor import and Apply Code while preserving positioned and physical CDL. The documentation now gives the external port and testbench procedure. A blind documentation-only trial by a separate person or agent remains pending. [Authoring guide](../benchmarks/beta/README.md#author-from-a-fresh-checkout)

## Editor, persistence, and browser performance

Headless Chrome 158 imported and simulated **30/30** logical circuits and driven copies. It generated, applied, switched away from, and reopened all 30 verified results. The exported simulations reproduced the same single NPN tolerance miss. Creating a schematic through CDL, changing a resistor value, and undoing and redoing the edit passed. The divider transferred as Project JSON to a fresh Chromium context with three ports and the protected junction and verified again after reload. All **17** separate V4.4 browser checks passed, including draft generation, cancellation, existing Auto Clean, verification invalidation, and rechecking. [Browser samples and workflow results](../benchmarks/beta/evidence/browser.json)

| Browser operation, 30 cases | Median / P95 |
| --- | ---: |
| Simulation settings to result available | 41.5 / 67.0 ms |
| Generation submit to verified preview | 108.7 / 261.9 ms |
| Apply and save | 52.7 / 67.0 ms |
| Switch to logical source | 41.6 / 50.3 ms |
| Reopen derived layout and verify | 137.3 / 171.0 ms |

The isolated idle sample used 3.55–3.86 MiB of renderer JS heap and 10.1 ms of main-thread task time over 1.23 seconds, about 0.8% of that interval. The one-frame divider simulation was available in 35.9 ms and the 1,101-frame NE556 simulation in 108.8 ms. Renderer heap increased about 0.19 MiB and 11.9 MiB, respectively, across those separate simulation runs including result export. Renderer task-time deltas were 121 ms and 145 ms across the sampled windows. Worker-isolate heap and CPU peaks were unavailable in these samples.

Both the divider and two-chip latched indicator ran three preview-and-close cycles and four cancellations. All **216/216** observed generation workers terminated, with zero active at idle or after close. The renderer samples showed one persistent simulation scope. The long-task observer recorded 71 tasks from 50 to 109 ms during the full replay. Of those, 33 began within 180 ms after generation returned and 38 fell outside that window. None began while the generation worker was active. The workload includes rendering, project switching, and simulation export. This timing identifies where to profile rendering and persistence more closely.

Renderer heap and listener counts rose in parts of the replay and fell in others. The listener count fell from 132 after the divider workload to 37 after the indicator workload. The preview DOM was removed after each close. These are short observations under ordinary garbage collection. They cannot establish retained heap, worker memory, or the absence of a long-session leak.

Two instrumented replays narrowed five long tasks to loading and simulating the driven circuit or applying the verified board. The longest task was 118 ms while applying the latched-indicator board. Direct scene, dialog, and chart markup assignments each took at most 3.9 ms, and each observed storage write took at most 0.2 ms. These synchronous writes explain only part of the long tasks. The samples did not break down style, layout, paint, or the rest of the renderer task. [Instrumented editor samples](../benchmarks/beta/evidence/editor-profile.json)

## Compatibility

All **203** automated tests passed. V2.1 matched 71 cases. V3.3 matched 148 cases across four variants, including positions and routes. V4.0 matched 32 mapping decisions. V4.2 and V4.3 each matched 78 cases, with 66 independently verified V4.3 layouts in each of the five modes. The V4.2 replay retained the recorded V4.1 differences, and V4.3 Generate Only matched all 78 V4.2 outcomes. Windows checkout line endings changed three V2.1 file hashes. The corresponding Git blobs matched the stored hashes, and the replayed behavior matched. [Compatibility summary](../benchmarks/beta/evidence/compatibility.json) · [Replay commands](TESTING.md#compatibility-baselines)

The confirmed high-severity import defect is fixed. The automated corpus found no unresolved critical or high-severity defects in the supported workflow. The model tolerance miss and measured editor tasks remain open. [Known issues](KNOWN_ISSUES.md)

## Human and physical acceptance

The automated run supplies no human or lab observations. The owner still needs **five measured assemblies** and **three independent user sessions**, with the results logged in the [manual guide](BETA_MANUAL_TESTING.md) and [feedback template](BETA_FEEDBACK_TEMPLATE.md). Keep Beta open while those checks and the simulation exception are outstanding. V5 remains queued behind Beta.
