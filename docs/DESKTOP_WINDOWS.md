# Ohmwork Circuit Studio for Windows

The x64 Windows package uses Tauri 2 and Microsoft's WebView2 runtime. The desktop application packages the same `web/` and `core/` modules that the browser server serves. Simulation, Auto Clean, application-level PCB editing, and breadboard generation run in the existing JavaScript code. Rust handles the window, native dialogs, project storage, and optional workspace process.

## Architecture

Tauri serves the editor at a fixed local HTTPS origin from bundled assets. This avoids a Node process or HTTP listener at ordinary desktop startup and keeps the secure-context APIs used by the editor available where WebView2 implements them. The Windows host uses Tauri's bundled asset protocol with a self-only worker policy. Native commands accept the main bundled editor origin.

An always-on Node sidecar would preserve the current HTTP origin behavior but add a process, a listening port, and a startup dependency to every session. The chosen design starts the bundled Node runtime from **Agent → Start local service**. The existing server selects a free loopback port and keeps separate owner and agent tokens. Native IPC forwards only the editor's allowlisted workspace operations. The owner token stays in the native process. The application passes the agent URL, token, and packaged MCP command through **Copy agent instructions**. The server keeps its existing origin and role checks. It shuts down when the parent pipe closes. The native host waits briefly for shutdown and terminates the child if it is still running.

The optional workspace, desktop project library, and window settings live in the current Windows user's application data. The project library is written by atomic replacement and the window waits for queued writes on ordinary close. The installer directory contains only program files.

## Installation and browser migration

Use the x64 `-setup.exe` to install per user. The installer creates shortcuts for the app. The window title shows the version. **Windows Settings → Apps → Installed apps** provides uninstall. User data is separate from the installed files. Windows Defender SmartScreen can warn about an unsigned local build. Windows with WebView2 already installed can install and run offline. If WebView2 is missing, the bundled bootstrapper needs Internet access for the initial runtime install. [Tauri Windows installer guide](https://v2.tauri.app/distribute/windows-installer/)

For each browser project, open **Export → Project JSON** in the browser. Then use **Projects → Import JSON, CDL, or PCB file** in the desktop app. Project JSON preserves the breadboard source and access mappings. The desktop app checks them again when opening the imported project. Keep the browser copy until you have confirmed the desktop copy. The migration reads the files you choose. It does not need browser profile access.

## Build and test

On the build machine, install a supported Node release, the Microsoft C++ build tools for x64 and a Windows SDK, and Rust with the MSVC target. The desktop toolchain file pins Rust. WebView2 is needed on the test machine. Installed users need only the application and its Windows WebView2 runtime. [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) · [Node baseline](TESTING.md#setup-on-a-new-computer)

```powershell
npm start           # Browser development server
npm test            # Shared JavaScript, browser-service, CLI, and MCP tests
npm ci              # Desktop CLI and pinned Windows Node runtime
npm run desktop:dev # Local native development window
npm run desktop:exe # x64 release executable and companion resource files
npm run desktop:build # x64 NSIS setup executable
```

Cargo and npm lockfiles pin dependencies, including the Node runtime used by the optional service. The build stages editor assets and Node modules from the shared source. Release artifacts normally appear under `src-tauri/target/x86_64-pc-windows-msvc/release/`, with setup in `bundle/nsis/`. Generated resources and binaries are ignored by Git. Keep companion `service/` files with a direct distribution of the executable.

## Serial access

The editor uses browser Web Serial when the platform exposes it. Check the **Serial** panel in your WebView2 build. If it is unavailable, use the browser build in a browser supporting Web Serial. A future desktop alternative could expose only selected COM-port enumeration, baud selection, and serial reading behind a native device picker. [Microsoft WebView2 browser features](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/browser-features)
