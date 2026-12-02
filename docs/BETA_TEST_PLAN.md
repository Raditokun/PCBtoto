# Beta test plan

Beta validates the supported development workflow from circuit intent through physical layout and saved project. The baseline is V4.4 and the committed TO-220 increment. V5 PCB placement and routing and broader component compatibility follow Beta.

## Corpus and controls

Use 30 original, coordinate-free exercises, with five each for resistive networks, reactive circuits, diodes and transistors, op-amps, timers and oscillators, and digital logic. In each group the first three cases are available for debugging and the last two are the final holdout. Freeze each circuit, its drive, and its analytical acceptance ranges before running the corpus. The same physical source goes into each generation mode. Log any circuit correction and keep its first result. Use fixtures outside the holdout to investigate product failures.

The simulation harness adds external sources to a copy at named input ports. The physical fixture keeps those interfaces as accessible sockets. Keep the simulation oracle independent of physical equivalence. Use voltage and current calculations, ideal RLC response, device behavior and truth tables. Device models, sample resolution, and circuit loading determine the tolerance. Log failing readings and model limitations separately.

For known feasibility, build a sparse 830-tie-point reference from fixed seating rules and explicit copper jumpers, without calling the generator. Apply independent physical, connectivity, and access validation to the reference. The resulting case denominator applies to the 830 board only. Smaller-board results are reported separately, including proven capacity failures and bounded-search failures. Measure Generate Only, Optimize Wires, and Full Balanced on 170 without rails and on 400 and 830 with both continuous and split rails. Reopen successful layouts before evaluating seating, copper, and access. Verify source integrity even after a failed search.

## Editor and performance

Use Chromium to import positionless CDL, run driven simulations, generate and apply verified boards, switch projects, and reopen or transfer Project JSON to a separate browser store. Reuse the editor regression for cancellation, changes, undo and redo, verification invalidation, and Auto Clean. Include a small and a larger circuit in repeated generation and cancellation runs. Record worker lifetimes, idle and active renderer metrics, long tasks, latency, and resource samples after close and reopen. Capture browser and Node memory separately. Attribute results to the workloads and record measurement limits.

The fixture intent is the input to the CDL authoring exercise. Check parts, polarity, connections, and expected behavior before counting generator or simulator defects. Record how an agent can find the grammar, package pin names, and external testbench instructions from a clean checkout.

## Exit criteria

- Evaluate all 30 circuits. At least 95% of the independently verified known-feasible cases must generate on a board with a matching reference. Report results by mode, board, and cohort.
- The automated test suite and compatibility replays must pass. Every successful layout must independently verify. Exit with zero known false successes and no unresolved critical or high-severity issues in supported primary workflows. Classify unsafe mappings, incorrect electrical results, and project loss as critical. Classify broken supported workflows, crashes, and reproducible failures in supported circuits as high. Track usability, geometry and performance problems as medium, minor cosmetic issues as low, and out-of-scope features as deferred.
- Representative simulation readings meet the documented tolerances. Project persistence and export work. Generation leaves zero idle workers, and any confirmed unbounded resource leak is resolved.
- Five generated circuits are assembled and measured by people and at least three people complete the workflow. Keep both gates pending until the owner supplies observations.
