# Application architecture

## Shared project, connectivity, and analysis

The browser, CLI, and local workspace tools operate on the same version 1 project. It stores component IDs, types, properties and physical poses, explicit wires, board declarations, junctions, labels, groups, ports, probes, assertions, stimuli, simulation settings, firmware files, and custom definitions. Schematic positions and route overlays live in `schematic` and `schematicRoutes`. PCB placement and copper live in `pcb`. [Project schema and validation](../core/project.mjs)

`parseCDL` expands modules and parameters under work limits, interprets engineering units, and validates the project. `validateProject` fills defaults and resolves numbered lead aliases to named pins. `toCDL` writes the source and supported metadata. Generation opts into logical parsing. The editor also opts in and assigns display positions to coordinate-free logical sources when importing or applying CDL. Legacy positioned CDL keeps its default board semantics, and the logical validator rejects sources that already depend on breadboard contacts. `readProjectFile` dispatches JSON, CDL, KiCad PCB, and EAGLE XML imports. [CDL and project tools](../core/project.mjs) · [Format dispatch](../core/project-file.mjs)

`buildNets` groups explicit wire endpoints, junctions, named labels, conductive strips, seated leads, and permanent catalog terminal links. It identifies the ground reference and keeps disconnected pins in their own partitions. Switch state and active device behavior are handled by simulation. A drawn wire crossing leaves electrical connectivity unchanged. `schematicLinks` projects those nets into a drawing, and PCB geometry uses the nets to determine pad membership. [Net extraction](../core/project.mjs) · [Schematic projection and manual routing](../core/layout.mjs) · [PCB geometry and routing](../core/pcb.mjs)

The simulator shares the netlist with ERC. It supports transient analysis with backward Euler, DC operating points, and AC sweeps linearized around DC bias. Catalog models define electrical and timing behavior with explicit fidelity levels. The report includes probes, diagnostics, and digital events where supported. [Simulation](../core/simulate.mjs) · [ERC](../core/erc.mjs) · [Model scope](component-models.md)

## Digital Logic Analyzer

Stage 1 follows output fan-in using the project net graph and per-output catalog dependencies. It identifies external inputs, checked rails, drivers, combinational cycles, and stateful branches. Table evaluation shares the ideal gate and static chip functions used by the simulator. A separate evaluator compares structural Boolean equations against every binary row, and canonical SOP and POS are checked by row index. The report models static logic and carries its assumptions and diagnostics. The core runs on demand through the CLI or a one-shot browser worker. [Analyzer](../core/logic-analyzer.mjs) · [Stage 1 scope, limits, and API](logic-analyzer-stage1.md)

Stage 2 consumes the immutable Stage 1 truth table and adds an optional minimization section to version 1 reports. Quine–McCluskey and a bounded prime-implicant cover search produce the selected groups. Independent checks derive Gray-code addresses and cube coverage from emitted records, then evaluate the emitted Boolean literals against every required row. The CLI and worker apply one aggregate Stage 2 budget per request. [Minimizer](../core/boolean-minimization.mjs) · [Independent checker](../core/boolean-verification.mjs) · [Stage 2 design](logic-analyzer-stage2.md)

Stage 3 uses the Stage 1 net plan to settle a seeded present state, sample excitation signals, and settle the post-edge state. The shared D/JK update also serves transient simulation. Separate characteristic equations and graph checks verify the rows, diagram, and reachability. Stage 2 minimizes the next-state and theoretical excitation functions in one request, then the sequential analyzer checks the resulting excitation inputs together. [Sequential analyzer](../core/sequential-analysis.mjs) · [State graph](../core/state-graph.mjs) · [Stage 3 scope](logic-analyzer-stage3.md)

## Catalog, physical layout, and routing

Catalog definitions provide named and numbered pins, offsets, properties, and package information. `boardIndex` maps board-local geometry into placed holes and strips, including rail splits and stripboard cuts. `breadboardFootprint` and `footprintIssue` define which catalog packages can seat and how they may rotate. DIP packages require lead rows on opposite sides of the center gap. TO-220 regulators require three inline leads on separate terminal strips and keep the holes under the package body clear. [Catalog](../core/catalog.mjs) · [Board geometry](../core/prototyping.mjs) · [Footprint rules](../core/breadboard-footprints.mjs)

Two independent checks serve different stages. `validatePhysicalPlacement` compares a physical candidate against the original, including locks, fixed anchors, allowed jumper changes, and newly invalid seats or collisions. `validateLogicalBreadboard` compares a logical source against a complete physical candidate. It checks exact package seating, lead identity, complete terminal partitions including singletons, and preserved metadata. This latter check rebuilds copper connectivity with net labels suppressed. It can additionally verify access holes or rebuild port access on the same physical net. [Physical comparison](../core/physical-placement.mjs) · [Logical comparison](../core/logical-breadboard.mjs) · [Access checks](../core/breadboard-access.mjs)

The editor's fast arrangement and jumper commands use `layout.mjs`. Auto Clean ranks candidates with shared presets, normalized geometry metrics, and regression limits. The wire router tests short paths and uses bounded obstacle-aware A* for alternatives. V3.3 adds individual moves, jumper reconstruction, swaps, and coordinated groups for supported seated parts. PCB trace routing is a separate two-layer workflow in `pcb.mjs`. [Auto Clean engine](../core/auto-clean.mjs) · [Physical optimization](../core/breadboard-auto-clean.mjs) · [Coordinated proposals](../core/breadboard-coordination.mjs) · [Preset and threshold definitions](../core/auto-clean-objectives.mjs)

## Automatic breadboard generation

`generateBreadboard(source, options)` accepts one explicitly selected `bb170`, `bb400`, or `bb830`. It normalizes the logical source, checks footprint and capacity eligibility, searches exact catalog seats using strip ownership and occupancy, and uses available sockets to connect remaining conductive groups. It resolves metadata and checks the result with V4.0. The resulting project has its own `junctions` and `portHoles` maps in the API result. Keep those maps with the project when independent access validation is required after reopening.

```mermaid
flowchart LR
    Source["Schematic project or logical CDL"] --> Prepare["Normalize and preflight"]
    Prepare --> Generate["Place packages and connect strips"]
    Generate --> Check["V4.0 copper and seating check"]
    Check --> Base["Verified generated baseline"]
    Base --> Cleanup["Optional V3.3 cleanup"]
    Cleanup --> Final["Physical, copper, and access checks"]
    Base --> Result["Return verified project and maps"]
    Final --> Result
```

V4.3 runs cleanup within the generation deadline and keeps the verified baseline available. A Full candidate can be followed by Wires Only when its result fails validation or regression limits. Protected junctions keep their original holes. A component-pin port may be moved to a verified free hole on the same copper net. Explicit cancellation discards every candidate. [Generator](../core/breadboard-generation.mjs) · [Socket and jumper construction](../core/breadboard-connections.mjs) · [Cleanup adapter](../core/generated-breadboard-cleanup.mjs) · [API and limits](breadboard-generation-v43.md)

## Assembly planning

V4.5.0 runs on demand on one verified modern solderless board. It reuses V4.0 to check a physical project against separately supplied logical intent and to verify port and junction access. The planner emits a versioned list of operations with dependencies and existing component, named terminal, hole, and wire IDs. The plan validator checks coverage, target identity, and prerequisites, then replays installation effects through `buildNets` with labels suppressed. The result describes expected direct connectivity. The original project stays in the normal editor and persistence model. [Assembly core](../core/assembly-plan.mjs) · [Eligibility and API](build-assistant-v450.md)

## Editor, workers, and storage

`web/app.mjs` owns the active project, applied CDL, draft, selection, and view. `setProject` validates a committed edit, updates a bounded undo/redo history of project and source snapshots, rebuilds topology and ERC, persists the library, and updates simulation. Undo and redo restore snapshots through the same function. The browser library uses `localStorage` scoped to its browser profile and origin. The owner pairing token lives separately in session storage. [Editor state and history](../web/app.mjs)

Simulation uses a reusable browser worker. Parsing and Auto Clean use temporary workers with bounded requests. Auto Clean checks that its base project and view still match, and Apply records one history change. [Simulation worker](../web/sim-worker.mjs) · [Parser worker](../web/project-worker.mjs) · [Auto Clean worker](../web/auto-clean-worker.mjs)

Generate Breadboard sends the current CDL draft or committed circuit through a single temporary worker per preflight, generation, or reopen verification. It waits for strict electrical, physical, and access validation before preview. A cancelled or superseded worker is terminated and its response is ignored. Apply uses the existing project creation boundary. The library entry and optional Project JSON property `breadboardDerivation` carry the source snapshot, source revision, settings, and maps alongside the physical circuit. Reopen revalidates these maps, and a physical edit clears the prior verification. [Editor design](breadboard-generation-v44-design.md) · [Generation worker](../web/breadboard-generation-worker.mjs) · [Storage decision](DECISIONS.md#adr-007--2026-12-02--store-breadboard-derivation-alongside-the-editable-project)

The Node server listens on loopback and loads the separate published workspace and pending proposal from `.ohmwork/workspace.json` by default. It gives owners publish and proposal-resolution rights and allows agents to submit revision-checked proposals. Heavy workspace requests use temporary Node workers with resource and time limits. The CLI can also validate, simulate, and export a file without the server. [Server](../tools/server.mjs) · [Workspace worker](../tools/node-workspace-worker.mjs) · [CLI and MCP](../README.md#command-line-and-agent-access)
