# V4.5.0 Assembly planning design

The Build Assistant derives a plan from an existing physical layout and its intended circuit. The versioned plan is a plain JavaScript object that can round-trip through JSON. Its operations reference existing project IDs and hole addresses. The project stays the source of geometry and connectivity for the renderer and the electrical engine.

## Layout eligibility

| Representation | Evidence available today | V4.5.0 eligibility |
| --- | --- | --- |
| One modern solderless board | Exact catalog lead seating, placements, wire sockets, rail segmentation, and independent copper equivalence with port and junction access checks. | Supported on one `bb170`, `bb400`, or `bb830` with a separate logical source. This covers derived layouts and hand-authored layouts that pass the same validator. |
| Legacy or multiple solderless boards | Existing editor geometry and net extraction. The strict source-to-layout validator covers one explicit modern board. | Deferred. |
| Isolated-pad perfboard | Hole locations, isolated pads, and explicit connections. The seating validator does not certify solder joints or wire attachments on this material. | Deferred to V4.5.2. |
| Stripboard | Hole locations, row segmentation, and recorded cuts. The model defines a cut as a boundary before the indicated column. Cut accessibility and independent assembly validation still need work. | Deferred to V4.5.2. |
| Manufactured PCB | PCB geometry describes pads, trace layers, vias, pours, and drills. It can synthesize display positions for parts without explicit placements. | Deferred to V4.5.2. Require explicit through-hole placements and independently checked copper before generating instructions. |
| Schematic or free placement | Logical nets or drawing positions. | Ineligible. Exact operations require physical locations. |

## Planning and validation

- Revalidate the physical project against its logical source using V4.0. Check stored port and junction mappings when supplied. When port mappings are absent, use V4.0 to find and verify real access holes.
- Require a declared unpowered build or a low-energy current-limited DC envelope. The initial policy caps the greatest potential difference between any two external terminals at 24 V and combined available current at 100 mA. It rejects more than 1 J of aggregate modeled capacitive and inductive storage at the declared envelope, or at the policy ceilings for an unpowered build. These limits are product scope limits. The plan only covers unpowered assembly and inspection. The input declaration cannot establish equipment ratings or physical safety. Virtual sources and other unsupported packages fail footprint validation.
- Generate board preparation, component identification, orientation verification, insertion, jumper installation, unpowered inspection, and completion records. Every physical target resolves through the supplied project. Component records carry catalog package and values. Pin records carry stable terminal IDs and hole addresses. Keep alternative copper and solder effects out of the initial mode.
- Give each operation an ID and explicit prerequisites. Preparation precedes physical work. Identification and orientation precede insertion. Inspection depends on every insertion and jumper. Completion follows inspection. Configurable ordering preferences place jumper work and common low-profile axial packages early when the graph permits. Package family is a heuristic until verified heights are available.
- Validate an ordered plan independently of plan generation. Check its schema and unique coverage, compare each target and orientation against physical geometry and catalog data, and enforce mandatory prerequisites and their order. Rebuild the assembled project from installation effects and compare its copper terminal partitions with the verified board, with labels disabled on both sides. Completion records an expected virtual result.

## Consumers and subsequent stages

The core has no editor state, I/O, worker, or external services. Calls occur on demand. Plans store one operation list and stable references with no per-step project copies. V4.5.1 will add the Build Assistant action and guided solderless editor view. V4.5.2 will introduce supported soldering modes incrementally, including underside visualization with stable pad identities. V4.5.3 will add persisted progress, stale-plan handling in the library, reported measurements, the preparation checklist, and optional print. The full project and original design remain owned by the existing editor. Performance of highlighting, camera controls, and step navigation becomes measurable when the guided view exists.

## Core API

`createAssemblyPlan(project, options)` returns `{ valid, issues, plan, connectivity }` on success and `{ valid: false, issues }` on rejection. Pass the logical CDL or project as `source`. Use `junctions` for protected junction mappings and `portHoles` for previously recorded port access. If `portHoles` is omitted, the validator finds and verifies available sockets. Supply `power: { kind: 'unpowered' }` or `power: { kind: 'current-limited-dc', maxVoltage, maxCurrentMa }`. Optional `rules.jumpersFirst` and `rules.lowProfileFirst` both default to true.

`validateAssemblyPlan(project, plan, options)` accepts the same current project and options and returns a validation result without generating a replacement. It rejects changed board geometry, access, or declarations in the plan and checks each operation against the current physical and logical projects. The reported terminal count includes unused board holes. The net count describes direct connections and includes isolated terminals. Keep the source and layout with a saved plan because the layout resolves exact positions and the logical source establishes intended connectivity.

```js
import { createAssemblyPlan, validateAssemblyPlan } from './core/assembly-plan.mjs';

const options = {
  source: logicalCDL,
  junctions: generationResult.junctions,
  portHoles: generationResult.portHoles,
  power: { kind: 'current-limited-dc', maxVoltage: 5, maxCurrentMa: 50 }
};
const result = createAssemblyPlan(generationResult.project, options);
if (result.valid) {
  const checked = validateAssemblyPlan(generationResult.project, result.plan, options);
  console.log(checked.connectivity);
}
```

## Verification and runtime

The automated cases cover catalog lead and polarity identity, rotated boards, split supply access, deterministic ordering, JSON round-trips, and plan tampering. They reject absent physical jumpers even with matching net labels and reject copper shorts between intended nets. They also exercise rejection of layouts with perfboard solder links, stripboard cuts, and existing manufactured PCB traces. Headless Chromium 158 imported the core module from the running editor, created a nine-step plan, validated it after JSON round-trip, and rejected the plan when a step was removed. The Windows x64 0.1.0 release and NSIS installer built with the module staged in both the frontend and service resources. Archive inspection confirmed the matching x64 executable and assembly module, along with the uninstaller. Runtime verification in installed WebView2 remains open.

All 212 automated tests passed. The V4.0 replay matched all 32 stored mapping decisions, diagnostics, and geometry. The V4.3 split-supply timer and shift-register replay matched the stored status, diagnostics, search, and geometry in all five modes. [Compatibility baselines](TESTING.md#compatibility-baselines)

The [benchmark](../benchmarks/assembly/run.mjs) ran 15 warm-ups and 120 measured calls per operation on Windows x64 and Node 24.22.3 with an AMD Ryzen 5 7535HS. Each create or validate call includes the independently checked source-to-board comparison and assembly replay.

| Fixture | Operations | Plan bytes | Create median / p95 | Validate median / p95 |
| --- | ---: | ---: | ---: | ---: |
| Interconnected ICs on bb170 | 12 | 4,058 | 2.14 / 4.36 ms | 1.70 / 4.10 ms |
| Counter and LEDs on bb400 | 42 | 9,568 | 3.47 / 13.02 ms | 3.33 / 12.59 ms |
| Timer and shift register on split bb830 | 33 | 8,312 | 6.11 / 17.94 ms | 5.66 / 16.97 ms |

The slowest create call was 24.09 ms. Whole-process RSS sampled between calls peaked at 351.52 MiB during the continuous repeated workload. The largest sampled heap growth was 186.95 MiB and the largest post-GC retained increase was 0.44 MiB. These samples include Node, the fixture corpus, and transient validation work. Browser and desktop UI responsiveness can be measured once the guided view exists.
