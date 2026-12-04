# Ohmwork Circuit Studio

Ohmwork is a browser-based electronics workbench for building circuits, editing their source, and seeing how they behave. Build on a virtual breadboard or in a schematic, run a simulation, and carry the same circuit into a two-layer PCB layout. The visual editor, command-line tools, and agent integrations all work with the same circuit model.

![Ohmwork showing the LED blink breadboard, the resistor inspector, the editable circuit source, and a waveform preview](docs/images/studio.png)

[Quick start](#quick-start) · [First circuit](#blink-your-first-led) · [Simulation](#simulation-and-measurements) · [PCB workflow](#pcb-workflow) · [CLI and agents](#command-line-and-agent-access) · [Current limits](#model-fidelity-and-current-limits)

**Development continuity** · [Session guide](AGENTS.md) · [Current state](docs/CURRENT_STATE.md) · [Cross-device handoff](docs/HANDOFF.md)

## Quick start

Install a current patch of **Node.js 24 LTS (24.22.3 or later)** or **Node.js 26 LTS (26.13.1 or later)** and use a modern browser. Ohmwork has no package dependencies and needs no account for local editing. [Node.js downloads](https://nodejs.org/en/download)

```sh
git clone https://github.com/Raditokun/PCBtoto.git
cd PCBtoto
npm start
```

Keep the terminal running and open the **Private owner link** it prints. The plain [local editor address](http://127.0.0.1:4173) also works for editing, simulating, and exporting from the browser.

A fresh workspace opens with **LED Blink Circuit**. If you already have a saved project, open the project-name menu in the top bar, choose **Start from template**, then select **LED Blink Circuit**.

## Blink your first LED

The starter circuit has a pulsed 5 V source (**P1**), a 220 Ω current-limiting resistor (**R1**), a red LED (**D1**), and a closed slide switch (**S1**). Current flows through them in series when the pulse is high.

1. Click **Run simulation**. The LED lights during the high portion of the pulse. The live simulation keeps running until you click **Stop simulation**. The starter's preview covers 2 seconds, with one sample every 10 ms.
2. Open **Oscilloscope** in the bottom panel and choose **LED forward voltage**. Scrub the slider to inspect a sample, or use **Step** to move one sample at a time. At time zero, the LED is on and the preview shows about **1.97 V** across it.
3. Select **R1** on the breadboard. At the first sample, the inspector shows about **13.75 mA** through the 220 Ω resistor. Change **Resistance** to **330 Ω**. The preview recalculates to about **9.29 mA**, and **Circuit code** updates to show `resistance=330`.
4. In **Circuit code**, change the value back to `resistance=220`. A valid edit applies after a short delay and updates the inspector. Use **Apply code** or press <kbd>Ctrl</kbd>+<kbd>Enter</kbd> to apply immediately. The top-bar **Undo** button reverses the last committed change.
5. Double-click **S1** to open the switch. The LED current falls to approximately zero. Double-click it again to close the circuit. During live simulation, prior samples and circuit state are preserved. Push buttons close while held and reopen on release.

### Build and wire a circuit visually

- Open the project-name menu and choose **New project**. Search **Components** and click an item to place it, or drag it onto the canvas.
- Click a pin, then another pin, to create a wire. In **Wire** mode you can also connect to breadboard holes. Click empty canvas between the two endpoints to add bends. Use the color swatch in the canvas toolbar to change the color for new wires.
- Select a part to move it, rotate it, or edit its values in the inspector. Select an existing wire to change its color or straighten it. The **Grid** and **Snap** controls manage placement, and the lower-right controls zoom or fit the circuit.
- Open **Schematic** for a symbol view of the same electrical connections. You can move schematic symbols independently of their physical breadboard positions.
- Breadboard contact matters. At each numbered column, holes A–E share one strip and F–J share a second strip. The center gap separates them. The power rails act as horizontal strips. Moving a part into or out of a hole can change the circuit even if the wires stay in place.

### Open a worked example

Choose **Start from template** in the project-name menu for the built-in examples, or choose **Import JSON, CDL, or PCB file** to open a project, KiCad board, or Tinkercad EAGLE `.brd` export.

| Example | What to look for |
| --- | --- |
| [LED Blink Circuit](examples/led-blink.cdl) | Trace current through the resistor and LED as the pulse cycles. Open the switch or change the resistance and compare the result. |
| [RC Low-Pass Filter](examples/rc-low-pass.cdl) | Sweep frequency and compare magnitude and phase. The 1 kΩ resistor and 10 µF capacitor give a cutoff near 15.9 Hz. |
| [4-Bit Ripple Counter](examples/jk-ripple-counter.cdl) | Inspect the clock and four JK stages in the **Digital timing diagram**. The outputs count from 0 to 15 and roll over. |
| [Two-board HC inverter](examples/multi-board-logic.cdl) | Connect a numbered 74HC04 package on a 400-point breadboard to an LED on a 170-point board. Run two timed assertions from the console or CLI. |
| [NE555 astable oscillator](examples/ne555-astable.cdl) | Watch the timing capacitor and NE555 output. Three assertions check the first high, low, and high phases. |

### Breadboards, perfboard, and stripboard

Open **Breadboard → Add board**. Choose a 170-, 400-, or 830-point breadboard, isolated-pad perfboard, or row-connected stripboard. Click the canvas to place it. Select a board to drag or rotate it and its seated components. Choose **Fit circuit** to frame several boards. Boards with power rails offer split or continuous rails in the inspector.

Use **Labels** (the eye icon) in the Breadboard toolbar to hide or restore the floating component names, notes, and named nets while tracing wires. The editor remembers your choice.

The Wire tool connects pads on the same board or across different boards. Its color menu also offers **Solder bridge**. On stripboard, choose **Cut strip** and click a pad to cut the copper immediately before it. The ERC reports conflicting pins occupying one physical hole. IC sockets are available in the component catalog and as PCB footprints.

Shift-click components to select and move several together. Use **Group** in the inspector to save the selection as a group. Right-click a wire to insert a junction or highlight its net, and right-click a pin to name or inspect the net. Matching labels are electrically connected. The inspector shows physical pin numbers, names, and board contacts. **Arrange components** uses circuit connectivity and leaves seated parts in place. **Route all jumper wires** recomputes visual bends.

### Auto Clean a circuit

Click **Auto Clean** on the circuit canvas and choose a mode.

- **Wires Only** tries right-angle paths around component bodies without moving components, boards, pins, or solder links.
- **Arrange Components** aligns components to the grid and uses circuit connections to keep related parts close. Select **Lock for Auto Clean** in a component’s Placement inspector to keep it fixed.
- **Full Auto Clean** arranges components and routes wires in the resulting layout.

On a breadboard, **Arrange Components** and **Full Auto Clean** can move supported, fully seated components on their original board. Eligible packages include common two-pin parts, TO-92 transistors, TO-220 regulators, potentiometers, the generic four-pin tactile switch, and compatible DIP-8, DIP-14, and DIP-16 chips. The preview shows jumper count and occupied board area. Locked, off-board, and unsupported parts stay in place. Perfboards and stripboards use **Wires Only**. Switch to **Schematic** for symbol placement cleanup. PCB copper routing is available through **Auto-route** in PCB view. [Physical placement benchmark](docs/auto-clean-v33-benchmark.md)

Choose **Quick** to use individual placement, **Balanced** to also try swaps and small group moves, or **Deep** to compare more coordinated layouts. Optimization effort controls the search. The scoring preset controls which layout measurements matter most.

Choose **Balanced** for general cleanup, **Compact** for shorter wires and a smaller component footprint, **Readable** for less wire clutter, or **Minimal Changes** to keep parts near their starting positions. **Advanced scoring** lets you override weights and set limits on increases in crossings, length, bends, and overlaps. You can also standardize wire colors by net role. [Architecture and rollout](docs/auto-clean.md)

Click **Preview** to compare the measurements. Auto Clean verifies connectivity before presenting the result. **Apply** saves the layout as one undoable change. **Cancel** stops optimization or discards the preview. Auto Clean keeps the original if it cannot find and verify a suitable improvement.

Expand **Layout conventions** to adjust flow, power and ground placement, grouping, symmetry, passive orientation, spacing, clearance, and how far parts may move. Directional rules use declared ports and recognizable drivers. Matched pairs and dedicated power symbols can use their own conventions, while feedback loops keep their feedback topology. [V2.1 benchmark report](docs/auto-clean-v21-benchmark.md)

### Generate a breadboard from a schematic or CDL

1. Open an unseated schematic, or paste coordinate-free CDL in **Circuit code**. Then choose **Generate Breadboard** from the project menu or the Circuit code pane. Coordinate-free CDL can go straight from a draft to generation.
2. Select a 170-, 400-, or 830-tie-point board. Choose continuous or split rails on boards that have rails. **Optimize Wires** with the **Readable** preset is the editor default. Use **Generate Only** for the baseline layout or **Full Auto Clean** to let compatible components move during cleanup.
3. Click **Generate preview** to inspect the verified layout, measurements, external ports, and protected junctions. **Apply** saves a separate editable project and keeps the original schematic or CDL draft.
4. Open the derived project from **Open saved project**. Click its verification badge to recheck after edits. Use **Export → Project JSON** to transfer the layout, logical source, and access mappings together.

Generation supports compatible two-pin parts, TO-92 transistors, catalog TO-220 regulators (7805, 7812, LM317), potentiometers, tactile switches, and DIP-8/14/16 chips on a single solderless board. Preflight reports existing physical connections and suggests ways to adapt virtual circuit elements. [Editor screenshots and example CDL](docs/breadboard-generation-v44.md) · [Core API](docs/breadboard-generation-v43.md)

## Simulation and measurements

Open the project-name menu and choose **Analysis settings**, or use the settings button in the **Oscilloscope** controls.

| Analysis | Use it to | Setup |
| --- | --- | --- |
| Transient | See an LED blink, a capacitor charge, or a digital circuit count | Set the preview duration, sample interval, and integration strategy. Use a short enough interval to see the fastest signal on the scope. |
| DC operating point | Check steady voltages and currents in a DC circuit | Select **DC operating point**, then click **Apply settings**. |
| AC sweep | Measure how magnitude and phase change with frequency | Add an **AC voltage source** and set the start, end, and number of logarithmic points. Choose a signal or its **Phase** trace. |

For the RC example, select **AC sweep** with a start of **1 Hz**, an end of **1000 Hz**, and **101** points. Choose **Filter output** to see the magnitude roll off. Choose **Filter output · Phase** to see it pass near **−45°** at the cutoff.

For the counter, open **Schematic**, select **Oscilloscope**, and choose **Digital timing diagram**. The grouped traces show the clock and the outputs. **Expand panel** gives the timing chart more room.

![Schematic of the four-bit JK counter above the expanded oscilloscope, showing the clock and logic traces](docs/images/logic-timing.png)

The inspector reports measurements for the selected part. The **Console** shows explanations and suggested fixes for checks such as missing supply pins, shorted sources, floating CMOS inputs, logic-level incompatibilities, mismatched display polarity, missing series resistors or decoupling capacitors, and excess driver load. Export numerical data from the **Export** menu or the console. Transient JSON includes sampled readings and, for physical digital outputs, a timestamped `digitalEvents` list. The digital timing view distinguishes unknown (`X`) and high impedance (`Z`). AC frames report magnitude and phase by frequency.

## Windows desktop

The desktop package uses Tauri 2 and the shared editor. It runs locally without a separately launched browser or server. Use the desktop **Agent** panel when you need the optional workspace service. Transfer browser projects with **Project JSON**. [Windows install, build, and compatibility guide](docs/DESKTOP_WINDOWS.md)

## Describe a circuit in code

**Circuit code** edits a declarative text format called **Circuit Description Language** (CDL). Each part has an ID and a type. Wire endpoints use `part.pin`, and the simulator reads the resulting connections. The format supports named probes, interface ports, reusable modules, and parameters.

For coordinate-free schematics, write `board off` and omit the `at x y` clauses on parts, junctions, and module instances. Import the `.cdl` through the project menu or paste it into **Circuit code** and apply it. The editor places the symbols and keeps the source text. Use physical catalog IDs and pin names from `node tools/cli.mjs catalog`. Expose each external input and its return with named ports, then drive those ports with source components in a simulation copy. Keep the physical source for **Generate Breadboard**. [Coordinate-free examples and testbench convention](benchmarks/beta/README.md)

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
| `breadboard ID bb400 at x y [rotate=90] [rails=split]` | Adds an independently positioned board. Types are `bb170`, `bb400`, `bb830`, `perfboard`, and `stripboard`. Stripboard accepts `cuts=A5,B8`. |
| `part id type at x y [rotate=90] [locked=true] [property=value …]` | Adds a part. Coordinates use workspace units and rotation uses degrees. A layout lock keeps the part fixed during Auto Clean. |
| `wire from to [color=green] [id=W1] [via=x,y;x,y] [kind=solder]` | Connects two endpoints and optionally adds visual bends or marks a solder bridge. |
| `junction J1 at x y` | Adds a branch point. Connect to it using `&J1`. |
| `net CLOCK U1.2 U2.clk` | Names a net and joins its terminals. Repeated labels can be listed on separate lines. |
| `group Outputs R1 D1` | Keeps named components together when selected or dragged. Use `note="..."` on a `part` to annotate it. |
| `probe "label" from [to]` | Measures differential voltage. Omitting the second endpoint measures against ground. |
| `port input "label" pin` or `port output "label" pin` | Names an interface signal in results. Drive input pins with source components. |
| `sim duration=2 step=0.01 [adaptive=true]` | Sets the transient duration, sample interval, and optional adaptive integration. Digital and stimulus events use their own scheduled times. |
| `stimulus at 10ms S1.closed value=true` | Changes a property at an exact transient time. Use a second stimulus to release the input. Clock frequency and duty can be changed the same way. |
| `assert at 15ms pin U1.3 logic=1` | Checks a logic value at an exact time. Supported logic values are `0`, `1`, `X`, and `Z`. |
| `assert at 15ms component D1.current min=5mA max=20mA` | Checks a component reading. You can also use `probe "name"` or `net NAME` with voltage bounds. |
| `param k=v`, `module name k=v`, `end`, `use name prefix at x y k=v` | Defines reusable sections and instantiates them with namespaced IDs and parameter values. |
| `meta {"files":{},"schematic":{},"custom":{},"pcb":{…}}` | Carries optional project data for firmware, schematic placement, custom models, and PCB layout as a single line of JSON. |

Quote strings using JSON syntax. A `#` outside a quoted string begins a comment. A component endpoint looks like `R1.p1` or `D1.anode`. On the breadboard, use `@A1` through `@J30` for the terminal strips and labels such as `@T+1`, `@T-1`, `@B+1`, and `@B-1` for the rails. Use an explicit ground in circuits with multiple sources. Without one, Ohmwork uses the first voltage source’s negative terminal as the reference.

For added boards, qualify holes with the board ID, such as `@Logic.A1` or `@Logic.T+1`. Physical ICs accept either pin names or pin numbers, so `U1.vcc` and `U1.14` can refer to the same pin. Values accept engineering suffixes such as `10k`, `100nF`, `100uF`, `5V`, and `250ns`. Old CDL and unqualified holes still use the original board geometry.

Modules let you define a group once and place it several times. In the ripple counter, `use Bit B0 at 325 192` expands the module’s local component `U` into `B0-U`, whose clock pin becomes `B0-U.clk`. The circuit instantiates the same module four times. [Parameterized JK counter example](examples/jk-ripple-counter.cdl)

The editor keeps the source you enter, including comments and modules, until a visual edit serializes the expanded model into canonical CDL. Keep a separate copy of a reusable module source if you want to preserve its structure across visual edits. CDL interprets circuit data only. Firmware source files are stored separately in the project model.

## PCB workflow

The PCB editor uses the circuit’s electrical connections to determine which pads should be routed together.

1. Open **PCB Layout** from the LED starter circuit. The outlines show component footprints, and dashed lines show connections that still need copper. The pulse-source header represents a connection to an external generator.
2. Select a component to move it, rotate it, or assign a compatible footprint. Click empty board space to edit the board dimensions or add a mounting hole.
3. Click **Auto-route** to try direct and orthogonal paths across front and back copper. To route manually, choose **Route trace**, select a starting pad, add any bends, then finish on a pad on the same net. To change sides while routing, click **Add routing via** or press <kbd>L</kbd>, then click the board to place the via and continue on the opposite layer.
4. Click **DRC**. The unmodified LED starter should report **8 pads, 4 routed traces, and 0 unrouted connections** after auto-routing. Resolve any issues before exporting.
5. Select empty board space to set **Clearance and sizes**, add a rectangular **Copper pour** tied to a net such as GND, or add **Silkscreen**. Choose **3D preview** and drag the canvas to rotate the assembly. Use **Export → Gerber and drill archive** for fabrication files, **KiCad PCB** to transfer the board, or **Bill of materials** for the part list.

![Two-layer PCB layout of the LED blink circuit after routing, with separate front and back copper and board setup controls](docs/images/pcb-routing.png)

The fabrication ZIP contains both copper, mask, and silkscreen layers plus the board outline. Plated drill data is included for through-hole pads and vias. Mounting holes add non-plated drill data. Check the result in an independent Gerber viewer using your fabricator's clearance rules before ordering.

The project menu imports supported `.kicad_pcb` board files. Exchange covers rectangular two-layer boards with footprints, straight tracks, through vias, mounting holes, silkscreen text, and rectangular zones. Refill zones in KiCad after exporting. [KiCad PCB file format](https://dev-docs.kicad.org/en/file-formats/sexpr-pcb/)

### Import a Tinkercad circuit

1. Export your circuit from Tinkercad Circuits as an EAGLE `.brd` file.
2. Open the project-name menu in Ohmwork, choose **Import JSON, CDL, or PCB file**, and select the export. The imported project opens in PCB view.
3. Dashed lines show connections that still need copper. Use **Auto-route** or route them by hand, then run **DRC**.

The importer carries over the board dimensions, component references, pad positions, mounting holes, and electrical connections. Routed copper on layers 1 and 16, through vias, and rectangular copper zones are supported. Recognized resistor, capacitor, and inductor values become editable simulation properties. Other packages appear as layout-only components, with the EAGLE value available as a component note.

The PCB workflow uses rectangular outlines and circular pad geometry. Non-circular pads, curved tracks, and package artwork may look different after import. Original Tinkercad breadboard placement, firmware, and instrument settings are outside the board format. Legacy binary and other vendors' `.brd` formats need conversion to EAGLE XML first.

### Custom component creator

Click **Create custom component** at the bottom of the library. Enter a name, reference prefix, package, datasheet link, and numbered pins with positions and roles. Set the body shape, dimensions, and color. Enter optional pad coordinates, diameters, and drills in pin order to create a PCB footprint. A zero drill creates a surface-mount pad.

Choose layout-only, resistive, or a digital truth table. For a digital component, assign input, output, power, and ground roles, then set the logic family and operating supply. Each truth-table row maps an `if` set of input states to a `then` set of output states. Rows are evaluated in order. Unmatched outputs are `X`. The creator also imports diode, NPN, and PNP `.MODEL` statements using selected parameters in the approximation. Use **Edit model** on a placed custom part to open its definition again.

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
| KiCad PCB | Exchange supported two-layer PCB geometry with KiCad. |

The **Firmware** tab stores and edits Arduino, C, C++, and Python source. The **Serial** tab can receive output from a physical serial device in a browser with Web Serial support. Connect the device, select its baud rate, and click **Connect device** to choose the port.

## Digital logic analysis

Use the Digital Logic Analyzer CLI to classify a circuit and generate exhaustive truth tables and verified Boolean equations for its supported combinational outputs.

```sh
node tools/cli.mjs logic examples/logic-full-adder.cdl --out full-adder-report.json
```

The analyzer follows the circuit's actual connections and uses its input and output ports by default. The Stage 1 guide covers selecting signals or subsystems and reading the model diagnostics. [Digital Logic Analyzer](docs/logic-analyzer-stage1.md)

Add `--minimize both` for verified minimized SOP and POS, Karnaugh maps for up to four inputs, and grouping explanations in JSON. [Maps and minimization](docs/logic-analyzer-stage2.md)

For a supported synchronous circuit, use `--sequential true` to produce a state table, a state graph, and excitation equations. Use `--initial-state 00` for a two-bit circuit to analyze reachability from that encoding. [Sequential analysis](docs/logic-analyzer-stage3.md)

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

# Run the checks in a circuit file. A failed check returns a nonzero exit code.
node tools/cli.mjs test examples/multi-board-logic.cdl
node tools/cli.mjs test examples/ne555-astable.cdl

# Route the starter PCB, check it, and export the archive.
node tools/cli.mjs pcb-route examples/led-blink.cdl --out routed.ohm.json
node tools/cli.mjs pcb-check routed.ohm.json
node tools/cli.mjs gerber routed.ohm.json --out fabrication.zip
node tools/cli.mjs kicad-export routed.ohm.json --out starter.kicad_pcb
node tools/cli.mjs kicad-import starter.kicad_pcb --out imported.ohm.json
node tools/cli.mjs eagle-import "tinkercad-board.brd" --out tinkercad-board.ohm.json
```

Use `catalog` to look up component IDs, pin names, properties, and units. Use `inspect` for project data plus electrical warnings, and `diff` to compare two project files.

### Send a change to the editor

1. Start the studio, open its **Private owner link**, then open **AI Agent** and click **Share current circuit**.
2. Set `OHMWORK_TOKEN` in the other terminal to the **Agent token** printed on startup. Read the shared state or submit a named proposal.
3. Back in **AI Agent**, click **Review changes**. Inspect the proposed diagram, change list, and CDL. Click **Apply changes** or **Dismiss**. An applied proposal can be undone in the editor. Share the circuit again after further local changes to update the published copy.

```sh
node tools/cli.mjs workspace
node tools/cli.mjs propose examples/rc-low-pass.cdl --title "Try an RC low-pass filter"
```

The built-in **Describe a circuit** helper recognizes LED blink, RC filter, and ripple counter requests and offers a starter for review. An external agent can generate other circuits with the same CDL and project schema.

### HTTP API

The default base URL is `http://127.0.0.1:4173`. Send JSON with `Content-Type: application/json`. A request that accepts a `project` field can instead receive a `source` string containing CDL or serialized project JSON.

Send `Authorization: Bearer <token>` on workspace API requests. The catalog is public. The agent token can read the published workspace, run analysis and exports, and submit proposals. Publishing a workspace or accepting or dismissing a proposal requires the owner token. The private owner link grants the browser tab owner access.

| Endpoint | Input or purpose |
| --- | --- |
| `GET /api/catalog` | Retrieve built-in components, pins, values, units, and model fidelity. |
| `GET /api/workspace` | Read the published project, revision, and pending proposal. |
| `PUT /api/workspace` | Publish a `project` using the current `revision`. |
| `POST /api/validate` | Validate a project or CDL and return the normalized data and canonical CDL. |
| `POST /api/simulate` | Calculate a submitted or published project. Set `options.mode` to `transient`, `dc`, or `ac`. Transient controls are `duration` and `step`. AC controls are `from`, `to`, and `samples`. |
| `POST /api/export` | Export a submitted or published project with `format` set to `cdl`, `bom`, `spice`, or `kicad`. |
| `GET /api/proposal` | Read the pending proposal. |
| `POST /api/proposal` | Submit a `title`, current `revision`, and proposed `project` or `source`. |
| `DELETE /api/proposal` | Resolve the proposal identified by `id`. Send `accept: true` to accept it or `accept: false` to dismiss it. |

To request a transient simulation from Node, save this script as `simulate-example.mjs` at the checkout root. Keep the studio running and execute `node simulate-example.mjs`.

```js
import { readFile } from 'node:fs/promises';

const source = await readFile('examples/led-blink.cdl', 'utf8');
const token = process.env.OHMWORK_TOKEN;
if (!token) throw new Error('Set OHMWORK_TOKEN to the agent token');
const response = await fetch('http://127.0.0.1:4173/api/simulate', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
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

The generated tokens expire when the server restarts. For a headless startup, set `OHMWORK_OWNER_TOKEN` and `OHMWORK_AGENT_TOKEN` before starting the server. Generate a separate token for each with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`. Open `http://127.0.0.1:4173/#access=<owner-token>` in the browser. Keep the tokens in a private environment or secret store. On a shared computer, choose a user-private workspace directory with `OHMWORK_DATA_DIR`.

### MCP over stdio

Configure your MCP client to run Node directly. Replace the sample path with the absolute path to `tools/mcp.mjs` in your checkout.

```json
{
  "mcpServers": {
    "ohmwork": {
      "command": "node",
      "args": ["/absolute/path/to/PCBtoto/tools/mcp.mjs"],
      "env": {
        "OHMWORK_URL": "http://127.0.0.1:4173",
        "OHMWORK_TOKEN": "<agent-token>"
      }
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

The inspector labels model fidelity and links to available datasheets. The catalog preserves the generic logic blocks alongside numbered DIP and discrete packages. For a part-by-part list and model caveats, see the [component model guide](docs/component-models.md).

| Area | Current scope |
| --- | --- |
| Electrical simulation | Resistors, capacitors, inductors, potentiometers, switches, sources, and idealized instruments have electrical models. Transient analysis uses backward Euler. AC analysis linearizes around the DC operating point. |
| Approximate simulation | Semiconductor, transistor, op-amp, regulator, transformer, timer, logic, and display models use simplified electrical and timing characteristics. The deterministic model is intended for prototyping and teaching. |
| Layout-only components | MCU boards, some peripherals, and generic display placeholders expose terminals for drawing and connectivity. Some board symbols omit secondary headers or duplicate power pins. |
| Firmware | The app supports source editing and physical serial monitoring. Compilation, MCU emulation, simulated serial, breakpoints, and GPIO-driven simulation are unimplemented. |
| PCB and formats | The editor supports two layers, through-hole and selected SMD footprints, vias, rectangular pours, silkscreen, and a basic DRC and assembly preview. KiCad exchange covers the PCB subset above. Full KiCad project files and arbitrary footprint outlines are outside that subset. |
| Extensions | The component creator supports visual, resistive, truth-table, and basic diode or transistor SPICE models. Complete manufacturer `.SUBCKT` files and arbitrary simulation plugins require another simulator. |

## Troubleshooting

- **The studio page is unavailable.** Keep `npm start` running and use the exact address printed in the terminal. If port 4173 is occupied, set `PORT` and restart.
- **A saved project seems to be missing.** Open the same browser profile at the same host and port used when you saved it. Import a project export when moving to another address or profile.
- **A code edit stays pending.** Read the editor diagnostic and check the part IDs, pin names, and property ranges. Use **Apply code** after correcting the source.
- **A component has zero current.** Check whether its model is layout-only, the circuit has a ground reference, the path is closed, and the instrument is on the expected sample. On a breadboard, verify the physical pins land on the intended strips.
- **Gerber export is blocked.** Run **DRC** and resolve missing footprints, unrouted connections, and clearance issues before exporting.
