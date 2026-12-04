# Digital Logic Analyzer · Stage 3

Stage 3 derives synchronous state tables, geometry-independent state diagrams, reachability, and flip-flop excitation equations from the existing circuit and simulator models. It is an opt-in extension of the version 1 analyzer report. The existing CLI and one-shot worker run it on request.

## Try the state tables

```sh
node tools/cli.mjs logic examples/logic-d-flip-flop.cdl --sequential true --initial-state 0 --out dff.json
node tools/cli.mjs logic examples/logic-synchronous-counter.cdl --sequential true --initial-state 00 --out counter.json
node tools/cli.mjs logic examples/logic-sequential-clear-preset.cdl --options examples/logic-sequential-controls.json --out physical-dff.json
```

Declare an input port on each independent data or control net. An independent clock can be a declared input or a direct clock/pulse source. The analyzer separates clock and fixed controls from the inputs that it enumerates. Declare output ports for the channels you want to observe, especially when a physical IC has unused channels. The existing Stage 1 `inputs`, `outputs`, and `parts` options also apply.

The saved reports show a two-bit state graph and the physical channel's asynchronous clear, preset, and simultaneous assertion results. [Counter JSON](../examples/logic-reports/synchronous-counter-state.json) · [Physical D flip-flop JSON](../examples/logic-reports/physical-dff-state.json)

## Supported sequential models

| Model or circuit | Stage 3 coverage |
| --- | --- |
| Ideal `dff` and `jk` | Rising-edge D and falling-edge JK, using the simulator's stored bit. Each complementary pin is derived from the same bit. |
| Physical D and JK families | The modeled 7474/74HC74/74HCT74 and 7476/74LS76/74HC112 channels with checked DC supplies. A channel exposes its actual Q pin and internal `ff1` or `ff2` state key. Active-low clear and preset can be checked separately from the normal clocked table. |
| Counters, registers, and state machines built from supported flip-flops | Analyze when all participating bits share a directly driven clock and active edge, and the data settles independently of that edge. Includes synchronous feedback through a flip-flop, shift chains, enable logic, ring and Johnson counters, and explicit unused-state recovery. |
| T and active-high SR | Conventional excitation and characteristic rules are available for mathematical checks. The supported circuit models are the D and JK devices above. |
| Abstract counter/register and dedicated counter, shift-register or latch ICs | Classified with existing model metadata. These models need their own internal state and control verification before sequential enumeration. The CD4511 latch, ripple stages and multi-clock shift/latch registers are outside the initial enumerator. |

The analyzer diagnoses floating controls and data, conflicting drivers, combinational feedback, gated or derived clocks, multiple clock domains, mixed active edges, and clocks in the data cone. It checks explicit clock source levels. Physical supply and loading assumptions follow Stage 1. The synchronous table assumes stable data around the edge, without predicting setup/hold violations or analog timing.

## Configuration

Pass `sequential: true` or a settings object to `analyzeLogic(projectOrCDL, options)`. The settings object can also appear in a CLI `--options` JSON file.

| Key | Behavior |
| --- | --- |
| `state` | Reorder or relabel all participating Q pins using endpoint strings or objects such as `{"pin":"Hi.q","label":"High bit"}`. The first bit is the most significant bit. Incomplete state selections are rejected. |
| `clock`, `edge` | Validate a named clock port, net or endpoint and its modeled `rising` or `falling` edge. |
| `controls` | Bind external clear and preset ports to their inactive binary levels for normal clocked rows. Controls wired to an inactive rail need no override. |
| `initialState` | Use an explicit bit string, or request `reset` or `preset` through external direct controls that establish every selected state bit. Without initialization, reachability is undetermined. |
| `asyncControls` | Include separate storage events for directly driven clear/preset signals. Simultaneous assertion is reported as invalid, with modeled Q and complementary Q levels preserved. The event report stops before release and excludes propagation timing. |
| `allowedInputs` | Restrict reachability and permitted graph edges using binary strings in the reported external input order. The normal table and equations still cover every input combination. |
| `stateLabels` | Attach labels to encoding strings such as `{"00":"Idle"}`. |
| `reachability`, `excitation` | Both default to true and can be disabled independently. |
| `minimize` | Defaults to both Stage 2 forms. Use `false` for canonical equations alone, a form name, or Stage 2 options for maps, output selection, and search limits. |

The CLI flags `--initial-state` and `--minimize` apply these settings for a sequential request. Browser callers can terminate the pending worker. The core accepts a cancellation callback or abort signal. A bounded or cancelled table returns a diagnostic and no graph.

## Reading the report

Each row fixes present-state bits and independent inputs, samples all excitation signals from a single settled snapshot, updates all storage bits together, and settles again for the post-edge outputs. The row records separate before/after samples and any invalid state. Clock edge, supply and control assumptions are shared in the report. If a modeled input is `X` or `Z`, its actual value is retained in the excitation data and a resulting unknown next bit remains `X`.

Graph edges reference verified table rows and keep multiple input patterns and self-loops. Missing edges for invalid rows are listed explicitly. The node and edge data have no screen coordinates. A terminal state can remain in place under every permitted valid transition. Cyclic groups use the permitted graph. Moore or Mealy classification uses the pre-edge outputs. Reachability follows verified permitted clock edges. A reachable invalid transition blocks claims that the remaining states are unreachable. Unreachable encodings remain in the exhaustive table and its functions.

The excitation table distinguishes what each actual pin receives from what the transition requires. A dash denotes a theoretical choice of either binary value. The canonical equations for a theoretical requirement use a representative zero on masked rows. The masks stay explicit and exact minimization may use either value on those rows. Stage 2 provides the covers, maps, and explanations. Stage 3 evaluates minimized excitation functions together using the independent characteristic equation before claiming that they reproduce the required next state.

## Resource limits

The following options apply to `sequential.limits`. Stage 1 topology discovery and the shared Stage 2 minimizer also retain their own budgets. Stage 2 can return a limit diagnostic alongside the completed state table when it exhausts its search cap.

| Limit | Default | Hard ceiling |
| --- | ---: | ---: |
| `maxStateBits` | 4 | 6 |
| `maxInputs` | 8 | 10 |
| `maxVariables` | 8 | 10 |
| `maxRows` | 256 | 1,024 |
| `maxNodes` | 16 | 64 |
| `maxEdges` | 256 | 1,024 |
| `maxAsyncRows` | 256 | 2,048 |
| `maxWork` | 500,000 | 4,000,000 |
| `maxTimeMs` | 2,500 | 10,000 |
| `maxReportBytes` | 4,000,000 | 16,000,000 |

The row bound applies to all state and input combinations. The edge bound reserves one edge per potentially valid table row. The byte cap applies to compact Stage 3 JSON. The worker releases its resources after one reply.

## Verification and performance

All **247** automated tests passed. Independent tables verified the integer counter, shift, ring, Johnson, register-enable, modulo-3, and Moore/Mealy cases. Transient simulation matched the ideal synchronous counter and the physical D and JK cases, including inactive clock edges and asynchronous controls. The excitation reference also checked the four transitions for each conventional flip-flop type and jointly minimized S/R inputs for all 16 one-bit transition functions with one external input. The preserved Stage 2 comparison matched all 256 three-variable and 65,536 four-variable functions again.

Chromium 158 verified the worker's counter transitions and reachability, the absence of a graph in a limited run, and the absence of late replies after closure or cancellation. Windows desktop staging included the shared modules, and the staged CLI reproduced the physical clear and preset report. Installed WebView2 runtime verification remains open.

The benchmark used Node 24.22.3 on Windows x64 with an AMD Ryzen 5 7535HS, five warmups, and 30 samples per phase. Stage 1 classification alone took 0.09–0.28 ms at the median on these same circuits. The analysis column includes classification, the table and graph, and canonical functions. The minimization column runs Stage 2 on those same derived functions. Combined calls also check the minimized inputs together.

| Circuit | States / reachable | Verified transitions | Analysis median | Minimization median | Combined median / P95 / worst | Compact report bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| D flip-flop | 2 / 2 | 4 | 0.26 ms | 0.28 ms | 0.68 / 1.77 / 2.19 ms | 9,675 |
| Two-bit counter | 4 / 4 | 4 | 0.31 ms | 0.57 ms | 1.14 / 1.71 / 1.84 ms | 19,392 |
| Three-bit up/down counter | 8 / 8 | 16 | 0.92 ms | 2.23 ms | 4.12 / 5.02 / 5.33 ms | 76,827 |
| Four-bit up/down counter | 16 / 16 | 32 | 1.24 ms | 3.64 ms | 5.62 / 9.08 / 9.18 ms | 115,973 |

Whole-process RSS sampled between benchmark calls peaked at 67.38 MiB. The largest sampled heap increase was 8.32 MiB for the four-bit combined request. Its post-GC heap increase was 0.03 MiB. Each case confirmed verified, limited, and cancelled outcomes. [Benchmark runner](../benchmarks/logic-analyzer/run-stage3.mjs) · [Raw measurements](../benchmarks/logic-analyzer/evidence/stage3-benchmark.json)
