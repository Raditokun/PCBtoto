# Auto Clean V3.1 benchmark

All **72 physical runs** preserved circuit connectivity and passed an independent placement check. The solver moved **47 components across 19 of 36 seeded layouts**, covering 11 of the 18 designs. Full Auto Clean also cleaned wire paths in the 17 layouts where placement stayed fixed.

The corpus retains the 14 V3.0 designs and both existing seeds. It adds a scattered divider, repeated LED chains, a mixed-polarity circuit with an inductor, and a rotated second breadboard. Each of the 36 inputs runs in both modes with Balanced settings. The runner uses fresh Node 24.22.3 x64 processes on Windows with an AMD Ryzen 5 5600G. It records optimizer wall time and process peak RSS before independently verifying the output. Timings and memory are single observations per run. [Fixtures](../benchmarks/physical-placement/corpus.mjs) · [All 72 measurements and search diagnostics](../benchmarks/physical-placement/results-v31.json)

## Layout changes

Geometry values are totals across the same 36 layouts. Length and displacement use workspace units. Occupied area uses squared workspace units and covers the bounding rectangle of occupied holes and seated component bodies on each breadboard.

| Measurement | Seeded inputs | Arrange Components | Full Auto Clean |
| --- | ---: | ---: | ---: |
| Wire crossings | 1,327 | 1,281 | 863 |
| Wire length | 97,730 | 94,005 | 86,966 |
| Bends | 524 | 476 | 400 |
| Overlapping segments | 0 | 0 | 0 |
| Jumper count | 262 | 266 | 266 |
| Occupied breadboard area | 2,314,141 | 2,189,874 | 2,189,874 |
| Component displacement | 0 | 3,108 | 3,108 |
| Component collisions | 0 | 0 | 0 |
| Equivalent and valid layouts | — | 36/36 | 36/36 |

The 19 changed placements retargeted 20 jumper connections, added eight, and removed four. The split-rail fixtures used four retargeted connections per seed while preserving the two independent supplies. The timer with seed `1931` moved three two-pin parts, removed two redundant jumpers, and cut occupied area from 170,676 to 123,727. Its DIP stayed fixed. The scattered divider repositioned both resistors and kept all three jumpers, including a retargeted internal link.

## Search, performance, and cancellation

| Measurement | Arrange Components | Full Auto Clean |
| --- | ---: | ---: |
| Preliminary candidate evaluations across 36 layouts | 29,106 | 29,106 |
| Shortlisted placement evaluations | 645 | 645 |
| Independent shortlist or routing checks | 645 | 678 |
| Runs reaching a search budget | 2 | 2 |
| Median elapsed time | 77.4 ms | 92.1 ms |
| Worst observed elapsed time | 257.3 ms | 312.3 ms |
| Worst observed process peak RSS | 124.50 MiB | 129.81 MiB |

The search allows up to 3,600 preliminary placements, 96 shortlisted moves, two passes, 32 editable jumpers per candidate, and four new bridges per candidate. The default displacement limit is 152 workspace units per component. The 4.5-second optimizer deadline includes the Full routing pass. A prepared validator retains one private copy of the original topology during shortlisting. It independently revalidates the selected output against the original before returning it. The browser creates the worker on Preview and terminates it on completion or Cancel.

In Arrange mode, the preliminary search rejected 7,459 positions for pin spacing, 6,276 for strip ownership, 3,366 for occupied holes, and 2,304 for footprint bounds or collisions. The score and regression limits rejected another 535 shortlisted moves. The raw report includes all reason counts. Both dense-board seeds reached the candidate budget and returned verified improvements. The rotated two-board design had the highest memory peak in both modes. The memory results are process high-water marks and include the Node runtime.

The cooperative cancel test returned an exact copy of the original dense layout after 1,694 preliminary candidates and 119.7 ms of work. This elapsed time includes work before cancellation was requested. In the browser, Cancel closed the running preview, left the saved project unchanged, and terminated its worker. No Auto Clean worker was running before Preview. [Cancellation and per-case results](../benchmarks/physical-placement/results-v31.json)

## Unsuccessful cases and limits

- Arrange kept 17 of 36 inputs unchanged. These included the locked control, DIP-only board designs, both repeated LED chain seeds, and both seeds of the original voltage divider. Full improved wiring in those cases. The separate scattered divider had room for both resistors to move.
- Full produced longer wire in three cases, more bends in two, and a larger occupied area in three. No run introduced an extra crossing or overlapping segment. On the mixed-polarity circuit with seed `1931`, wire length grew from 1,051 to 1,081 and three jumpers were added. The result used two fewer bends and reduced the occupied area from 35,392 to 33,712.
- The greedy search checks local one-part moves. It can miss arrangements that require simultaneous moves or connections outside the affected strips. It moves fully seated supported resistors, capacitors, LEDs, diodes, and inductors within their original breadboard. DIP ICs, transistors, pushbuttons, locked parts, custom packages, and off-board parts stay fixed. Perfboard and stripboard support Wires Only.

## Editor verification

Both captures show the seeded `scattered-divider/1931` circuit at the same fitted zoom. Full Auto Clean moved both resistors, reduced crossings from three to zero, shortened wire from 948.2 to 511 workspace units, and retained three jumpers.

**Before**

![Voltage divider with resistors on opposite sides of the breadboard and crossing jumpers](images/auto-clean-v31-before.png)

**After Apply**

![Voltage divider with both resistors grouped on the upper side and orthogonal jumpers](images/auto-clean-v31-after.png)

Browser checks covered Arrange preview, Full preview, Cancel during a running search, Apply, Undo, and Redo. Preview kept the saved project unchanged until Apply. Undo and Redo restored the exact saved project for each state. A stripboard-only project kept Arrange and Full disabled. All **66 automated tests** passed, including the previous 60.

All **71 V2.1 replay cases** matched the stored geometry measurements, search counters, status, and electrical equivalence. The replay median was 73.0 ms and the highest process peak was 78.55 MiB. These values describe a fresh run of the same optimizer. [V2.1 replay](../benchmarks/physical-placement/v31-v21-compatibility.json)

## Reproduce

```powershell
npm test
node benchmarks/auto-clean/run.mjs --out benchmarks/physical-placement/v31-v21-compatibility.json
node benchmarks/physical-placement/run-v31.mjs --verify-v21
```
