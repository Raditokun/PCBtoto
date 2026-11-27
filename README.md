# Ohmwork Circuit Studio

Ohmwork is a local electronics workbench for drawing a circuit, editing its source, and inspecting results from the same model. It opens with a working LED blink circuit. The app, CLI, HTTP API, and MCP server share the component catalog, project validator, netlist builder, and simulator.

## Start the studio

Use Node.js 20 or newer. The project has no package dependencies.

```sh
npm start
```

Open [Ohmwork](http://127.0.0.1:4173). `PORT` can override the default. The app listens on IPv4 loopback.

- Click or drag components from the library. Click two pins to connect them. With the wire tool active, breadboard holes are also selectable. Click between endpoints to add bends.
- Select a part to edit its electrical properties and position. Double-click a switch or button to toggle it. Use the **Schematic** tab for a layout with independently movable symbols.
- Edit `circuit.cdl` in the lower pane. A valid edit applies after a short delay. Invalid edits stay in the editor with diagnostics. **Apply code** applies the draft immediately after validation.
- Open **Oscilloscope** to choose a signal, scrub samples, step, reset, or change playback speed. **Simulation settings** switches between transient, DC operating point, and AC sweep. **Console** shows diagnostics and offers CSV and JSON exports.
- Use the project menu to create, import, rename, or reopen a project. The browser keeps an autosaved library for its current origin. Export JSON for a portable copy and CDL for version control.
- Use **Firmware** to edit C, C++, Arduino, and Python source files. **Serial** reads output from attached hardware in a browser that supports Web Serial and after the user selects a serial device.

The repository includes working examples in `examples/`. `led-blink.cdl` uses breadboard contacts and jumpers. `rc-low-pass.cdl` has a 1 kΩ resistor and a 10 µF capacitor, with a cutoff near 15.9 Hz. `jk-ripple-counter.cdl` instantiates four parameterized JK stages. The test suite checks each of its 16 states and rollover.

## Circuit Description Language

CDL is a declarative text format. The interpreter reads circuit data and expands modules. It never executes embedded Python, shell commands, or firmware. String literals use JSON quoting, and `#` begins a comment outside a quoted string. Coordinates are workspace units and rotations use degrees.

```text
circuit "Power indicator"
board off

param limit=330
part V1 voltage at 150 190 voltage=5
part GND1 ground at 160 290

module Indicator ohms=220
  part R resistor at 0 0 resistance=$ohms
  part D led at 130 50 color=green
  wire R.p2 D.anode color=green
end

use Indicator STATUS at 310 170 ohms=$limit
wire V1.pos STATUS-R.p1 color=red via=225,185;260,185
wire STATUS-D.cathode GND1.gnd color=blue
wire V1.neg GND1.gnd color=blue
probe "LED voltage" STATUS-D.anode STATUS-D.cathode
port output "Indicator input" STATUS-R.p1
sim duration=1 step=0.01
```

| Instruction | Meaning |
| --- | --- |
| `circuit "name"` | Required project name. |
| `board on` or `board off` | Include or exclude the solderless breadboard. |
| `part id type at x y [rotate=90] [property=value …]` | Add a component using the catalog pin names and units. |
| `wire from to [color=green] [id=W1] [via=x,y;x,y]` | Join two terminals and optionally set visual bends. |
| `probe "label" from [to]` | Read differential voltage. The second endpoint defaults to the ground reference. |
| `port input\|output "label" terminal` | Name an interface signal in results. Drive input ports with source components. |
| `sim duration=2 step=0.01` | Set transient duration and sample interval in seconds. |
| `param k=v`, `module name k=v`, `end`, `use name prefix at x y k=v` | Define parameters and instantiate namespaced reusable parts. |
| `meta {"files":{}, "schematic":{}, "custom":{}, "pcb":{…}}` | Optional one-line JSON for firmware, independent schematic positions, custom models, and PCB state. |

Component terminals use `R1.p1` or `D1.anode`. Breadboard holes use `@A1` to `@J30` and `@T+1`, `@T-1`, `@B+1`, or `@B-1` for the horizontal rails. Rows A–E and F–J form separate strips at each numbered column. Pins close enough to a hole connect automatically. An explicit ground is recommended for designs with multiple sources. Without one, the first voltage source's negative pin becomes the reference.

The editor retains the CDL you enter, including modules and comments. A later visual edit serializes the expanded shared model into canonical CDL. Keep the reusable module source separately when you want to preserve its structure across visual edits.

## Agent access

The **AI Agent** tab can publish the active circuit to the loopback API. An agent reads the project and its revision, updates the project in memory or edits exported CDL, runs a simulation, and submits a proposal based on the revision. Ohmwork shows a circuit preview and the differences before applying the proposal. An accepted proposal appears in the editor's Undo history. Re-share after local changes to make them visible to the agent.

### CLI

```sh
node tools/cli.mjs catalog
node tools/cli.mjs inspect examples/led-blink.cdl
node tools/cli.mjs simulate examples/led-blink.cdl --format csv --out blink.csv
node tools/cli.mjs simulate examples/rc-low-pass.cdl --mode ac --from 1 --to 1000 --samples 101 --out sweep.json
node tools/cli.mjs simulate examples/jk-ripple-counter.cdl --out counter.json
node tools/cli.mjs pcb-route examples/led-blink.cdl --out routed.ohm.json
node tools/cli.mjs gerber routed.ohm.json --out fabrication.zip
node tools/cli.mjs propose examples/rc-low-pass.cdl --title "Try an RC filter"
```

See `node tools/cli.mjs --help` for conversion, truth tables, BOM, SPICE, diffs, and workspace commands. Commands that read files also accept `-` for stdin. The server is required for workspace, publish, and propose commands.

### Local HTTP API

Use `http://127.0.0.1:4173` with `Content-Type: application/json` for requests with a body. Any request that accepts `project` can instead accept `source` with CDL text or serialized project JSON. A stale revision returns HTTP 409. The local server stores the shared project and proposal in `.ohmwork/workspace.json`. Use `OHMWORK_DATA_DIR` to choose another directory.

| Method and path | Input | Output |
| --- | --- | --- |
| `GET /api/catalog` | | Built-in pin definitions, units, defaults, and fidelity labels |
| `GET /api/workspace` | | Published project, revision, and pending proposal |
| `PUT /api/workspace` | `{ "project": {}, "revision": "…" }` | New workspace state |
| `POST /api/validate` | `{ "source": "…" }` | Validated project and canonical CDL |
| `POST /api/simulate` | Optional `project` or `source`, `options` with `mode`, `duration`, `step`, `from`, `to`, or `samples` | Nets, sample frames, readings, and diagnostics |
| `POST /api/export` | `format` set to `cdl`, `bom`, or `spice`. Optional `project` or `source`. | Text export in `content` |
| `GET /api/proposal` | | Pending proposal or `null` |
| `POST /api/proposal` | `{ "title": "…", "revision": "…", "project": {} }` | Proposal with diff and review ID |
| `DELETE /api/proposal` | `{ "id": "…", "accept": true }` | Resolves the proposal and returns the workspace. Set `accept` to `false` to dismiss it. |

The built-in natural-language helper matches LED blink, RC filter, and ripple counter designs to starter templates. For arbitrary natural-language designs, use an external assistant with the project format and API.

### MCP over stdio

Configure an MCP client with `node` and an absolute path to `tools/mcp.mjs`. This configuration uses the current workspace path.

```json
{
  "mcpServers": {
    "ohmwork": {
      "command": "node",
      "args": ["D:/code/PCBtoto/tools/mcp.mjs"],
      "env": { "OHMWORK_URL": "http://127.0.0.1:4173" }
    }
  }
}
```

Tools include `list_components`, `get_template`, `validate_circuit`, `simulate_circuit`, `read_workspace`, and `propose_circuit`. The first four work offline when the simulation tool receives its own circuit. Workspace and proposal tools require the running studio server.

## PCB workflow

Open **PCB Layout** to lay out footprints from the shared netlist. Select a footprint to move or rotate it. Design rule results link to parts that still need an assignment. Source symbols with header footprints represent connections to external sources.

The **Wire** tool routes traces between pads on the same net. Switch layers using the cable-layer control. Use **Auto-route** to try direct and orthogonal paths on either side. Click empty board space to access board dimensions and mounting holes. The **3D preview** shows an approximate assembly that rotates when dragged.

Before exporting the Gerber ZIP, the app checks routing completeness, trace and pad clearance, board edges, mounting holes, and footprint assignment. The archive includes front and back copper and solder mask, the edge outline, and plated drill data. Non-plated drill data is included when mounting holes are present. Use an independent Gerber viewer and the fabricator's rules to verify geometry, drill registration, and footprint dimensions before manufacture.

## Model fidelity and limits

| Area | Current scope |
| --- | --- |
| Electrical models | Resistors, capacitors, inductors, potentiometers, switches, voltage and pulse sources, and idealized measurement instruments. Transients use backward Euler. AC analysis linearizes around the DC operating point. |
| Approximate models | Piecewise-linear diodes and LEDs, threshold MOSFETs and relay contacts, a resistive DC motor, and simplified mixed-signal logic with fixed thresholds and output resistance. The solver uses sampled timesteps. Choose a sample interval fine enough for your signals. |
| Layout-only models | MCU boards, NE555, LM358, 7805, BJT, transformer, and several displays or input peripherals expose terminals for drawings and netlists. Board symbols may omit secondary headers or duplicate power pins. Layout-only models have no electrical behavior in the local solver. The inspector identifies each model's fidelity. |
| Firmware and debug | Source editing, completion, search, and physical serial monitoring are available. Firmware compilation, emulation, breakpoints, simulated serial, and GPIO-driven circuit simulation are unimplemented. |
| Playback | Playback steps through a calculated result. Changing a switch, button, or electrical property recalculates the sequence using the new state. It does not retain a chronological event log of previous switch states. |
| Exports | SPICE export includes supported primitives and model approximations, with comments for omitted components. The built-in simulator is independent of SPICE. KiCad import and export are unimplemented. |
| PCB | Two-layer routing, built-in through-hole footprints, limited DRC, and preview geometry. Vias, copper pours, SMD footprint libraries, silkscreen artwork, and full manufacturing-rule coverage are unimplemented. |
| Extensions | Projects can import layout-only or two-pin resistive component definitions and use CDL modules. A general plugin runtime and third-party SPICE model imports are unimplemented. |

Run `npm test` to check netlist round-trips, model behavior, numerical results, the ripple counter, and PCB export checks.
#   P C B t o t o  
 