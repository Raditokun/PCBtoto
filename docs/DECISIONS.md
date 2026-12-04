# Architectural decisions

Dates identify when each decision was recorded or verified. Use the linked milestone designs for implementation detail.

## ADR-001 · 2026-12-02 · Share a local circuit model

Separate editor, agent, and simulator models would require translating pin identities and connectivity on every edit. Use one version 1 project, one CDL parser, and one electrical net builder across the browser, Node, and agent tools. JavaScript ES modules run locally with no required package dependencies. Schematic and PCB views have their own geometry fields on the shared project. Catalog model fidelity remains explicit. [Architecture](ARCHITECTURE.md) · [Model guide](component-models.md)

## ADR-002 · 2026-12-02 · Bound placement and routing work

Interactive layout search must finish predictably across a wide range of circuits. Reuse the net graph, geometry, and routing code for deterministic candidate ordering, finite work limits, and cooperative cancellation. Try simple wire paths before bounded A* and compare candidates under normalized score and regression thresholds. Keep the best verified layout within scope. Time limits can change the search depth reached on another machine. [Auto Clean V2.1](auto-clean-v21-benchmark.md) · [Coordinated V3.3 placement](auto-clean-v33-design.md)

## ADR-003 · 2026-12-02 · Verify physical copper independently of labels

Matching schematic labels can conceal a missing jumper, and a visually plausible footprint can short unrelated terminals. V4.0 verifies named pin partitions, metadata, and exact seats with labels suppressed during copper extraction. The physical comparison separately preserves existing locks, anchors, and legal placement during optimization. This adds validation work and requires keeping junction and port access maps with generated layouts. The voltage-divider rejection in V4.3 demonstrates why both checks matter. [V4.0 design](auto-clean-v40-design.md) · [V4.3 rejected proposals](breadboard-generation-v43.md#selection-and-rejected-proposals)

## ADR-004 · 2026-12-02 · Make cleanup opt-in and keep generation separate

Loading old projects and calling the V4.2 API must keep working. Generation takes an explicit single-board selection, supports only verified catalog geometry, and derives a new project while preserving the logical source. Opt-in cleanup reuses V3.3 within its remaining budget. It retains the generated fallback when a proposal is rejected or search runs out, and explicit cancellation returns no project. Using independent cleanup and generation stages also provides an exact Generate Only compatibility baseline. [Generation design](breadboard-generation-v42-design.md) · [Cleanup design](breadboard-generation-v43-design.md)

## ADR-005 · 2026-11-28 · Require approval for local agent edits

Loopback alone cannot separate users or trusted processes on a shared computer. The workspace uses separate owner and agent tokens, revision-checked proposals, and owner approval for published changes. HTTP payload processing uses bounded workers. The workspace belongs to the local installation. [Remediation record](../security-reports/remediation/README.md) · [Workspace setup](../README.md#send-a-change-to-the-editor)

## ADR-006 · 2026-12-02 · Store development handoffs in Git

People and agents switch devices and sessions. Keep branch-independent startup instructions in `AGENTS.md`, current status in `CURRENT_STATE.md`, and continuation steps in `HANDOFF.md`. Keep decision rationale, historical releases, verified metrics, and ongoing issues in their dedicated documents. Git transfers this context. Browser projects and private environment settings use separate storage and transfer paths. [Session guide](../AGENTS.md) · [Handoff](HANDOFF.md)

## ADR-007 · 2026-12-02 · Store breadboard derivation alongside the editable project

Use a separate browser library record for each applied generated layout. Store an optional versioned `breadboardDerivation` alongside the circuit and bundle it in Project JSON. Preserve the logical CDL, source record ID and SHA-256 revision, selected settings, protected junctions, and external port holes. Run independent verification at reopen and after requested rechecks. Keep verification status in memory and track changes to the source relationship separately. The normal circuit model, simulation, and history continue to operate on the editable layout. [Storage and worker design](breadboard-generation-v44-design.md)

## ADR-008 · 2026-12-02 · Use package coordinates for regulator seating

Use the catalog leads and a package body envelope for the physical TO-220 regulators. The three leads must seat in a row on separate terminal strips, with clearance for nearby components, jumper sockets, and access holes. The `regulator` alias retains its existing schematic coordinates for older projects. Preflight directs the user to the physical catalog part and leaves source edits under user control. [Footprint rules](../core/breadboard-footprints.mjs) · [Regression tests](../test/breadboard-generation-v42.test.mjs)

## ADR-009 · 2026-12-02 · Derive assembly plans from verified physical layouts

Use the existing circuit model for assembly geometry and the logical source as evidence of intended connectivity. Keep a versioned list of operations with stable physical targets and explicit prerequisites. Check the plan independently of its ordering heuristic and replay its installation effects through the electrical engine. Start with the single-board scope covered by V4.0 and require a declared unpowered or low-energy DC envelope. Add other board types as their physical assembly checks become available. [Assembly planning design](build-assistant-v450.md)

## ADR-010 · 2026-12-04 · Derive Boolean reports from shared logic models

Use project connectivity and the simulation kernels to evaluate selected logic outputs. Trace individual channels and preserve the distinction between the modeled result, a user-declared don't-care, and an exact structural or canonical expression. Check extracted structural equations independently for every binary row. Treat timing and state transitions as separate later stages. [Stage 1 design and scope](logic-analyzer-stage1.md)

## ADR-011 · 2026-12-04 · Add bounded exact minimization to the evaluated report

Keep minimization opt-in. Use Quine–McCluskey to enumerate prime implicants, then find a cover that minimizes terms and, among those covers, literals. Keep don't-care masks separate from the modeled rows. Check the emitted maps, groups, and equations independently. Publish exactness only after the cover search completes within the aggregate request limits. [Stage 2 design and evidence](logic-analyzer-stage2.md)

## ADR-012 · 2026-12-04 · Sample synchronous storage atomically

Reuse the topological settling plan and simulator D/JK characteristic updates. Sample every excitation input from one present-state snapshot, then commit all next bits and settle the outputs. Keep reachability conditional on an explicit initialization and keep asynchronous events separate from clocked transitions. Verify the graph and any jointly minimized excitation equations against the modeled rows. [Stage 3 design and evidence](logic-analyzer-stage3.md)
