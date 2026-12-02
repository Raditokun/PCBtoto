# Generate Breadboard in the editor

Open a supported logical schematic and choose **Generate Breadboard** from the project menu. You can also paste coordinate-free CDL into **Circuit code** and use the button next to the draft. For example:

```cdl
circuit "Divider with test point"
board off
part R1 resistor resistance=10k
part R2 resistor resistance=10k
junction Tap
wire R1.p2 &Tap
wire R2.p1 &Tap
net VCC R1.p1
net GND R2.p2
port input "Supply" R1.p1
port input "Return" R2.p2
port output "Tap" &Tap
probe "Divider output" &Tap R2.p2
```

Choose a board explicitly. The 170-tie-point board has no rail setting. The 400-point board defaults to continuous rails, and the 830-point board defaults to split rails. Either rail configuration is available on those two boards. The editor defaults to **Optimize Wires** with **Readable**. **Full Auto Clean** defaults to **Balanced** effort and also offers Quick and Deep. **Generate Only** shows the verified generated baseline. [Core API and supported packages](breadboard-generation-v43.md)

![Generate Breadboard settings in Ohmwork Circuit Studio](images/breadboard-v44-settings.png)

Eligible sources still need bounded placement and routing. The preview shows physical and electrical verification, the actual layout, generated versus final metrics when available, mapped ports and junctions, and existing electrical rule check messages. If cleanup has no acceptable improvement, the independently verified baseline is available to apply.

![Verified preview with routing metrics and port and junction access](images/breadboard-v44-preview.png)

Apply opens a separate editable breadboard in the local library. The original remains available from **Open saved project**. The verification badge rechecks the current physical layout against the saved logical snapshot. A manual edit clears the current verification. **Source changed** indicates a change to the original linked record, which is tracked independently of verification against the snapshot.

Use **Project JSON** to take the source snapshot, generation settings, junctions, and port holes to another browser or computer. CDL exports represent the physical circuit. In a browser with no original source record, the generated project can still be verified against the snapshot carried in its JSON.

![Applied project in the normal breadboard editor](images/breadboard-v44-applied.png)

## Adapting simulation schematics

The bundled RC filter has an ideal AC source and a ground symbol. In a copy of the schematic, connect the return nodes using a `GND` net and expose the signal input and return as ports for external wiring. Probes can stay in the circuit, and you can expose their signals as output ports. Abstract logic blocks need a physical IC with its corresponding signal and power pins wired.

This version of the RC filter is ready to paste into **Circuit code** and generate on a 170-tie-point board.

```cdl
circuit "RC low-pass filter with external input"
board off
part R1 resistor resistance=1k
part C1 capacitor capacitance=10uF
wire R1.p2 C1.p1
net GND C1.p2
port input "Signal input" R1.p1
port input "Return" C1.p2
port output "Filtered output" C1.p1
probe "Filter output" C1.p1 C1.p2
```

The [7805 supply fixture](../benchmarks/breadboard-generation/fixtures/7805-supply.cdl) demonstrates numbered TO-220 pins, input and return ports, and a protected output test point. The physical catalog entries `7805`, `7812`, and `lm317` can be generated on all three board sizes.

## Implementation

| Responsibility | Files |
| --- | --- |
| Editor actions, settings, progress, exact SVG preview, library and exports | `web/app.mjs`, `web/index.html`, `web/styles.css` |
| Worker lifecycle, option and derivation validation, phase and diagnostic labels | `web/breadboard-generation.mjs` |
| Off-thread preflight, generation, metrics, and independent verification | `web/breadboard-generation-worker.mjs` |
| Shared terminal-strip lower bound and opt-in PCB source guard | `core/breadboard-generation.mjs`, `core/logical-breadboard.mjs` |
| Regression tests and browser measurement harness | `test/breadboard-editor.test.mjs`, `tools/breadboard-editor-replay.mjs`, `tools/breadboard-editor-browser.mjs` |
| Editor guide, design, and browser evidence | `docs/breadboard-generation-v44.md`, `docs/breadboard-generation-v44-design.md`, `docs/breadboard-generation-v44-browser.json`, `docs/images/breadboard-v44-settings.png`, `docs/images/breadboard-v44-preview.png`, `docs/images/breadboard-v44-applied.png` |
| Usage and project continuity | `README.md`, `docs/ARCHITECTURE.md`, `docs/CHANGELOG.md`, `docs/CURRENT_STATE.md`, `docs/DECISIONS.md`, `docs/HANDOFF.md`, `docs/KNOWN_ISSUES.md`, `docs/PROJECT_CONTEXT.md`, `docs/ROADMAP.md`, `docs/TESTING.md` |

V4.4 retains the V4.3 placement, routing, and cleanup engine. Generate Only receives the same strict port and junction validation at the editor boundary. Worker messages report actual phases, and the editor terminates each temporary worker on completion, error, cancellation, or teardown. The prototype and its derivation are stored together in the browser library. [Integration design](breadboard-generation-v44-design.md) · [Storage decision](DECISIONS.md#adr-007--2026-12-02--store-breadboard-derivation-alongside-the-editable-project)

## Verification

- `npm test` passed **189/189**, including all 182 existing tests.
- V4.3 fresh replay passed **66/66 feasible circuits in each of five modes** with identical geometry metrics to the tracked baseline. Generate Only matched **78/78** V4.2 outcomes. A fresh V4.0 run matched all **32** validation cases, including geometry and diagnostics.
- An isolated replay of the unchanged V3.3 and V2.1 sources returned independently equivalent layouts across **148 V3.3 scenarios × four variants** and matched the recorded status, movement, poses, and routes. All **71 V2.1** scenarios matched.
- Chromium exercised all board sizes, rail arrangements, generation modes, and Full effort choices. It also covered malformed CDL, unsupported packages, proven capacity failure, actual search exhaustion with a reduced test budget, fallback, cancellation during generation and optimization, late delivery, separate Apply, simulation, existing Auto Clean, editing and undo/redo, stale source detection, Project JSON round-trip, and reload verification of six ports and three junctions. [Raw browser results](breadboard-generation-v44-browser.json) · [Replay commands](TESTING.md#v44-browser-regression)

## Browser timing and memory

Headless Chromium on Windows measured four Optimize Wires runs and four Full Balanced runs on `seeded-blocks/bb830/20261128`, a 40-component case. The recorded phases provide worker startup, result latency, and preview insertion and rendering intervals. Chromium DevTools Renderer metrics sample a separate Full Deep run before, during, and after the preview. [Raw samples](breadboard-generation-v44-browser.json)

| Measurement in milliseconds | Optimize Wires median / maximum | Full Balanced median / maximum |
| --- | ---: | ---: |
| Worker creation to first phase | 38.65 / 44.80 | 37.10 / 41.30 |
| Worker creation to result delivery | 152.60 / 166.30 | 279.45 / 282.00 |
| Result delivery to preview DOM insertion | 9.25 / 10.20 | 7.05 / 7.70 |
| Result delivery to the second animation-frame callback | 28.70 / 30.40 | 30.65 / 31.10 |

All **76/76** tracked generation, preflight, and recheck workers terminated. The editor issued termination within **0.1 ms** of result delivery in the eight measured runs. The two cancellation cases terminated at the requested phase and left the saved source intact. Closing each repeated preview removed its dialog content and left zero generation workers. No main-thread tasks of 50 ms or more were recorded in the eight timed windows.

| Full Deep DevTools sample | Renderer JS heap used | Worker global scopes |
| --- | ---: | ---: |
| Idle before opening generation | 4.70 MiB | 1 |
| Highest of two active generation samples | 4.75 MiB | 2 |
| Verified preview, after worker termination | 9.01 MiB | 1 |
| 250 ms after closing preview | 9.26 MiB | 1 |

DevTools reports the renderer heap and the simulation worker accounts for the baseline scope. The generation isolate’s heap peak was unavailable. Reported heap and listener counts stayed elevated shortly after close. These samples used ordinary garbage collection and cannot establish how much memory is retained. The eight repeated cycles checked connected DOM and worker teardown. The frame callback is a preview-rendering proxy, and longer runs on other devices and browsers remain unmeasured.

## Remaining limitations

Preflight proves only necessary footprint and capacity conditions. A feasible circuit can still reach a search limit. Manual board edits can invalidate a port-hole mapping, and recheck will report the mismatch while preserving the edited board. The independent validator remains responsible for rejecting candidates such as the V4.3 voltage-divider physical opens that matching labels concealed. [Known issues](KNOWN_ISSUES.md)
