# Testing and reproduction

## Setup on a new computer

Install Git, a modern browser with Web Workers, and Node.js 24.x at 24.22.3 or later or Node.js 26.x at 26.13.1 or later. Use npm bundled with the runtime. `package.json` and the server enforce the supported Node lines. The browser edition and shared tests run directly from the checkout. The Windows build uses the tracked npm and Cargo lockfiles. [Desktop setup](DESKTOP_WINDOWS.md#build-and-test)

```sh
git clone https://github.com/Raditokun/PCBtoto.git
cd PCBtoto
git switch main
node --version
npm test
npm start
```

The server serves the checked-in browser modules directly. Open the localhost address printed by `npm start`. The standard address is `http://127.0.0.1:4173`. For a server-free smoke test, run `node tools/cli.mjs validate examples/led-blink.cdl`. [Editor quick start](../README.md#quick-start)

### Optional environment variables

| Variable | Purpose |
| --- | --- |
| `PORT` | Loopback server port. Defaults to `4173`. |
| `OHMWORK_DATA_DIR` | Directory holding the server's `workspace.json`. Defaults to the ignored `.ohmwork/` directory in the checkout. |
| `OHMWORK_OWNER_TOKEN`, `OHMWORK_AGENT_TOKEN` | Optional distinct server-side tokens for persistent pairing. The server generates both at startup when they are unset. |
| `OHMWORK_TOKEN` | Client bearer token for authenticated workspace commands. Use the locally issued agent token for agent access. |
| `OHMWORK_URL` | MCP server's base URL for the workspace. Defaults to the local editor address. |

Use the process environment or a local secret store for credentials. Ordinary editing and offline CLI validation require no token. The repository reads these variables from the process environment and has no required `.env` file. [Agent setup](../README.md#command-line-and-agent-access)

## Automated checks

The V4.4 checkpoint passed **189 tests**. The TO-220 and preflight increment passed **192 tests** on Node 24.22.3. The localhost interface test requires a supported Node version and permission to connect to loopback.

```sh
npm test
node --test test/auto-clean.test.mjs test/breadboard-auto-clean.test.mjs test/coordinated-auto-clean.test.mjs
node --test test/logical-breadboard.test.mjs test/breadboard-generation.test.mjs test/breadboard-generation-v42.test.mjs test/breadboard-generation-v43.test.mjs
node --test test/breadboard-editor.test.mjs
```

Run the full suite at milestone closeout. When integration changes the editor, also exercise the relevant browser controls and record the result in [Handoff](HANDOFF.md). The V4.3 tests cover preserved identity and power domains, loss and rebuilding of port access, protected junctions, fallback, cancellation, CDL reopening, and driven simulation.

The [7805 supply fixture](../benchmarks/breadboard-generation/fixtures/7805-supply.cdl) exercises three external ports and a protected output junction. TO-220 tests check numbered lead order on all three board sizes, illegal orientation, rejection of a physically open net despite matching labels, and rejection of an access hole on the wrong net.

## V4.5.0 assembly planning

```sh
node --test test/assembly-plan.test.mjs
node --expose-gc benchmarks/assembly/run.mjs
```

Run the benchmark separately from the full suite. The fixture set covers bb170, bb400, and split-rail bb830. It records creation and validation time, process RSS, post-GC retained heap, and the serialized plan size. Tests check operation coverage, exact named leads and jumpers, orientation, dependencies, label-masked opens, copper shorts, unchanged source data, and invalid or unsupported inputs. Browser core verification, measurements, and future editor coverage are recorded in the [V4.5.0 report](build-assistant-v450.md#verification-and-runtime).

## Digital Logic Analyzer Stage 1

```sh
node --test test/logic-analyzer.test.mjs
node --expose-gc benchmarks/logic-analyzer/run.mjs
node tools/cli.mjs logic examples/logic-full-adder.cdl
```

The tests compare tables with arithmetic, parity, decoded combinations, direct DC simulation of a powered NAND, and independent evaluation of emitted SOP and POS. They cover `X` and `Z` with separate don't-care masks, subsystem boundaries, diagnostics, state/clock classification, budget overruns, and cooperative cancellation. The benchmark reports runtime, sampled process and heap memory, and serialized report size. Run it separately from timed regressions. [Analyzer scope and evidence](logic-analyzer-stage1.md)

## Digital Logic Analyzer Stage 2

```sh
node --test test/boolean-minimization.test.mjs
node benchmarks/logic-analyzer/check-covers.mjs --all-four
node --expose-gc benchmarks/logic-analyzer/run-stage2.mjs
```

The default test suite includes exhaustive three-variable functions, seeded four-variable functions, targeted map geometry, masks, and CLI verification. The offline command verifies all 65,536 four-variable functions against an independent cube-enumeration and dynamic-programming reference for SOP and POS. The benchmark times Stage 1 alone, minimization of a prepared report, and both stages together. Run timed measurements separately from the regression suite. [Stage 2 evidence](logic-analyzer-stage2.md#correctness-and-performance)

## Digital Logic Analyzer Stage 3

```sh
node --test test/sequential-analysis.test.mjs
node --expose-gc benchmarks/logic-analyzer/run-stage3.mjs
node tools/cli.mjs logic examples/logic-synchronous-counter.cdl --sequential true --initial-state 00
```

The tests check atomic updates, independent characteristic equations, state graph consistency, initialization, reachability, invalid controls, combinational compatibility, and representative simulator transitions. Stage 3 measures classification, table and graph analysis, minimization of the same derived truth table, and the complete request. Run timed measurements separately from the regressions. [Stage 3 evidence](logic-analyzer-stage3.md#verification-and-performance)

## V4.4 browser regression

Use a dedicated loopback port for the test library. In PowerShell, start the server in one terminal, then run the replay with the installed gstack browse executable in another.

```powershell
$env:PORT = '4198'
$env:OHMWORK_DATA_DIR = Join-Path $env:TEMP 'pcbtoto-v44-browser'
node tools/server.mjs
```

```powershell
node tools/breadboard-editor-replay.mjs 'C:/path/to/browse.exe' http://127.0.0.1:4198 .ohmwork/v44-browser.json .ohmwork/v44-images
```

The replay opens real editor controls, imports and exports through the editor, refreshes the page, records Chromium diagnostics, and can capture three screenshots. The browser fixture set includes a voltage divider, RC filter, transistor switch, tactile switch, NE555, counter with LEDs, interconnected ICs, and the 7805 supply. It also checks the preflight guidance for the bundled RC simulation template. [V4.4 report](breadboard-generation-v44.md#verification) · [V4.4 browser data](breadboard-generation-v44-browser.json)

The TO-220 increment replay on Headless Chrome 158 passed all 17 checks and terminated all 81 generation workers. The regulator preview showed the three ports and the protected output junction. The timer and shift-register project reloaded with six ports and three protected junctions after Project JSON import.

## Beta reproduction

Run the analytical, placement, and access regression tests and the full matrix apart from performance replays.

```sh
node --test test/beta.test.mjs
node benchmarks/beta/run.mjs --out .ohmwork/beta-results.json
```

Start the server on a disposable loopback origin as above. The Beta browser runner restarts its gstack browser to verify transfer into a fresh Chromium context. Use an isolated gstack session for the replay.

```powershell
node tools/beta-browser-replay.mjs 'C:/path/to/browse.exe' http://127.0.0.1:4198 .ohmwork/beta-browser.json
node tools/beta-browser-replay.mjs 'C:/path/to/browse.exe' http://127.0.0.1:4198 .ohmwork/beta-profile.json latched-indicator
```

The browser replay imports every coordinate-free case and its testbench, runs the analysis, exports readings, generates and applies a board, and verifies the saved project after switching. It also exercises repeated cancellation and saves resource samples for both workloads. [Beta report](BETA_TEST_REPORT.md) · [Physical and human testing](BETA_MANUAL_TESTING.md)

The optional case argument profiles one circuit with Full Auto Clean and records long-task phases, synchronous markup assignment, and local storage write times.

## Compatibility baselines

V4.4 reran the generation and mapping suites against the working code and replayed V3.3 and V2.1 in an isolated checkout of their unchanged modules. [Verification summary](breadboard-generation-v44.md#verification)

The TO-220 increment reran V4.0 and V4.3 against the same fixtures. The V4.0 validation decisions, diagnostics, and geometry matched all 32 rows. All 78 V4.3 cases matched the stored search results, diagnostics, and geometry across all five modes. Generate Only also matched the V4.2 baseline.

Run the full test suite separately from performance replays. The label-masked-open regression uses a larger test-only deadline to reach the same logical validation assertions under parallel test load. Product defaults and the pinned performance replay settings keep their recorded budgets.

| Benchmark | Latest recorded reference | Raw data |
| --- | --- | --- |
| V2.1 Auto Clean | 71 scenarios match stored status, geometry, search, and equivalence results. | [V2.1 results](../benchmarks/auto-clean/results-v21.json) |
| V3.3 physical optimization | 148 scenarios per variant across V3.2, Quick, Balanced, and Deep. Poses, routes, and validation match the recorded replay. | [V3.3 results](../benchmarks/physical-placement/results-v33.json) |
| V4.0 logical-to-physical mapping | 32 decisions. All 15 valid references were accepted and all 17 unsuitable inputs were rejected. | [V4.0 results](../benchmarks/breadboard-mapping/results-v40.json) |
| V4.2 generation | All 66 known-feasible cases passed. V4.3 Generate Only reproduced all 78 V4.2 cases, including controls. | [V4.2 results](../benchmarks/breadboard-generation/results-v42.json) |
| V4.3 generation and routing | All 66 feasible layouts passed independent validation after CDL reopening in each of five modes. The remaining inputs retained their negative or cancelled outcomes. | [V4.3 results](../benchmarks/breadboard-generation/results-v43.json) |

```sh
node benchmarks/auto-clean/run.mjs --out .ohmwork/benchmarks/v21.json
node benchmarks/breadboard-mapping/run.mjs --out .ohmwork/benchmarks/v40.json
node benchmarks/breadboard-generation/run-v42.mjs --out .ohmwork/benchmarks/v42.json
node benchmarks/breadboard-generation/run-v43.mjs --out .ohmwork/benchmarks/v43.json
node benchmarks/breadboard-generation/run-v43.mjs --profile --out .ohmwork/benchmarks/profiles-v43.json
node benchmarks/breadboard-generation/run-v43.mjs --case timer-shift-split/bb830 --out .ohmwork/benchmarks/v43-smoke.json
```

Use `--case` on the V4.3 runner to reproduce a named input. The `--out` paths above keep new measurements separate from tracked references. Use `--examples` only when intentionally regenerating the tracked editable CDL and SVG comparisons.

The V3.3 runner writes its tracked output and loads V3.2 from Git history. Use a separate clean checkout or an isolated worktree with a fresh directory name.

```sh
git worktree add --detach ../PCBtoto-v33-replay HEAD
cd ../PCBtoto-v33-replay
node benchmarks/physical-placement/run-v33.mjs --verify-v21
```

The V3.3 flag checks the stored V2.1 replay artifact. Run the V2.1 command above to produce a fresh replay. Compare status, geometry, search outcomes, and electrical validation. Timing and process memory vary by machine.

## Measured V4.3 performance

The recorded run used Windows x64, Node 24.22.3, and an AMD Ryzen 5 5600G. Each mode and case ran in a fresh Node process. Two calls ran per input, with five for six representative complex cases. Timing includes the generator and its own validation. Reopening and benchmark-only validation run outside the timed call. RSS is the process high-water mark, while V8 profiles report sampled allocation traffic separately.

| Mode | Median | 95th percentile | Worst observed | Peak process RSS |
| --- | ---: | ---: | ---: | ---: |
| Generate Only | 18.47 ms | 45.43 ms | 60.06 ms | 107.58 MiB |
| Optimize Wires | 26.06 ms | 80.67 ms | 145.73 ms | 140.48 MiB |
| Full Balanced | 84.99 ms | 256.66 ms | 416.43 ms | 289.60 MiB |

The figures are historical observations. For other efforts, geometry trade-offs, rejected proposals, and profile data see the [V4.3 report](breadboard-generation-v43.md) and [raw profiles](../benchmarks/breadboard-generation/profiles-v43.json).
