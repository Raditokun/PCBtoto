# Ohmwork Circuit Studio

Ohmwork is a browser-based electronics workbench for building circuits, editing their source, and seeing how they behave. Build on a virtual breadboard or in a schematic, run a simulation, and carry the same circuit into a two-layer PCB layout. The visual editor, command-line tools, and agent integrations all work with the same circuit model.

![Ohmwork showing the LED blink breadboard, the resistor inspector, the editable circuit source, and a waveform preview](docs/images/studio.png)

[Quick start](#quick-start) · [First circuit](#blink-your-first-led) · [Simulation](#simulation-and-measurements) · [PCB workflow](#pcb-workflow) · [CLI and agents](#command-line-and-agent-access) · [Current limits](#model-fidelity-and-current-limits)

## Quick start

Install **Node.js 20 or newer** and use a modern browser. Ohmwork has no package dependencies and needs no account or API key for local use.

```sh
git clone https://github.com/Raditokun/PCBtoto.git
cd PCBtoto
npm start
```

Keep the terminal running and open [Ohmwork at 127.0.0.1:4173](http://127.0.0.1:4173).

A fresh workspace opens with **LED Blink Circuit**. If you already have a saved project, open the project-name menu in the top bar, choose **Start from template**, then select **LED Blink Circuit**.

## Blink your first LED

The starter circuit has a pulsed 5 V source (**P1**), a 220 Ω current-limiting resistor (**R1**), a red LED (**D1**), and a closed slide switch (**S1**). Current flows through them in series when the pulse is high.

1. Click **Run simulation**. The LED lights during the high portion of the pulse. The default simulation covers 2 seconds, with one sample every 10 ms.
2. Open **Oscilloscope** in the bottom panel and choose **LED forward voltage**. Scrub the slider to inspect a sample, or use **Step** to move one sample at a time. At time zero, the LED is on and the preview shows about **1.97 V** across it.
3. Select **R1** on the breadboard. At the first sample, the inspector shows about **13.75 mA** through the 220 Ω resistor. Change **Resistance** to **330 Ω**. The preview recalculates to about **9.29 mA**, and **Circuit code** updates to show `resistance=330`.
4. In **Circuit code**, change the value back to `resistance=220`. A valid edit applies after a short delay and updates the inspector. Use **Apply code** or press <kbd>Ctrl</kbd>+<kbd>Enter</kbd> to apply immediately. The top-bar **Undo** button reverses the last committed change.
5. Double-click **S1** to open the switch. The recalculated waveform drops and the LED current falls to approximately zero. Double-click it again to close the circuit.

### Build and wire a circuit visually

- Open the project-name menu and choose **New project**. Search **Components** and click an item to place it, or drag it onto the canvas.
- Click a pin, then another pin, to create a wire. In **Wire** mode you can also connect to breadboard holes. Click empty canvas between the two endpoints to add bends. Use the color swatch in the canvas toolbar to change the color for new wires.
- Select a part to move it, rotate it, or edit its values in the inspector. Select an existing wire to change its color or straighten it. The **Grid** and **Snap** controls manage placement, and the lower-right controls zoom or fit the circuit.
- Open **Schematic** for a symbol view of the same electrical connections. You can move schematic symbols independently of their physical breadboard positions.
- Breadboard contact matters. At each numbered column, holes A–E share one strip and F–J share a second strip. The center gap separates them. The power rails act as horizontal strips. Moving a part into or out of a hole can change the circuit even if the wires stay in place.

### Open a worked example

Choose **Start from template** in the project-name menu, or choose **Import JSON or CDL** and select the corresponding file from the checkout.

| Example | What to look for |
| --- | --- |
| [LED Blink Circuit](examples/led-blink.cdl) | Trace current through the resistor and LED as the pulse cycles. Open the switch or change the resistance and compare the result. |
| [RC Low-Pass Filter](examples/rc-low-pass.cdl) | Sweep frequency and compare magnitude and phase. The 1 kΩ resistor and 10 µF capacitor give a cutoff near 15.9 Hz. |
| [4-Bit Ripple Counter](examples/jk-ripple-counter.cdl) | Inspect the clock and four JK stages in the **Digital timing diagram**. The outputs count from 0 to 15 and roll over. |

## Simulation and measurements

Open the project-name menu and choose **Analysis settings**, or use the settings button in the **Oscilloscope** controls.

| Analysis | Use it to | Setup |
| --- | --- | --- |
| Transient | See an LED blink, a capacitor charge, or a digital circuit count | Set the duration and sample interval. Use a short enough interval to capture the fastest signal. |
| DC operating point | Check steady voltages and currents in a DC circuit | Select **DC operating point**, then click **Apply settings**. |
| AC sweep | Measure how magnitude and phase change with frequency | Add an **AC voltage source** and set the start, end, and number of logarithmic points. Choose a signal or its **Phase** trace. |

For the RC example, select **AC sweep** with a start of **1 Hz**, an end of **1000 Hz**, and **101** points. Choose **Filter output** to see the magnitude roll off. Choose **Filter output · Phase** to see it pass near **−45°** at the cutoff.

For the counter, open **Schematic**, select **Oscilloscope**, and choose **Digital timing diagram**. The grouped traces show the clock and the outputs. **Expand panel** gives the timing chart more room.

![Schematic of the four-bit JK counter above the expanded oscilloscope, showing the clock and logic traces](docs/images/logic-timing.png)

The inspector reports measurements for the selected part. The **Console** shows electrical diagnostics such as unconnected pins, shorted sources, and overloaded parts. Export numerical data from the **Export** menu or the console. In transient results, each JSON frame has a sample time, net voltages relative to the reference, component readings, and any named probes, ports, and digital signals. AC frames use frequency and report magnitude and phase for the nets, probes, and ports.

## Describe a circuit in code

**Circuit code** edits a declarative text format called **Circuit Description Language** (CDL). Each part has an ID and a type. Wire endpoints use `part.pin`, and the simulator reads the resulting connections. The format supports named probes, interface ports, reusable modules, and parameters.

To start in code, create a new project, open **Circuit code**, and replace its contents with this steady LED circuit. Apply it, then open **Schematic** for the symbol view.

```text
circuit "DC LED Indicator"
board off

part V1 voltage at 225 240 voltage=5
part R1 resistor at 410 220 resistance=330
part D1 led at 560 245 color=red
part GND1 ground at 370 365

wire V1.pos R1.p1 color=red
wire R1.p2 D1.anode color=green
wire D1.cathode GND1.gnd color=blue
wire V1.neg GND1.gnd color=blue

probe "LED voltage" D1.anode D1.cathode
sim duration=1 step=0.01
```

The voltage source feeds the resistor and LED, and both return to the same ground. Under **DC operating point**, the LED current should be about **9.29 mA**. Change `color` or `resistance` and run it again.

### CDL reference

| Statement | What it does |
| --- | --- |
| `circuit "name"` | Declares the project name. Every file needs one. |
| `board on` or `board off` | Enables or disables physical breadboard contacts. |
| `part id type at x y [rotate=90] [property=value …]` | Adds a part. Coordinates use workspace units and rotation uses degrees. The catalog lists valid pin names, properties, and units. |
| `wire from to [color=green] [id=W1] [via=x,y;x,y]` | Connects two endpoints and optionally adds visual bends. |
| `probe "label" from [to]` | Measures differential voltage. Omitting the second endpoint measures against ground. |
| `port input "label" pin` or `port output "label" pin` | Names an interface signal in results. Drive input pins with source components. |
| `sim duration=2 step=0.01` | Sets the transient duration and sample interval in seconds. |
| `param k=v`, `module name k=v`, `end`, `use name prefix at x y k=v` | Defines reusable sections and instantiates them with namespaced IDs and parameter values. |
| `meta {"files":{},"schematic":{},"custom":{},"pcb":{…}}` | Carries optional project data for firmware, schematic placement, custom models, and PCB layout as a single line of JSON. |

Quote strings using JSON syntax. A `#` outside a quoted string begins a comment. A component endpoint looks like `R1.p1` or `D1.anode`. On the breadboard, use `@A1` through `@J30` for the terminal strips and labels such as `@T+1`, `@T-1`, `@B+1`, and `@B-1` for the rails. Use an explicit ground in circuits with multiple sources. Without one, Ohmwork uses the first voltage source’s negative terminal as the reference.

Modules let you define a group once and place it several times. In the ripple counter, `use Bit B0 at 325 192` expands the module’s local component `U` into `B0-U`, whose clock pin becomes `B0-U.clk`. The circuit instantiates the same module four times. [Parameterized JK counter example](examples/jk-ripple-counter.cdl)

The editor keeps the source you enter, including comments and modules, until a visual edit serializes the expanded model into canonical CDL. Keep a separate copy of a reusable module source if you want to preserve its structure across visual edits. CDL interprets circuit data only. Firmware source files are stored separately in the project model.

## PCB workflow

The PCB editor uses the circuit’s electrical connections to determine which pads should be routed together.

1. Open **PCB Layout** from the LED starter circuit. The outlines show component footprints, and dashed lines show connections that still need copper. The pulse-source header represents a connection to an external generator.
2. Select a component to move it, rotate it, or assign a compatible footprint. Click empty board space to edit the board dimensions or add a mounting hole.
3. Click **Auto-route** to try direct and orthogonal paths across the front and back copper. To route manually, choose **Route trace**, click a starting pad, add bends on the canvas as needed, and finish on a pad on the same net. Use the layers button to switch copper sides.
4. Click **DRC**. The unmodified LED starter should report **8 pads, 4 routed traces, and 0 unrouted connections** after auto-routing. Resolve any issues before exporting.
5. Choose **3D preview** and drag the canvas to rotate the approximate assembly. Use **Export → Gerber and drill archive** for fabrication files or **Export → Bill of materials** for the part list.

![Two-layer PCB layout of the LED blink circuit after routing, with separate front and back copper and board setup controls](docs/images/pcb-routing.png)

The fabrication ZIP contains the front and back copper, front and back solder mask, board outline, and plated drill data. Mounting holes add non-plated drill data. Before ordering a board, inspect the files in an independent Gerber viewer and verify dimensions, footprint pinouts, drill registration, and your fabricator’s clearance rules.

## Save, share, and export

The browser automatically saves the active project to its local library, including projects created from templates. Use **Open saved project** to switch projects. Local saves are tied to the browser profile and the exact address and port used to open the studio.

| Export | When to use it |
| --- | --- |
| Project JSON | Keep a portable backup or share a complete project, including saved layout and firmware data. |
| Circuit description (CDL) | Review or version-control a readable text description. |
| Bill of materials | List component references, values, footprints, and fidelity labels. |
| SPICE netlist | Run supported circuit primitives in an external SPICE tool. Omitted components are listed in comments. |
| Simulation CSV or JSON | Plot data in another tool or inspect samples programmatically. |
| Gerber and drill archive | Take a routed board into an independent fabrication-file viewer. |

The **Firmware** tab stores and edits Arduino, C, C++, and Python source. The **Serial** tab can receive output from a physical serial device in a browser with Web Serial support. Connect the device, select its baud rate, and click **Connect device** to choose the port.

## Command line and agent access

### CLI

Run these commands from the checkout. Validation, simulation, and file exports work without the studio server. Use `node tools/cli.mjs --help` for the full command list, or pass `-` as the input path to read from standard input.

```sh
# Validate a project and inspect its name and circuit size.
node tools/cli.mjs validate examples/led-blink.cdl

# Save an LED transient as CSV.
node tools/cli.mjs simulate examples/led-blink.cdl --format csv --out blink.csv

# Save an AC sweep with magnitude and phase.
node tools/cli.mjs simulate examples/rc-low-pass.cdl --mode ac --from 1 --to 1000 --samples 101 --out sweep.json

# Route the starter PCB, check it, and export the archive.
node tools/cli.mjs pcb-route examples/led-blink.cdl --out routed.ohm.json
node tools/cli.mjs pcb-check routed.ohm.json
node tools/cli.mjs gerber routed.ohm.json --out fabrication.zip
```

Use `catalog` to look up component IDs, pin names, properties, and units. Use `inspect` for project data plus electrical warnings, and `diff` to compare two project files.

### Send a change to the editor

1. Start the studio, open **AI Agent**, and click **Share current circuit** to publish a copy to the local API.
2. Read the shared state or submit a named proposal from another terminal. This example lets you preview a replacement circuit without immediately changing the editor.
3. Back in **AI Agent**, click **Review changes**. Inspect the proposed diagram, change list, and CDL. Click **Apply changes** or **Dismiss**. An applied proposal can be undone in the editor. Share the circuit again after further local changes to update the published copy.

```sh
node tools/cli.mjs workspace
node tools/cli.mjs propose examples/rc-low-pass.cdl --title "Try an RC low-pass filter"
```

The built-in **Describe a circuit** helper recognizes LED blink, RC filter, and ripple counter requests and offers a starter for review. An external agent can generate other circuits with the same CDL and project schema.

### HTTP API

The default base URL is `http://127.0.0.1:4173`. Send JSON with `Content-Type: application/json`. A request that accepts a `project` field can instead receive a `source` string containing CDL or serialized project JSON.

| Endpoint | Input or purpose |
| --- | --- |
| `GET /api/catalog` | Retrieve built-in components, pins, values, units, and model fidelity. |
| `GET /api/workspace` | Read the published project, revision, and pending proposal. |
| `PUT /api/workspace` | Publish a `project` using the current `revision`. |
| `POST /api/validate` | Validate a project or CDL and return the normalized data and canonical CDL. |
| `POST /api/simulate` | Calculate a submitted or published project. Set `options.mode` to `transient`, `dc`, or `ac`. Transient controls are `duration` and `step`. AC controls are `from`, `to`, and `samples`. |
| `POST /api/export` | Export a submitted or published project with `format` set to `cdl`, `bom`, or `spice`. |
| `GET /api/proposal` | Read the pending proposal. |
| `POST /api/proposal` | Submit a `title`, current `revision`, and proposed `project` or `source`. |
| `DELETE /api/proposal` | Resolve the proposal identified by `id`. Send `accept: true` to accept it or `accept: false` to dismiss it. |

To request a transient simulation from Node, save this script as `simulate-example.mjs` at the checkout root. Keep the studio running and execute `node simulate-example.mjs`.

```js
import { readFile } from 'node:fs/promises';

const source = await readFile('examples/led-blink.cdl', 'utf8');
const response = await fetch('http://127.0.0.1:4173/api/simulate', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    source,
    options: { mode: 'transient', duration: 0.5, step: 0.01 }
  })
});

if (!response.ok) throw new Error(await response.text());
const { frames, warnings } = await response.json();
console.log(frames[0].components.D1.current * 1000, 'mA');
console.log(warnings);
```

Writes based on a stale revision return HTTP 409. Read the workspace again before retrying. Server-side sharing and proposals are stored in `.ohmwork/workspace.json`. Use `OHMWORK_DATA_DIR` to change the server’s data directory and `PORT` to change its port. The server listens on IPv4 loopback.

### MCP over stdio

Configure your MCP client to run Node directly. Replace the sample path with the absolute path to `tools/mcp.mjs` in your checkout.

```json
{
  "mcpServers": {
    "ohmwork": {
      "command": "node",
      "args": ["/absolute/path/to/PCBtoto/tools/mcp.mjs"],
      "env": { "OHMWORK_URL": "http://127.0.0.1:4173" }
    }
  }
}
```

The server exposes `list_components`, `get_template`, `validate_circuit`, `simulate_circuit`, `read_workspace`, and `propose_circuit`. Catalog, template, validation, and simulation tools work offline when you provide the circuit they need. Reading the shared workspace or submitting a proposal requires the running studio.

## How the application works

```mermaid
flowchart LR
    Editor["Breadboard and schematic editor"] <-->|Edit| Project["Shared circuit model"]
    CDL["CDL editor"] <-->|Parse and serialize| Project
    Agents["CLI, HTTP API, and MCP"] <-->|Read, validate, and propose| Project
    Project --> Nets["Electrical netlist"]
    Nets --> Simulator["Numerical simulator"]
    Simulator --> Results["Scope, diagnostics, JSON, and CSV"]
    Nets --> PCB["Footprints and PCB routing"]
    PCB --> Fabrication["DRC and fabrication export"]
```

The netlist builder merges explicit wires, breadboard strips, and pins that touch a strip. The simulator computes readings from those nets and component models. PCB routing uses the same connections to group pads by net. The browser worker and command-line tools use the same implementation.

| Folder | Responsibility |
| --- | --- |
| [`core/`](core/) | Circuit schema, component catalog, netlist construction, simulation, PCB checks, and exports. |
| [`web/`](web/) | Workbench UI, circuit rendering, code editor, signal charts, and the browser simulation worker. |
| [`tools/`](tools/) | Local server, CLI, and MCP integration. |
| [`examples/`](examples/) | Runnable CDL example circuits. |
| [`test/`](test/) | Circuit, numerical, fabrication-export, HTTP, and MCP regression tests. |

Run `npm test` to verify the netlist round trip, RC cutoff and phase, the JK counter’s 16 states and rollover, and the simulated and agent interfaces.

## Model fidelity and current limits

The inspector marks parts as **Simulated**, **Approximate**, **Layout only**, or **Resistive** for an imported two-pin resistive model. The labels explain which library parts contribute to the solver.

| Area | Current scope |
| --- | --- |
| Electrical simulation | Resistors, capacitors, inductors, potentiometers, switches, sources, and idealized instruments have electrical models. Transient analysis uses backward Euler. AC analysis linearizes around the DC operating point. |
| Approximate simulation | Diodes and LEDs use piecewise-linear models, MOSFETs and relays use thresholds, and digital devices use simplified logic. Playback uses sampled results. An interactive switch change recalculates the sequence with the new state. |
| Layout-only components | MCU boards, timer and op-amp symbols, BJTs, transformers, and some peripherals have terminal definitions for drawing and connectivity. Some board symbols omit secondary headers or duplicate power pins. |
| Firmware | The app supports source editing and physical serial monitoring. Compilation, MCU emulation, simulated serial, breakpoints, and GPIO-driven simulation are unimplemented. |
| PCB and formats | The editor supports basic through-hole footprints, two copper layers, a limited DRC, and an approximate assembly preview. Vias, copper pours, SMD footprint libraries, silkscreen artwork, full manufacturing-rule coverage, and KiCad exchange are unimplemented. |
| Extensions | Projects support CDL modules and layout-only or two-pin resistive custom component definitions. A general plugin runtime and third-party SPICE model imports are unimplemented. |

## Troubleshooting

- **The studio page is unavailable.** Keep `npm start` running and use the exact address printed in the terminal. If port 4173 is occupied, set `PORT` and restart.
- **A saved project seems to be missing.** Open the same browser profile at the same host and port used when you saved it. Import a project export when moving to another address or profile.
- **A code edit stays pending.** Read the editor diagnostic and check the part IDs, pin names, and property ranges. Use **Apply code** after correcting the source.
- **A component has zero current.** Check whether its model is layout-only, the circuit has a ground reference, the path is closed, and the instrument is on the expected sample. On a breadboard, verify the physical pins land on the intended strips.
- **Gerber export is blocked.** Run **DRC** and resolve missing footprints, unrouted connections, and clearance issues before exporting.
