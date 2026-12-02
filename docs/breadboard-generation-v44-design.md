# V4.4 editor integration design

The editor will expose the V4.3 generator from the project menu and Circuit code. A pending CDL draft is the requested source, including positionless CDL that the normal editor cannot apply. Otherwise the current committed project is the source. The worker checks that source as supplied, including existing conductive contacts and incompatible packages.

## Derived project storage

Apply will open a new entry in the existing local project library. That entry stores the editable physical project and a separate derivation record with the original logical CDL, source entry ID and revision, selected board and optimization settings, junction map, and port holes. This record travels in an optional Project JSON property and is kept outside the active circuit sent to simulation or Auto Clean. CDL remains usable for the physical circuit. Project JSON is the portable format for both the circuit and its derivation.

The editor keeps verification status in memory. Opening a saved derived circuit or importing its JSON schedules independent verification in a temporary worker. Manual edits and undo/redo invalidate the displayed result until the current board is verified again. Editing the original source marks the relationship independently of the check against the preserved source snapshot. A stale source relationship never regenerates or replaces an edited board. Project creation follows the library's existing history boundary, and subsequent physical edits use its normal undo/redo stack.

## Worker and preview

One disposable worker handles each preflight, generation, or reopen verification request. The controller owns the timeout and identifies the current request. Closing the dialog, changing input, restarting, or leaving the page releases the worker and ignores late messages. Progress uses the generator's phase callbacks. The source entry, committed project, and draft are checked again before preview and Apply.

Preflight reuses the logical footprint and capacity checks before entering placement. It presents necessary limits and lets the user select a specific board. The form defaults to Optimize Wires and Readable, with Balanced when Full cleanup is selected. The core API retains its Generate Only default.

Preview renders only the verified result using the existing SVG drawing code. The metric table uses the optimizer's existing generated-baseline metrics when available, so the editor need not retain a second board. Access markers and an accompanying list identify external ports and junctions. The worker also reports electrical warnings and the chosen cleanup result, including a valid generated fallback.

Implementation will reuse the existing project library and dialogs in `web/app.mjs`, add a dedicated generation worker and its UI helpers, and share the generator's terminal-strip preflight calculation. The V4.3 search, routing, and validators remain the authorities.
