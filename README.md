# PS3Recomp PPU → WebAssembly Conformance

<p align="center">
  <strong>An isolated compatibility test bench for the PS3Recomp PowerPC (PPU) lifter.</strong><br/>
  Native conformance first. Emscripten compilation second. Evidence at every stage.
</p>

<p align="center">
  <a href="https://github.com/medi-pok/ps3recomp-ppu-wasm-conformance/actions/workflows/ppu-wasm-conformance.yml">
    <img alt="PPU native and Emscripten conformance" src="https://github.com/medi-pok/ps3recomp-ppu-wasm-conformance/actions/workflows/ppu-wasm-conformance.yml/badge.svg?branch=research%2Fppu-wasm-conformance"/>
  </a>
  <img alt="WebAssembly" src="https://img.shields.io/badge/target-WebAssembly-654FF0?logo=webassembly&logoColor=white"/>
  <img alt="Emscripten" src="https://img.shields.io/badge/toolchain-Emscripten-4.0.10-blue"/>
  <img alt="Research status" src="https://img.shields.io/badge/status-research-orange"/>
</p>

---

## What this repository answers

Can the **actual C++ emitted by the upstream PS3Recomp PPU lifter** pass its native conformance tests and then compile to WebAssembly with Emscripten?

This repository is a small, reproducible experiment. It does not claim that a PlayStation 3 game, full emulator, or browser runtime is working.

## Test pipeline

```mermaid
flowchart TD
    A["Pinned upstream PS3Recomp source"] --> B["Run PPU lifter tests with Clang"]
    B --> C{"Native suite passes?"}
    C -- "No" --> D["Inspect native test log"]
    C -- "Yes" --> E["Preserve generated PPU C++"]
    E --> F["Compile exact generated C++ with Emscripten"]
    F --> G{"WASM output produced?"}
    G -- "No" --> H["Inspect compiler diagnostics"]
    G -- "Yes" --> J["Execute module with Node WASI host"]
    J --> J2["Execute same module in Chrome Dedicated Worker"]
    J2 --> K{"Expected conformance summary and memory checks?"}
    K -- "No" --> L["Inspect runtime output / imports / memory"]
    K -- "Yes" --> I["Archive source, WASM and logs"]
    D --> I
    H --> I
    L --> I
```

### What the workflow does

1. Checks out this harness.
2. Checks out the upstream project at a fixed commit.
3. Installs the upstream Python test requirements and Clang.
4. Runs `tools/test_ppu_lift.py` with `CXX=clang++`.
5. Verifies and preserves the generated `scratch/ppu_conformance.cpp`.
6. Installs Emscripten 4.0.10 and compiles that exact generated source with unresolved-symbol errors enabled.
7. Executes the generated module under Node.js WASI preview1, providing the Emscripten indirect-call imports and WASI host functions.
8. Serves the same generated module to headless Chromium and executes it in a Dedicated Worker, keeping the UI thread available.
9. Applies COOP/COEP response headers and verifies Chromium cross-origin isolation and SharedArrayBuffer availability.
10. Audits the module imports against the seven expected imports and rejects unexpected imports.
11. Parses the actual WASM memory section, checks its declared minimum and maximum, grows the module's exported memory, verifies old-view detachment, and confirms that the declared maximum is enforced.
12. Requires the exact expected summary: `1533 checks passed, 0 FAILED, 0 skipped` in both runtimes.
13. Uploads logs and generated outputs as a GitHub Actions artifact, including when a later step fails.

## Pinned upstream input

| Component | Value |
|---|---|
| Project | [sp00nznet/ps3recomp](https://github.com/sp00nznet/ps3recomp) |
| Revision | `e85647a33ce5f9391788f0e3f52ab395a7fe6a89` |
| Native compiler | Clang / `clang++` |
| WebAssembly compiler | Emscripten `em++` 4.0.10 |
| CI runner | Ubuntu 24.04 |

The upstream revision is pinned deliberately so results are repeatable. Change it only after reviewing the upstream revision and recording the reason.

## Reading the result

```mermaid
flowchart LR
    A["Native PPU tests"] -->|Pass| B["Emscripten compile"]
    A -->|Fail| C["Native test failure"]
    B -->|Pass| D["Generated driver compiles to WASM"]
    B -->|Fail| E["Compiler / runtime incompatibility"]
```

| Outcome | What it establishes |
|---|---|
| Native suite fails | The upstream native test stage needs investigation; this is not a WASM verdict. |
| Native passes, Emscripten fails | The emitted code or its dependencies expose a WebAssembly toolchain incompatibility. |
| Native + compile pass | This generated conformance driver compiles to WASM with unresolved-symbol errors enabled. Runtime behavior remains unproven until the execution stage passes. |
| Node runtime stage passes | The generated driver executes under the configured Node WASI host and reports the expected conformance summary. |
| Chrome worker stage passes | The same generated driver executes in a Chromium Dedicated Worker using the repository's limited host adapter. The run audits imports, checks cross-origin isolation and SharedArrayBuffer availability, parses the module's declared memory limits, grows the module's own exported memory, and probes main-thread responsiveness while a worker is busy. A 60-second watchdog bounds the browser-worker run. This does not establish full WASI support, actual multithreaded PPU execution, or compatibility with other browsers. |

Inspect the run and its artifacts in [GitHub Actions](https://github.com/medi-pok/ps3recomp-ppu-wasm-conformance/actions).

## What this does **not** test

A successful compile is a narrow result, not a compatibility claim. This harness does not yet validate:

- Full PPU instruction-set coverage or complete title execution.
- SPU execution, local store, DMA, or scheduling.
- RSX graphics translation or browser rendering.
- PS3 system calls, HLE completeness, ELF loading, or full guest-memory behavior.
- Browser audio, input, actual shared-memory PPU threading, or performance. The Chrome check verifies cross-origin-isolation prerequisites, not a threaded PPU build.
- Full WASI support in browsers; browsers do not provide a built-in WASI Preview 1 host. The Chrome Worker supplies only the observed `fd_write`, `proc_exit`, and Emscripten indirect-call imports needed by this artifact.
- Actual multithreaded PPU execution using shared WebAssembly memory. Cross-origin isolation and SharedArrayBuffer are prerequisite checks only.
- Firefox, Safari/WebKit, and mobile browsers.
- Compatibility with any particular commercial game.

Those areas require separate tests and a browser/runtime architecture review.

## Repository layout

```text
.
├── .github/
│   └── workflows/
│       └── ppu-wasm-conformance.yml   # Reproducible CI experiment
├── tools/
│   ├── run_wasm_conformance.cjs       # Node WASI host + Emscripten import shims
│   └── test_browser_conformance.cjs   # Playwright Chromium test driver
├── browser/
│   ├── index.html                     # Minimal browser test page
│   ├── runner.js                      # Limited browser WASI host adapter
│   └── worker.js                      # WASM Worker, import audit and module memory checks
└── README.md                          # Scope, pipeline and result guide
```

Generated C++, WebAssembly output, and logs are kept as workflow artifacts rather than committed as source files.

## Run it

1. Open **Actions**.
2. Select **PPU native and Emscripten conformance**.
3. Choose **Run workflow** on the `research/ppu-wasm-conformance` branch.
4. Open the run and download its artifact.

The workflow currently runs on pushes to the research branch when the workflow, runtime harness, browser harness, or README changes. The browser check uses Playwright with headless Chromium, runs the module in a Dedicated Worker, enables cross-origin isolation with COOP/COEP response headers, audits imports, checks SharedArrayBuffer availability and the module's exported memory behavior, measures main-thread heartbeat ticks during a bounded worker-busy probe, enforces a 60-second worker watchdog, and records the installed Playwright version in the artifact. It uses Node 24-compatible releases of the GitHub-maintained actions and the maintained `emscripten-core/setup-emsdk` action. Node's WASI API may still emit an experimental-feature warning; that warning is separate from the conformance result.

## Safety and licensing boundaries

This harness contains test orchestration and documentation only. Do not add game ISOs, game binaries, firmware, encryption keys, proprietary assets, or copyrighted game data.

The upstream project and its dependencies retain their own licenses. Review the upstream repository and each dependency's license before redistributing any upstream material or generated output.

---

<p align="center">
  <sub>Research harness · Reproducible inputs · Honest test boundaries</sub>
</p>
