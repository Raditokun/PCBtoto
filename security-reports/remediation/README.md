# Security remediation

**28 November 2026** · Applied after approval

| Finding | Change |
| --- | --- |
| SAST-01 · PCB markup injection | PCB placement normalization copies supported fields and pad dimensions only. Geometry retains the canonical project component, and the SVG renderer escapes its ID. [Validation](../../core/project.mjs) · [Geometry](../../core/pcb.mjs) · [SVG rendering](../../web/drawing.mjs) |
| SAST-02 · Shared workspace access | The loopback API requires a bearer token for project operations. The owner token can publish and resolve proposals. The agent token can read published projects, analyze them, and submit proposals. The browser consumes the private owner link and removes the credential from the address bar. Generated tokens rotate on restart. [Server](../../tools/server.mjs) · [Credentials](../../tools/access.mjs) · [Setup](../../README.md#send-a-change-to-the-editor) |
| SAST-03 · Spreadsheet formula injection | The CSV serializer escapes text that spreadsheet software could interpret as a formula. Signed numeric simulation values keep their numeric representation. [CSV serializer](../../core/exports.mjs) |
| SAST-04 · CDL expansion | The parser tracks cumulative instructions, substituted text, and emitted record counts. Browser edits and imports use a cancellable parser worker. The loopback API parses and processes submissions with concurrency, memory, and time limits. [CDL parser](../../core/project.mjs) · [Browser worker](../../web/project-worker.mjs) · [Server worker](../../tools/node-workspace-worker.mjs) |
| SAST-05 · Synchronous KiCad export | The exporter serializes zone contours and net references directly. Copper fill uses a bounded work estimate, and DRC reports zones that exceed the limit before Gerber export. HTTP export runs in the bounded workspace worker. [KiCad export](../../core/kicad.mjs) · [Copper fill](../../core/copper.mjs) · [DRC](../../core/pcb.mjs) |
| SAST-06 · Editor and SPICE regex processing | Editor lexing advances through whole tokens and uses a plain-text fallback for large documents. SPICE numeric forms have separate digit runs, and parameter scanning starts at word boundaries. [Editor](../../web/editor.mjs) · [SPICE parsing](../../core/spice-model.mjs) |
| CVE-2026-21717 · Node.js runtime | WinGet upgraded the machine-wide Node.js installation from 24.11.1 to 24.22.3. Project setup and server startup now require a patched Node.js 24 or 26 LTS release. [Installed runtime](runtime.txt) · [Node.js advisory](https://nodejs.org/en/blog/vulnerability/march-2026-security-releases) |

## Verification

- All 33 tests passed on the updated system runtime, including unauthenticated and agent-role rejection, owner proposal resolution, CLI and MCP workspace reads, PCB placement normalization, CSV output, and the CDL work limit. [Test output](npm-test.txt)
- Browser smoke tests covered local editing, private-link pairing, worker-based CDL parsing, and publishing the edited circuit with owner access. [Editor check](browser-smoke.txt) · [Owner check](browser-owner-smoke.txt)
- Gitleaks found zero matches in the updated working tree. OSV-Scanner and npm audit found no third-party dependencies to match against advisories. The npm lockfile was generated only in the scan snapshot. [Gitleaks](gitleaks-working-tree.json) · [OSV-Scanner](osv-source.json) · [npm audit](npm-audit.json)
- ESLint Security completed and retained heuristic warnings for dynamic lookups, comparisons, filesystem arguments, and regex shapes. The raw output and counts are included. [ESLint output](eslint-security.json) · [Rule counts](eslint-rule-counts.json) · [Scanner exit codes](scanner-exits.txt)
