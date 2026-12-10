# Implementation Plan: 3D Printable Models from a Sheet (L24)

**Branch**: `main` (no feature branch) | **Date**: 2026-12-09 | **Spec**: [spec.md](spec.md) | **Issue**: StefanoVe/yllir#11

**Input**: Feature specification from `specs/001-3d-printable-models/spec.md`

## Summary

A new optional library skill, **miniatures**, turns a character or creature sheet into a printable one-piece miniature. It works in two steps.

**Step 1: the starting image.** It goes through the existing images skill, with a new `miniature` operation that makes a monochrome, transparent image in a print-friendly pose, built from the public part of the sheet. A Node script measures it. When the sheet has no artwork yet, the image is also embedded as its artwork.

**Step 2: the model.** It runs locally, on two routes chosen automatically (research R1b):
- **Removed (2026-12-10):** **TRELLIS.2-4B** through the `trellis-mac` port, and its Hugging Face account and token. It cannot be tested on the available hardware.
- **TripoSR** (MIT), the only real route, on every OS: Mac (Apple Silicon or Intel), Windows and Linux, on the processor or Apple Silicon. Its generate step reports `front_axis` (+x, measured).
- **Installation.** Each route is installed without a terminal by the existing pinned `uv` installer pattern, which moves to a shared library.
- **Mesh preparation.** A Python step running only through a runner script repairs the mesh, removes internal shells, decimates it to a size limit, scales it from a new adapter field, turns the model to face -y (the preview front, from the route's `front_axis`), fuses a flat base and renders a preview.
- **The gate.** A separate Node check reads the final STL and is the printability gate.
- **Placement.** The files go into `3d/` next to the sheet and are saved through the engine.

Hunyuan3D-2, the best route in the author's proto-process, is not used: its licence does not apply in the EU, the UK or South Korea (research R1). SF3D and TripoSG were evaluated and set aside (research R1b).

## Technical Context

**Language/Version**:

- Node.js ≥ 24, ES modules, no third-party npm packages, as in all of `yllir/`.
- Python 3.12, only inside the managed third-party environment.

**Primary Dependencies**:

- Existing: the images skill (jobs, consent, placement), `scripts/engine.mjs` (check and commit), `scripts/lib/statistics-tables.mjs`, the adapters, and the third-party installer (`uv` pinned).
- Python side:
  - **Removed (2026-12-10):** TRELLIS.2 through `trellis-mac`;
  - TripoSR, pinned commit, MIT;
  - torch (CPU wheel on Linux and Windows);
  - scikit-image for marching cubes;
  - trimesh (MIT);
  - manifold3d (Apache-2.0);
  - fast-simplification (MIT);
  - numpy;
  - Pillow.
- Weights, pinned by revision and sha256: `stabilityai/TripoSR` (MIT) with `facebook/dino-vitb16` (Apache-2.0). **Removed (2026-12-10):** `microsoft/TRELLIS.2-4B` and its DINOv3 conditioner. No RMBG background remover is loaded (non-commercial; the image already has its alpha).

**Storage**: files in the campaign git repo (`img/`, `3d/`). The job folders live in `.campaign/state/miniatures/` and are not in the history. The tools live in the plugin data folder.

**Testing**:

- `node --test` with fixtures generated inside the tests.
- Testbench agent cases in `testbench/cases/miniatures/` with a stub route.
- A manual smoke test of the real route ([quickstart.md](quickstart.md)).

**Target Platform**: Claude Code plugin on macOS (arm64, x64), Windows x64 and Linux x64. Unsupported targets are declared in the manifest and explained to the master.

**Project Type**: an agent-skill framework, made of a library skill, scripts and a module manifest.

**Performance Goals** (measured in the smoke test, not guaranteed):

- generation plus preparation in under 15 minutes on a 2020 laptop processor;
- the printability check in under 60 s for 400k triangles.

**Constraints**:

- no mandatory online service after install;
- no master-only text in any prompt or tool input;
- STL target 20 MB (warning above), hard limit 40 MB;
- install with no terminal;
- disk use of about 2–3 GB for the route, told to the master before consent.

**Scale/Scope**: one model per request; a batch asks for confirmation first. Character and creature sheets only.

## Constitution Check

`.specify/memory/constitution.md` is still the unfilled template, so the gates come from the binding rules in `CLAUDE.md`.

| Gate (CLAUDE.md) | Status | How |
| --- | --- | --- |
| Three layers, dependencies point downward; core knows no system | ✅ | Library skill. Scale data sits in the adapters (`miniature_scale`). Core only gains an entry route. |
| Deterministic scripts do the mechanics, the agent judges | ✅ | Measuring, checking, scaling, placing and provenance are scripts. The agent judges pose, fidelity and the repair, regenerate or discard choice. |
| Skill scripts live with their skill; shared code outside | ✅ | Miniature scripts sit in `skills/library/miniatures/scripts/`. The installer and `decodePng` move to `scripts/lib/` because two skills now use each. |
| Master-only notes never leave | ✅ | The image job is built by the existing public-only `image-prompt.mjs`. Python receives the image and numbers only. A testbench case seeds a secret. |
| Campaigns are git repos; changes go through the engine | ✅ | Placement goes through `engine.mjs check/commit --sources`. Intermediates stay out of the history. There is a size limit. |
| Single source of truth, YAGNI | ✅ | One image path (the images skill). One route in v1. One generic FDM profile in the module, no master settings. |
| Language split | ✅ | Code and instructions are in English. Messages go through the lexicon in the campaign language. |
| Design from scratch | ✅ | The proto-process informs the rules (R5, R9), but its code is not copied. **Removed (2026-12-10):** the TRELLIS.2 port. TripoSR runs as a pinned third-party tool, like agent-sprite-forge. |
| Testbench: synthetic, key outside, pass rates | ✅ | R15 |
| Executors: Haiku, disjoint files | ✅ | See the work units below. |

**Post-design re-check:** still all ✅.

**Author decisions** (2026-12-09): Q4 one view, Q5 STL only, Q6 generic FDM profile, Q7 always available with install on first use, 20 MB warning / 40 MB error, D&D size table confirmed.

Routes (author, 2026-12-09): TRELLIS.2 on Apple Silicon with 24 GB or more, TripoSR everywhere else and as last fallback; the Hugging Face account for DINOv3 was accepted. **Removed (2026-12-10):** TRELLIS.2 and the Hugging Face account; TripoSR is the only real route, and the `stub` route is for the testbench only. Nothing is open before `/speckit-implement`.

## Project Structure

### Documentation (this feature)

```text
specs/001-3d-printable-models/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/scripts.md
├── checklists/requirements.md
└── tasks.md              # /speckit-tasks
```

### Source Code (repository root)

```text
yllir/
├── skills/library/miniatures/            # NEW library skill
│   ├── SKILL.md
│   ├── defaults.yaml
│   ├── scripts/
│   │   ├── miniature-scale.mjs (+ .test.mjs)
│   │   ├── miniature-image-check.mjs (+ .test.mjs)
│   │   ├── miniature-setup.mjs (+ .test.mjs)
│   │   ├── miniature-run.mjs (+ .test.mjs)
│   │   ├── miniature-check.mjs (+ .test.mjs)
│   │   ├── miniature-place.mjs (+ .test.mjs)
│   │   ├── py/ (prepare.py, preview.py — shared by the routes)
│   │   └── lib/ (stl.mjs, mesh-check.mjs, bvh.mjs, alpha.mjs, route-select.mjs, defaults.mjs …)
│   └── providers/
│       ├── trellis/provider.yaml, scripts/generate.py   # Removed 2026-12-10 (TRELLIS.2)
│       ├── triposr/provider.yaml, scripts/generate.py
│       └── stub/provider.yaml, scripts/stub.mjs         # silhouette mesh from the input picture, testbench only
├── skills/library/images/                # CHANGED: operation miniature, --embed-if-missing
├── skills/library/atlas/scripts/lib/image.mjs  # CHANGED: re-export decodePng
├── skills/library/continuity-keeper/SKILL.md   # CHANGED: carry 3d/ with the subject
├── skills/core/yllir/                    # CHANGED: route + lexicon sentences
├── scripts/lib/third-party/install.mjs   # MOVED from images/scripts/maps/lib/install.mjs
├── scripts/lib/png.mjs                   # + decodePng
├── scripts/lib/adapter.mjs, subjects.mjs   # CHANGED
├── modules/third-party/trellis-mac.json  # Removed 2026-12-10 (TRELLIS.2)
├── modules/third-party/triposr.json      # NEW manifest
├── modules/systems/dnd-2024/adapter.yaml # + miniature_scale (+ optional size row)
├── .claude-plugin/plugin.json            # minor bump
└── news/<version>.md

testbench/cases/miniatures/               # NEW agent cases; keys outside the readable folder
```

**Structure Decision**: one new library skill, following the images, maps and atlas layout. Shared code moves to `yllir/scripts/lib/` only where a second skill now uses it.

## Work units for executors (disjoint files, Haiku)

| Unit | Writes | Depends on |
| --- | --- | --- |
| U1 Shared moves | `scripts/lib/third-party/install.mjs` (+ test); `scripts/lib/png.mjs` (+ test); the maps and atlas import lines | — |
| U2 Profile + adapter | `SKILL/scripts/lib/defaults.mjs` (+ test); `scripts/lib/adapter.mjs` (+ tests); the `miniature_scale` block in `dnd-2024/adapter.yaml` | — |
| U3 Walkers | `scripts/lib/subjects.mjs` (+ test); grep the other `img` walkers and report | — |
| U4 Image check | `miniatures/scripts/miniature-image-check.mjs`, `lib/alpha.mjs` (+ tests) | U1 |
| U5 Printability check | `miniatures/scripts/miniature-check.mjs`, `lib/stl.mjs`, `lib/mesh-check.mjs`, `lib/bvh.mjs` (+ tests) | — |
| U6 Scale | `miniatures/scripts/miniature-scale.mjs` (+ test) | U2 |
| U7 Images changes | `images/scripts/image-prompt.mjs`, `image-select.mjs`, `image-place.mjs`, `lib/image-job.mjs` (+ tests); `images/SKILL.md` miniature note | — |
| U8 Routes + runner | `modules/third-party/triposr.json`; `providers/triposr/*`, `providers/stub/*`; `trellis-mac.json` and `providers/trellis/*` **removed 2026-12-10**; `scripts/lib/route-select.mjs`; `scripts/py/prepare.py`, `preview.py`; `miniature-setup.mjs`, `miniature-run.mjs` (+ tests) | U1 |
| U9 Placement | `miniature-place.mjs` (+ test) | U5 |
| U10 Skill + entry | `miniatures/SKILL.md`, `defaults.yaml`; entry route and lexicon in `skills/core/yllir/`; continuity-keeper note | U4–U9 |
| U11 Testbench | `testbench/cases/miniatures/*`, keys outside | U10 |
| U12 Release | `plugin.json` minor bump, `news/<version>.md`, commit | all |

U1, U2, U3, U5 and U7 can run in parallel.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
| --- | --- | --- |
| A Python environment next to Node scripts | Inference, boolean union and decimation have no reasonable Node equivalent | Writing them in Node is out of scope; Python already runs this way for maps |
| A second, independent mesh check in Node | FR-017: do not trust the tool that made the model | Checking inside the Python step would share failure modes with the generator |
| Moving the installer and `decodePng` | Each is now used by two skills (CLAUDE.md shared-code rule) | Duplicating them breaks the single source of truth |
