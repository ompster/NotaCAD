# rvt-rs pre-build review (2026-12-03)

Status: approved on 2026-12-03 at the pin below. Built the same day with rustc 1.100.1 and wasm-bindgen 0.2.118. The WebAssembly import audit in `scripts/build-revit.mjs` passed.

## Pin (proposed)
- Repo: https://github.com/DrunkOnJava/rvt-rs (Apache-2.0)
- Tag v0.27.0, commit `72b8b6d8e622dd1860efa7bfa76c7c0ae72c6c48` (2026-11-30)
- HEAD at review time: `b201137401d3db88f91b2788c472de5c31544fad`, 21 commits ahead. Cargo.lock and rvt-wasm are identical.

## Method
- Cloned with hooks and symlinks disabled into a temp folder.
- Read manifests, config, hooks, editor and dev container files. Pattern-searched source and scripts. This was not a line-by-line audit.
- Downloaded all 204 crates.io packages in Cargo.lock and verified each SHA-256 against the lock file.
- Inspected build scripts in the approximate rvt-wasm dependency set (81 crates, worked out from manifests, not `cargo tree`): flagged lines, plus full text of some.
- Queried OSV for advisories on all 204.

## Findings
- No suspicious behaviour found.
- Only build.rs in the repo: `rvt-py/build.rs` (3 lines, Python link args, not part of the wasm build).
- No `.cargo/config`, no `rust-toolchain` file, no git dependencies, no `[patch]`/`[replace]`, all registry packages have checksums.
- Source search of `src` and `rvt-wasm`: no networking or process spawning. A few `std::env::var` switches. `rvt` forbids unsafe code.
- Dependency build scripts flagged for process spawning call `rustc --version` or similar compiler probes. `wasm-bindgen-shared` also runs `git rev-parse HEAD`. `libc` can call `emcc` / `freebsd-version` on other platforms.
- No prebuilt executables or libraries inside the 81 crates.
- Proc macros expected in the build: clap_derive, rustversion, serde_derive, thiserror-impl, wasm-bindgen-macro.
- One advisory across all 204: RUSTSEC-2026-0543, `chrono` unmaintained. It comes in through the MCP server crate, not the wasm build.
- Binaries in the repo: three synthetic .rvt fixtures made by the repo's gen-fixture (per their licence files; smoke tests only, not real Revit models), one .bin fixture, two PNGs.

## Things to avoid running (not needed for our build)
- `.devcontainer/` and `.cursor/` install scripts: download tools, install AI CLIs (`@anthropic-ai/claude-code`, `@openai/codex`) with install scripts allowed.
- `.githooks/` (opt-in only), `tools/*.sh` fetch scripts, GitHub workflows, `viewer/` npm project (not used, its npm lock was not reviewed).

## Not covered
- wasm-bindgen-cli, installed with `cargo install`, has its own dependency tree that was not reviewed.
- Compiled wasm imports can only be audited after building (planned).
- Project is young (first commit 2026-04-19), mostly one maintainer.

## Capability limits (from upstream README)
- .rvt projects: typed elements and geometry best on 2023 to 2025 (rated partial). Older and 2026/2027 are experimental, many elements are bounding boxes on older releases.
- .rfa families: metadata, previews and types. Geometry only for an experimental case (a single revolution in a Revit 2020 family). Most .rfa files will show no 3D model.
- Templates (.rte, .rft) not measured.
- Confidence data available: `diagnostics.confidence` (level, score, has_geometry, ...), `warnings`, `skipped`, `unsupported_features`.
- No wasm export returns the embedded preview image (the core has `preview_png`; exposing it means a small local patch).
- wasm exports include `openRvtBytesWithDiagnosticsMode`, `modelToGlb`, `quickSummary`, `fileMetadata`.

## Build plan note
Use `cargo build --locked --target wasm32-unknown-unknown` plus `wasm-bindgen` 0.2.118 directly. No wasm-pack, no wasm-opt (upstream disables it).
Keep upstream LICENSE and NOTICE.

## Install (each one line, PowerShell)
1. `winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--passive --wait --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"`
2. `winget install --id Rustlang.Rustup -e`
3. Open a new terminal.
4. `rustup target add wasm32-unknown-unknown`
5. `cargo install wasm-bindgen-cli --version 0.2.118 --locked`

## Public Revit test files (URLs and hashes pinned in the repo; not yet downloaded)
- https://media.githubusercontent.com/media/magnetar-io/revit-test-datasets/main/Revit/2024_Core_Interior.rvt (2024, 33.7 MB, MIT)
- https://media.githubusercontent.com/media/magnetar-io/revit-test-datasets/main/Revit/Revit_IFC5_Einhoven.rvt (2023, 0.9 MB, MIT)
- https://media.githubusercontent.com/media/magnetar-io/revit-test-datasets/fd755e18cec40ed016d06b082f420d796571fef1/Revit/Families/Structural%20Columns/Column_Square_Tollerance.rfa (0.4 MB)
- Further .rfa rows: `research/family-test-files.tsv` (DynamoDS/DynamoRevit)
