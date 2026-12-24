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
    G -- "Yes" --> I["Archive C++ source, WASM and logs"]
    D --> I
    H --> I
```

### What the workflow does

1. Checks out this harness.
2. Checks out the upstream project at a fixed commit.
3. Installs the upstream Python test requirements and Clang.
4. Runs `tools/test_ppu_lift.py` with `CXX=clang++`.
5. Verifies and preserves the generated `scratch/ppu_conformance.cpp`.
6. Installs Emscripten 4.0.10 and compiles that exact generated source.
7. Uploads logs and generated outputs as a GitHub Actions artifact, including when a later step fails.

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
| Both pass | This generated conformance driver compiles to WASM. Browser and full-runtime compatibility remain unproven. |

Inspect the run and its artifacts in [GitHub Actions](https://github.com/medi-pok/ps3recomp-ppu-wasm-conformance/actions).

## What this does **not** test

A successful compile is a narrow result, not a compatibility claim. This harness does not yet validate:

- Full PPU instruction-set coverage or complete title execution.
- SPU execution, local store, DMA, or scheduling.
- RSX graphics translation or browser rendering.
- PS3 system calls, HLE completeness, ELF loading, or full guest-memory behavior.
- Browser audio, input, workers, shared memory, or performance.
- Compatibility with any particular commercial game.

Those areas require separate tests and a browser/runtime architecture review.

## Repository layout

```text
.
├── .github/
│   └── workflows/
│       └── ppu-wasm-conformance.yml   # Reproducible CI experiment
└── README.md                          # Scope, pipeline and result guide
```

Generated C++, WebAssembly output, and logs are kept as workflow artifacts rather than committed as source files.

## Run it

1. Open **Actions**.
2. Select **PPU native and Emscripten conformance**.
3. Choose **Run workflow** on the `research/ppu-wasm-conformance` branch.
4. Open the run and download its artifact.

The workflow currently runs on pushes to the research branch when the workflow or README changes.

## Safety and licensing boundaries

This harness contains test orchestration and documentation only. Do not add game ISOs, game binaries, firmware, encryption keys, proprietary assets, or copyrighted game data.

The upstream project and its dependencies retain their own licenses. Review the upstream repository and each dependency's license before redistributing any upstream material or generated output.

---

<p align="center">
  <sub>Research harness · Reproducible inputs · Honest test boundaries</sub>
</p>
