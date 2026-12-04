# Digital Logic Analyzer · Stage 1

Stage 1 analyzes a CDL circuit or a version 1 project. It classifies the requested outputs from their driving nets and enumerates the independent inputs of supported combinational logic. Use the core API or the `logic` CLI command. The editor interface arrives in Stage 4.

## Try the full adder

```sh
node tools/cli.mjs logic examples/logic-full-adder.cdl --out full-adder-report.json
```

The report contains eight rows and two functions, Sum and Carry. The first selected input is the most significant bit of the binary row index. Ports supply default display labels and input/output ordering. If the circuit has no output ports, the analyzer uses unconsumed logic outputs, or modeled outputs if every one is consumed. Select outputs explicitly for unused channels on a physical chip. An undriven pin needs an explicit input declaration or selection.

Save options as JSON and pass them with `--options analysis-options.json`. For example, this report selects only Carry, renames two signals, and records that row 0 is intentionally a don't-care for later minimization. The report still retains the modeled value in row 0 and includes it in the exact canonical equations.

```json
{
  "inputs": ["A", "B", {"pin": "Cin", "label": "Carry in"}],
  "outputs": [{"pin": "Carry", "label": "Carry out"}],
  "dontCares": [{"output": "Carry out", "rows": [0]}]
}
```

Select signals by port name or project endpoint, such as `P.a`. Use `parts` with a list of component IDs to establish a virtual subsystem boundary. Declare independent inputs at that boundary. The selected parts then define the equations and the report lists which parts it reached. In a full project, the analyzer follows each output's fan-in through the actual connectivity, including explicit wires, named nets, and implicit board contacts.

## Model coverage

| Model | Analysis available |
| --- | --- |
| Ideal NOT, AND, NAND, OR, NOR, XOR and XNOR, ideal 2:1 mux and 2-to-4 decoder | Exhaustive truth tables and structural and canonical Boolean equations. |
| Modeled TTL, LS, HC and HCT gate families, plus 74151, 74153 and 74157 muxes | The same analysis after verifying a fixed DC supply in the catalog's range on the common circuit reference. Outputs on multi-channel parts follow the selected channel's dependencies. |
| 7447 and 7448 segment decoders | Evaluates the modeled segment outputs with RBI tied to the chip's high rail. The 7447 can return `Z`. An output that is binary for all rows gets canonical equations. These decoder internals are treated as catalog black boxes. BCD codes 10–15 retain the simulator's documented approximations. |
| Ideal D and JK flip-flops, counters and registers, modeled D/JK packages, counters, shift registers, CD4511 | Sequential or mixed classification, participating components in the selected cone, clock nets, modeled edge/control metadata, and observable state outputs where identifiable. State enumeration, reachability, initialization and excitation analysis are reserved for Stage 3. |
| Analog, layout-only, custom table-defined and ambiguous circuitry | The report identifies unsupported circuitry in the selected cone. Floating inputs, electrical contention, out-of-range supplies, and combinational cycles produce diagnostics. |

Boolean verification assumes compatible digital drive levels and settled values. It checks the selected logical behavior under those assumptions. Use the existing simulator for thresholds, voltage and current loading, propagation, and setup/hold behavior. The analyzer preserves high-impedance outputs as `Z` and propagates an unknown logic input as `X` where relevant. Explicit don't-care masks are recorded separately. A function with any nonbinary result gets a partial status and retains the original values for inspection.

## API and verification

`analyzeLogic(projectOrCDL, options)` returns a versioned, JSON-compatible report. Use the same source and options to reproduce rows, diagnostics, and equation ordering. Main statuses are `verified`, `partial`, `classified`, `blocked`, `invalid`, `limited`, and `cancelled`. The CLI writes the report and uses a nonzero exit code for blocked, invalid, limited, or cancelled analysis.

The truth table uses the simulator's digital evaluators. Structural definitions record a directed graph of simple Boolean expressions keyed by actual terminals, which avoids expanding shared subexpressions into duplicate text. The analyzer evaluates that structure independently on the same input combinations before showing it. Canonical SOP and POS are reconstructed from evaluated Boolean rows, with inverse index checks on every row. The `notation` minterm and maxterm lists exclude user-declared don't-cares. The `canonical` minterm and maxterm lists describe the complete evaluated function.

Limits are configurable in `options.limits`.

| Limit | Default | Hard ceiling |
| --- | ---: | ---: |
| `maxInputs` | 8 | 10 |
| `maxOutputs` | 16 | 32 |
| `maxRows` | 256 | 1,024 |
| `maxDepth` | 128 | 512 |
| `maxWork` | 100,000 | 500,000 |
| `maxReportBytes` | 4,000,000 | 16,000,000 |
| `maxTimeMs` | 1,500 | 10,000 |

The work and output-size limits use estimates before enumeration. The core checks deadlines and `signal` or `shouldCancel` cooperatively. The one-shot [browser module worker](../web/logic-analyzer-worker.mjs) loads on demand, accepts `{ source, options }`, responds with `{ result }` or `{ error }`, then closes. A browser client can terminate a pending worker as soon as an analysis is superseded.

## Verification and performance

All 223 tests passed with standard and serial test scheduling. The analyzer regressions check individual gates, adders and subtractors, mux and demux, encoder and decoder, parity generation and checking, segment outputs, and sequential classification. The powered NAND table was compared with DC simulation. An earlier parallel run hit the existing V4.3 breadboard search time limit before it reached the expected validation rejection.

Chromium 158 launched the worker from the served editor, verified the four half-adder rows, and observed no replies from a closed or terminated worker. The Windows desktop staging command copied both core modules, the editor worker, and the CLI. The staged service CLI evaluated the eight full-adder rows. A new Windows installer and installed WebView2 runtime check are outside this Stage 1 verification.

The [benchmark](../benchmarks/logic-analyzer/run.mjs) used Node 24.22.3 on Windows x64 with an AMD Ryzen 5 7535HS. Each fixture had 10 warm-up calls and 80 timed calls.

| Fixture | Rows | Report bytes | Median | 95th percentile | Sampled process RSS |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full adder | 8 | 2,456 | 0.35 ms | 0.83 ms | 47.20 MiB |
| 8-input parity | 256 | 40,533 | 2.07 ms | 3.81 ms | 56.29 MiB |
| 10-input parity with opt-in bounds | 1,024 | 182,923 | 8.37 ms | 11.78 ms | 79.96 MiB |

The slowest measured call was 15.52 ms. The largest sampled heap increase was 16.37 MiB during the continuous 1,024-row run. Post-GC retained heap ended below the starting heap in all three runs. The RSS includes the entire Node process.
