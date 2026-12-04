# Digital Logic Analyzer · Stage 2

Stage 2 derives Karnaugh maps and exact two-level Boolean covers from the values evaluated in Stage 1. It runs through the same core, CLI, and one-shot browser worker. Minimized forms are verified against the evaluated circuit on every required row.

## Use the CLI

```sh
node tools/cli.mjs logic examples/logic-full-adder.cdl --minimize both --out full-adder.json
node tools/cli.mjs logic examples/logic-multiplexer.cdl --minimize sop --out multiplexer.json
node tools/cli.mjs logic examples/logic-seven-segment.cdl --minimize pos --out seven-segment.json
```

The 7448 example gives a separate function and map for each segment. The existing model's non-decimal BCD glyphs are approximate. An equivalent 7447 circuit can emit high-impedance outputs, which remain visible as `Z`.

Pass a JSON file using `--options` to configure signal selection, display labels, masks, map generation, and minimization budgets. This example keeps the full Stage 1 table and requests only Carry minimization.

```json
{
  "dontCares": [{"output": "Carry", "rows": [0]}],
  "minimize": {
    "form": "both",
    "outputs": ["Carry"],
    "maps": true,
    "limits": {"maxAlternatives": 2, "maxCoverNodes": 12000}
  }
}
```

The flag `--minimize sop|pos|both` can set the form directly and takes precedence over the form in the options file. Incorrect options and verification errors produce a nonzero CLI exit code. A limited minimization still returns the Stage 1 report and a diagnostic.

The saved examples show a full CLI report and a standalone SOP cover whose single group wraps around both axes. [Multiplexer JSON](../examples/logic-reports/multiplexer.json) · [Four-corners JSON](../examples/logic-reports/four-corners.json)

## Report and verification

- Stage 1 report version 1 gains an optional `minimization` section. Its original rows and exact canonical forms retain their evaluated values. The `outputs` list identifies each selected function by terminal and display label.
- With two to four variables, the leading variables index the rows and the others index the columns. The first selected variable remains the most significant bit. The map stores Gray-code axes and each cell's row, column, original truth-table index, binary address, value, and mask. The compact views for zero or one variable have one row. Larger functions can receive symbolic equations within the search budget.
- Each selected group carries its cube pattern, stable ID, size, included rows, required rows, don't-cares used, fixed and eliminated variable indices, and resulting term. With a map, it also carries cell coordinates and the axis indices that wrap. Four corners can be one group with wrapping on both axes. The selected group data supports overlapping highlights in a future renderer.
- Each output form includes prime implicants, essential-prime flags, the selected cover, bounded alternatives by group ID, and plain text and LaTeX equations. Quine–McCluskey generates the primes. The completed cover search minimizes the number of terms, then the total number of literals. The sorted cube patterns determine tie order. This objective describes two-level expressions. Gate count depends on the target hardware and possible factoring.
- The independent check decodes Gray addresses, expands cube patterns into original rows, checks maximality, geometry, essential flags, and required coverage, and evaluates the emitted literals on every required row. The report records equivalence separately from the completed exact-cover search's minimality result.
- Only fully binary functions are eligible for minimization. A don't-care is a user mask, and a masked binary row can participate in a group. An evaluated `X` or `Z` keeps its original value and makes that output's minimization unavailable. With all rows explicitly masked, the empty SOP evaluates to 0 and the empty POS to 1. Both satisfy the empty required domain.

The reusable core exports `minimizeLogicReport(report, options)` and `minimizeBoolean(problem, options)`. A standalone problem has ordered `variables` (labels or `{id,label}`), `values` in index order, optional `minterms` and `maxterms` for the full unmasked function, and optional `dontCares` indices. Pass `minimize: true`, a form name, or a settings object to `analyzeLogic` to run the stages together. Without this option the CLI, core and worker use the Stage 1 format.

## Budgets

The following are Stage 2 limits in `minimize.limits`. All work, candidate counts, search nodes, and serialized output bytes share the request budget across selected outputs and forms. The intermediate limit applies to the live Quine–McCluskey rounds.

| Limit | Default | Hard ceiling |
| --- | ---: | ---: |
| `maxPrimeImplicants` | 4,096 | 12,000 |
| `maxIntermediate` | 12,000 | 40,000 |
| `maxCoverNodes` | 20,000 | 150,000 |
| `maxAlternatives` | 2 per form | 12 per form |
| `maxWork` | 4,000,000 | 12,000,000 |
| `maxTimeMs` | 1,800 | 10,000 |
| `maxReportBytes` | 4,000,000 | 16,000,000 |

The work metric counts search and verification units. The report cap applies to the compact UTF-8 Stage 2 JSON. When a limit or cancellation interrupts minimization, the analyzer returns the Stage 1 report and a Stage 2 diagnostic without publishing unfinished covers. Use `signal` or `shouldCancel` in the core, or terminate a pending worker to cancel a browser request. The worker closes after its one response.

## Correctness and performance

All **235** automated tests passed. The existing V4.3 label-masked-open regression received more test-only search time so it can exercise the same logical validation assertions under parallel load. The independent offline reference enumerated every legal ternary cube and computed the minimum term and literal counts by dynamic programming on required rows. Both SOP and POS matched for all **256** three-variable functions and all **65,536** four-variable functions. The exhaustive replay completed in 13.9 seconds in symbolic mode. The automated suite additionally exercises both map axes, masks, four-corner and overlapping groups, alternative covers, tampered results, subsystem selection, and resource limits. [Offline verification data](../benchmarks/logic-analyzer/evidence/stage2-exhaustive.json)

Chromium 158 verified a worker-generated multiplexer map and both exact equations, a limited run that retained the original rows, and the absence of late replies after the worker closed or was terminated. The Windows desktop staging command copied the new modules, and the staged CLI verified all seven decoder outputs. Installed WebView2 runtime verification remains open.

The benchmark ran on Windows x64, Node 24.22.3, and an AMD Ryzen 5 7535HS. It used five warmups and 24 measured calls per phase. Stage 2 alone reused one Stage 1 result. All six fixtures produced independently verified exact forms and returned the expected limited and cancelled statuses under forced controls. The larger parity cases cross-check minimality against the fact that every required row is isolated from every other required row by a Hamming distance of at least two.

| Circuit | Rows / outputs | Stage 1 median | Stage 2 median | Combined median / P95 / max | Prime implicants / cover nodes | Compact combined bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Full adder | 8 / 2 | 0.43 ms | 0.83 ms | 1.53 / 3.13 / 6.08 ms | 14 / 4 | 17,367 |
| Complex four-input | 16 / 2 | 0.63 ms | 0.86 ms | 1.37 / 2.56 / 2.62 ms | 19 / 35 | 23,691 |
| Dense four-input | 16 / 2 | 0.28 ms | 0.56 ms | 0.94 / 1.55 / 1.71 ms | 11 / 4 | 18,863 |
| 7448 seven-segment | 16 / 7 | 0.41 ms | 2.28 ms | 2.80 / 3.45 / 3.48 ms | 56 / 32 | 67,396 |
| Eight-input parity | 256 / 1 | 2.01 ms | 11.36 ms | 11.84 / 15.15 / 22.99 ms | 256 / 2 | 414,077 |
| Ten-input parity | 1,024 / 1 | 7.69 ms | 86.41 ms | 88.55 / 105.66 / 110.34 ms | 1,024 / 2 | 1,967,821 |

Whole-process RSS sampled between calls peaked at 56.29 MiB across the four smaller combined workloads, 85.78 MiB for combined eight-input parity, and 192.58 MiB for combined ten-input parity. The largest Stage 2-only measurement was 198.70 MiB RSS and 71.99 MiB sampled heap growth for ten-input parity. Its post-GC heap was 0.05 MiB below the initial sample. Measurements include Node and the fixtures. All phases use the same sampling and GC methodology. [Benchmark runner](../benchmarks/logic-analyzer/run-stage2.mjs) · [Full timings and memory samples](../benchmarks/logic-analyzer/evidence/stage2-benchmark.json)

## Stage 3 starting point

Start with D or JK devices sharing one clock net and one active edge. The classifier already exposes the state outputs and control terminals, and the simulator defines their clock edges and the physical packages' asynchronous clear and preset behavior. Reuse those transitions under explicit stable-input and control conditions. Compare each enumerated transition with the simulation model before deriving excitation functions or diagram edges. Compute reachability only from a documented initial or reset state, while retaining the distinct set of encodable states. Feed resulting fully binary functions into the Stage 2 minimizer with explicit masks where appropriate. [Clock and state classification](../core/logic-models.mjs) · [Physical transitions](../core/digital.mjs) · [Ideal transitions](../core/simulate.mjs)
