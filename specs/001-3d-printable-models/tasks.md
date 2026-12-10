---
description: "Tasks for 3D printable models from a sheet (L24)"
---

# Tasks: 3D Printable Models from a Sheet (L24)

**Input**: Design documents from `specs/001-3d-printable-models/` ([plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/scripts.md](contracts/scripts.md), [quickstart.md](quickstart.md))

**Tests**: These are required. Issue #11 asks for unit tests and testbench cases, and CLAUDE.md requires `node --test` on every touched script. Each test task comes before its implementation and must fail first.

**Decisions**: all taken on 2026-12-09 (spec Clarifications). Routes: TRELLIS.2 on Apple Silicon Macs with 24 GB or more, TripoSR everywhere else and as the last fallback (research R1b). **Removed (2026-12-10):** TRELLIS.2; TripoSR is the only real route. Hunyuan3D-2 is not used.

**Execution**: every task is a Haiku executor brief, as CLAUDE.md requires. Tasks marked [P] write disjoint files. Paths are relative to the repo root. `SKILL` = `yllir/skills/library/miniatures`.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Create the skill skeleton: `SKILL/SKILL.md` (frontmatter only, `user-invocable: false`, description per plan Summary), `SKILL/scripts/`, `SKILL/scripts/lib/`, `SKILL/providers/triposr/scripts/`, `SKILL/providers/stub/scripts/`
- [X] T002 [P] Write `SKILL/defaults.yaml` with the generic FDM profile of `data-model.md` FDM profile (printer.volume_mm, printer.nozzle_mm, printer.min_wall_mm, printer.max_overhang_deg, base_thickness_mm, size_mb.target, size_mb.max)
- [X] T003 [P] Grep `yllir/` and `master-screen/` for every walker that special-cases `img` (`'img'`, `"img"`, `img/`). Write the list, with what each needs for `3d/`, as a comment on issue #11 (research R13). The file list goes in the comment, not in a file.

---

## Phase 2: Foundational (blocks every story)

**Shared moves (plan U1)**

- [X] T004 [P] Write tests for the shared installer that take the manifest as a parameter: the existing maps behaviour, plus `torch` per target, `weights[]` with sha256 check, gated weights that need a token (weights[].token, read from `.campaign/state/keys.json` and never logged) — **removed 2026-12-10** (token part dropped), `unsupported[]`, `requirements.min_memory_gb` and `offline_env`, as in `data-model.md` Third-party manifest. File: `yllir/scripts/lib/third-party/install.test.mjs`.
- [X] T005 Move `yllir/skills/library/images/scripts/maps/lib/install.mjs` to `yllir/scripts/lib/third-party/install.mjs`:
  - it takes the manifest path as a parameter;
  - it adds the torch, weights, unsupported and offline support (research R2);
  - it updates the imports in `yllir/skills/library/images/scripts/maps/maps-setup.mjs` and `maps/lib/run.mjs`.

  The existing maps tests must still pass.
- [X] T006 [P] Write tests for `decodePng` in `yllir/scripts/lib/png.test.mjs`: RGBA, RGB, palette and interlace refusal, all generated in the test.
- [X] T007 Move `decodePng` from `yllir/skills/library/atlas/scripts/lib/image.mjs` to `yllir/scripts/lib/png.mjs`, and re-export it from the atlas file. The atlas tests must still pass.

**Profile, adapter, walkers (plan U2, U3)**

- [X] T008 [P] Write tests in `SKILL/scripts/lib/defaults.test.mjs` for the FDM profile loader, per `data-model.md` FDM profile. Each field's validation is tested: printer.volume_mm, printer.nozzle_mm, printer.min_wall_mm, printer.max_overhang_deg, base_thickness_mm, size_mb.target and size_mb.max (target ≤ max). An unknown key is an error. `campaign.yaml` is never read for these values.
- [X] T009 Implement `SKILL/scripts/lib/defaults.mjs`, which loads and validates `SKILL/defaults.yaml`, per T008. `yllir/scripts/lib/config.mjs` does not change.
- [X] T010 [P] Write tests in `yllir/scripts/lib/adapter.test.mjs` for the key `miniature_scale`, per `data-model.md` Adapter key `miniature_scale`. They cover size.id, sizes[].id unique, sizes[].height_mm and sizes[].base_mm positive, and fallback required.
- [X] T011 Add `miniature_scale` to the `allowed` list and its validation in `yllir/scripts/lib/adapter.mjs`, per T010.
- [X] T012 [P] Add the `miniature_scale` block and an optional `size` row to `creature_sheet` in `yllir/modules/systems/dnd-2024/adapter.yaml`. Use the values of research R7. Fabula Ultima gets no block, so it falls back.
- [X] T013 [P] Write a test and change `yllir/scripts/lib/subjects.mjs` so both walkers (lines 115 and 233) skip `3d` like `img`. Update `yllir/scripts/lib/subjects.test.mjs`.

**Printability gate (plan U5, needed by US1 placement)**

- [X] T014 [P] Write the STL parser tests in `SKILL/scripts/lib/stl.test.mjs`. They cover binary and ASCII STL and vertex welding at 1e-5 mm, on meshes generated in the test.
- [X] T015 Implement `SKILL/scripts/lib/stl.mjs`: parse binary and ASCII STL, weld vertices, and return indexed triangles. Use no npm packages.
- [X] T016 [P] Write the mesh check tests in `SKILL/scripts/lib/mesh-check.test.mjs`, on meshes generated in the test, with one test per rule of research R11:
  - closed cube: pass;
  - open cube: open-edges;
  - flipped face: orientation;
  - two shells: parts;
  - no flat base: no-flat-base;
  - oversized: too-large;
  - T-shaped overhang: warning overhang;
  - thin plate: warning thin;
  - file above 20 MB: warning size-warning; file above 40 MB: over-size-limit.
- [X] T017 Implement `SKILL/scripts/lib/bvh.mjs`, a ray–triangle BVH, and `SKILL/scripts/lib/mesh-check.mjs`. The mesh check covers manifold edges, orientation, components, flat base, volume fit, overhang area and thickness sampling with inward rays. The outcome follows `data-model.md` Printability report.outcome.
- [X] T018 Implement `SKILL/scripts/miniature-check.mjs` per `contracts/scripts.md`. It takes `--job` or `--stl`, writes `check.json` with the fields of `data-model.md` Printability report, and prints the stdout lines. It reads the print parameters through `SKILL/scripts/lib/defaults.mjs`. It warns `size-warning` above `size_mb.target` and fails `over-size-limit` above `size_mb.max`. Add a CLI test in `SKILL/scripts/miniature-check.test.mjs`, including a 400k-triangle generated mesh checked in under 60 s.

**Checkpoint**: `find yllir/scripts/lib SKILL yllir/skills/library/images yllir/skills/library/atlas -name '*.test.mjs' | xargs node --test` passes.

---

## Phase 3: User Story 1 — Printable miniature of a character or creature (P1) 🎯 MVP

**Goal**: a request on a creature sheet produces the starting image, an STL in `3d/`, the provenance, the preview and a report. The sheet text is unchanged, and the artwork is set only if it was missing.

**Independent test**: quickstart §2 cases 2 and 3 with the stub route; the sheet diff is empty apart from the embed.

### Tests

- [X] T019 [P] [US1] Write tests for `--operation miniature` in `yllir/skills/library/images/scripts/lib/image-job.test.mjs`:
  - the job prompt has the fixed wrapper of research R5;
  - no campaign style is applied;
  - only the public part is used: a seeded master-only secret must be absent.
- [X] T020 [P] [US1] Write tests for `--embed-if-missing` in `yllir/skills/library/images/scripts/image-place.test.mjs`: with no embed in the public part the draft gets the embed; with an embed present the result is `draft: none` and the image and sidecar are still placed.
- [X] T021 [P] [US1] Write tests in `SKILL/scripts/miniature-scale.test.mjs`. They cover a D&D size read from the `size` row, a size read from the type line, an unknown size giving the fallback with `source: fallback`, a system with no `miniature_scale`, and `not-a-creature`. They follow `data-model.md` Adapter key `miniature_scale`.
- [X] T022 [P] [US1] Write tests in `SKILL/scripts/miniature-run.test.mjs` with the stub route:
  - the job folder layout follows `data-model.md` Miniature job;
  - `stub` is never chosen without `--route stub`;
  - the Python input contains no campaign text.
- [X] T023 [P] [US1] Write tests in `SKILL/scripts/miniature-place.test.mjs`:
  - files land under `<sheet folder>/3d/` with numbered slugs and are never overwritten;
  - the provenance has every field of `data-model.md` Provenance (document, starting_image, route, settings, scale, date, repairs, check, visual);
  - a fail outcome is refused without `--accept-after-told`.

### Implementation

- [X] T024 [US1] Add the operation `miniature` to `yllir/skills/library/images/scripts/lib/image-job.mjs`, `image-prompt.mjs` and `image-select.mjs`. It uses the fixed English wrapper of research R5 and the same consent as `generate`.
- [X] T025 [US1] Add `--embed-if-missing` to `yllir/skills/library/images/scripts/image-place.mjs` and `lib/image-job.mjs` (research R6).
- [X] T026 [P] [US1] Implement `SKILL/scripts/miniature-scale.mjs` per `contracts/scripts.md`, using `yllir/scripts/lib/statistics-tables.mjs` and the adapter loader.
- [X] T027 [P] [US1] Write `yllir/modules/third-party/triposr.json` per `data-model.md` Third-party manifest. It holds the pinned TripoSR commit, the weights for `stabilityai/TripoSR` and `facebook/dino-vitb16` with revision and sha256, the torch index per target, `unsupported[]`, the licences and `offline_env`. Look up the real commit, revisions and sha256 values, and do not invent them.
- [X] T028 [P] [US1] Write `yllir/modules/third-party/trellis-mac.json` per `data-model.md` Third-party manifest — **removed 2026-12-10** (TRELLIS dropped):
  - the pinned `trellis-mac` port commit and the TRELLIS.2 upstream commit; — **removed 2026-12-10** (TRELLIS dropped)
  - the weights `microsoft/TRELLIS.2-4B` and the DINOv3 conditioner with `token: huggingface`, each with revision and sha256; — **removed 2026-12-10** (TRELLIS dropped)
  - `requirements.min_memory_gb: 24` and the single supported target `darwin-arm64`; — **removed 2026-12-10** (TRELLIS dropped)
  - the licences;
  - `offline_env`.

  The mesh packages (trimesh, manifold3d, fast-simplification) must be in this environment too. RMBG-2.0 is never listed or loaded: it is non-commercial, and the starting image already has its alpha. Look up the real commits, revisions and sha256 values, and do not invent them. — **removed 2026-12-10** (TRELLIS dropped; the no-RMBG rule stays in plan.md)
- [X] T029 [P] [US1] Write tests in `SKILL/scripts/lib/route-select.test.mjs` for the automatic order of research R1b:
  - darwin-arm64 with 24 GB or more and TRELLIS.2 ready: `trellis` — **removed 2026-12-10** (TRELLIS dropped);
  - less memory, another platform, or TRELLIS.2 not installed: `triposr` — **removed 2026-12-10** (TRELLIS dropped; TripoSR is the only route);
  - `--exclude trellis` after a technical failure: `triposr` — **removed 2026-12-10** (TRELLIS dropped);
  - `stub` only when named.

  Memory and platform are injected, never read from the test machine.
- [X] T030 [US1] Implement `SKILL/scripts/lib/route-select.mjs` per T029, reading each `provider.yaml` and the ready markers of the installer.
- [X] T031 [P] [US1] Write `SKILL/providers/trellis/provider.yaml` (order 1) and `SKILL/providers/triposr/provider.yaml` (order 2) with the fields of `data-model.md` Route declaration (id, name, manifest, platforms, order, input, output, licence, disk_mb) — **trellis part removed 2026-12-10**. Also write `SKILL/providers/stub/provider.yaml`, which has no `order`, and `SKILL/providers/stub/scripts/stub.mjs`, which copies a fixture mesh committed as `SKILL/providers/stub/fixture.stl` (a 30 mm closed figure on a disc, generated by a script and committed) — **the fixture was replaced 2026-12-10**: the stub builds its mesh from the input picture's silhouette.
- [X] T032 [US1] Write the Python scripts:
  - `SKILL/providers/triposr/scripts/generate.py`: image to raw mesh; scikit-image marching cubes; offline;
  - `SKILL/providers/trellis/scripts/generate.py`: the RGBA image to a raw geometry mesh through the pinned port; no background removal; offline; — **removed 2026-12-10** (TRELLIS dropped);
  - `SKILL/scripts/py/prepare.py`, shared by both routes: repair, cleanup, decimation to the budget, scale to `height_mm`, and base union with manifold3d (research R8–R10);
  - `SKILL/scripts/py/preview.py`, shared: a 2×2 numpy rasterizer (research R12).

  Each writes its JSON report into the job folder.
- [X] T033 [US1] Implement `SKILL/scripts/miniature-setup.mjs`, which calls the shared installer with the route's manifest, and `SKILL/scripts/miniature-run.mjs`, which chooses the route with `route-select.mjs` (retrying with `--exclude` after a technical failure), writes `job.json`, then runs generate, prepare and preview through the managed Python. Both follow `contracts/scripts.md`.
- [X] T034 [US1] Implement `SKILL/scripts/miniature-place.mjs` per `contracts/scripts.md` and `data-model.md` Placed files and Provenance.
- [X] T035 [US1] Write `SKILL/SKILL.md`. It covers:
  - the full steps: document, scale, image via the images skill `miniature` operation, image check, place with `--embed-if-missing`, engine commit, setup with consent, run, check, visual review of the preview, place, engine commit `--sources`, and the plain report to the master;
  - `allowed-tools` with both path forms for every script, as in `yllir/skills/library/images/SKILL.md`;
  - rules copied in spirit from the images skill: no master-only text, no Python by hand, no service names.
- [X] T036 [US1] Add the entry route to `yllir/skills/core/yllir/` for requests for a miniature, a 3D model or a print, with no switch: the feature is always available (author decision Q7). Add the lexicon sentences for the report, the install consent with its size, and the outcomes, in the existing language files.
- [X] T037 [US1] Add `3d/` to the move, rename and delete census in `yllir/skills/library/continuity-keeper/SKILL.md`, the same as `img/`. Apply any other walker change T003 listed.

**Checkpoint**: unit tests pass; the stub flow places all files.

---

## Phase 4: User Story 2 — A pose that prints well (P1)

**Goal**: the accepted images are transparent, single-colour and compact. A bad image is corrected at most twice.

**Independent test**: quickstart §2 case 6 (difficult poses) and the image-check unit tests.

- [X] T038 [P] [US2] Write tests in `SKILL/scripts/miniature-image-check.test.mjs` on PNGs generated in the test:
  - real alpha: ok;
  - opaque background: background;
  - RGB without alpha: no-alpha;
  - coloured subject: colour;
  - two regions: fragments;
  - subject touching the border: cut-off.
- [X] T039 [US2] Implement `SKILL/scripts/lib/alpha.mjs` and `SKILL/scripts/miniature-image-check.mjs` (research R4; `contracts/scripts.md`). It uses `decodePng` from `yllir/scripts/lib/png.mjs` and writes the light-background composite.
- [X] T040 [US2] Extend `SKILL/SKILL.md` with the image judging step:
  - on `no-alpha` or `background`, run the images `remove_background` operation once, then measure again;
  - otherwise, correct through the images skill with a short pose correction, at most 2 attempts;
  - when all attempts fail, tell the master and place nothing 3D.

---

## Phase 5: User Story 3 — No tool available (P2)

**Goal**: on first use the tools install themselves after consent. With no route ready or supported, the master gets a plain explanation with no commands, and the image is kept.

**Independent test**: quickstart §2 cases 4 and 5.

- [X] T041 [P] [US3] Write tests in `SKILL/scripts/miniature-setup.test.mjs`: `--check-only` reports `not-installed` with `disk_mb`; an unsupported target or too little memory reports `unavailable reason: unsupported`; a network failure reports `reason: network`; a gated weight with no token reports `reason: needs-token`, and with a rejected token `reason: token-refused` — **the token cases are removed 2026-12-10**. All use a fake runner and downloader.
- [X] T042 [US3] Make `SKILL/scripts/miniature-setup.mjs` cover every case of T041.
- [X] T043 [US3] Extend `SKILL/SKILL.md` and the lexicon in `yllir/skills/core/yllir/`:
  - consent before the install, with the size on disk;
  - a plain sentence for unsupported platforms and for network failure, with no commands;
  - for `needs-token`: guide the master in plain words to create a free Hugging Face account, accept the DINOv3 licence on its page, and paste a read token; store it as `huggingface` in `.campaign/state/keys.json`, never repeat it, never save it in history; if the master declines, fall back to TripoSR; — **removed 2026-12-10** (TRELLIS dropped, no token flow);
  - on a no or on a failure, stop with the image already saved.

- [X] T044 [US3] Write the first-use case in `SKILL/scripts/miniature-run.test.mjs`: with no route installed, `miniature-run.mjs` returns `result: unavailable` with `reason: not-installed` and `disk_mb`, so the skill can ask consent and then run `miniature-setup.mjs`. Implement it in `SKILL/scripts/miniature-run.mjs`.

---

## Phase 6: User Story 4 — Printability check and repair (P2)

**Goal**: simple defects are repaired and declared. A failing model is never placed silently, and the assistant chooses to repair, regenerate or discard.

**Independent test**: the T016 unit tests plus a prepare test on defective meshes.

- [X] T045 [P] [US4] Write a Node test in `SKILL/scripts/prepare.test.mjs` that runs `SKILL/scripts/py/prepare.py` through the managed Python, skipped when the environment is not installed. It uses defective meshes generated in the test: a small hole, which gets closed; an internal shell, which gets removed; a small external fragment, which gets removed; a large external part, which is kept and flagged; and a base union.
- [X] T046 [US4] Make `SKILL/scripts/py/prepare.py` record every repair and removal in `prepare.json`, and report `base_merge: failed` when the union is not one body (research R8–R9). Make `miniature-check.mjs` turn that into `base-merge-failed`.
- [X] T047 [US4] Extend `SKILL/SKILL.md`:
  - on `outcome: fail`, tell the master in plain words, then choose one of three: repair (re-run prepare), a new image with a simpler pose, or discard;
  - `--accept-after-told` is used only after the master was told;
  - `warn` outcomes are reported, with the overhang share and the thin areas.

---

## Phase 7: Testbench and release

- [X] T048 [P] Create the agent cases in `testbench/cases/miniatures/` for quickstart §2 cases 1–6:
  - synthetic campaigns with no real game-system content;
  - a seeded master-only secret;
  - sheets with and without artwork;
  - difficult-pose sheets (open wings, raised weapon, long tail);
  - first use with no route installed;
  - no route.

  The answer keys go outside the folder the agent can read, following existing cases in `testbench/cases/`. The cases use `--route stub`.
- [ ] T049 Run the unit tests (quickstart §1) and the miniature agent cases (quickstart §2) several times. Record the pass rates with the model and the instruction hash under `testbench/results/`.
- [ ] T050 TripoSR smoke test on the author's Mac (and Linux or Windows x64 if available), per quickstart §3: record the time, STL size, check outcome and the offline run on issue #11.
- [ ] T051 Bump the minor version in `yllir/.claude-plugin/plugin.json` (read it from HEAD at commit time). Write `yllir/news/<version>.md` in the existing format, in plain words for the master. Make one commit with this task's files only, with `Fixes #11` only if every acceptance criterion of the issue is met.

---

## Dependencies

- Phase 1 → Phase 2 → stories.
- **US1** needs T004–T018.
- **US2** needs US1's T024 (the image operation) and T007.
- **US3** needs T033.
- **US4** needs T017, T018 and T032.
- **Phase 7** needs all stories.

Inside Phase 2, these can start together:
- T004, T006, T008, T010, T012, T013, T014 and T016 (tests and data);
- T005 after T004; T007 after T006; T009 after T008; T011 after T010; T015 after T014; T017 after T015 and T016; T018 after T017.

## Parallel examples

- **Phase 2 start**: T004, T006, T008, T010, T012, T013, T014, T016 (8 executors, disjoint files).
- **US1 tests**: T019, T020, T021, T022, T023 together. Then T026, T027, T028, T029 and T031 together; T030 after T029; T024 and T025 in sequence, since they share `image-job.mjs`.
- **US2–US4 tests**: T038, T041 and T045 together.

## Implementation strategy

1. **MVP**: Phases 1–3 with the stub route and TripoSR. **Removed (2026-12-10):** TRELLIS.2 (it cannot be tested on the available hardware), so TripoSR is the only real route.
2. Add US2, the image gate, before giving it to any master, because both P1 stories form the minimum release.
3. Then US3 and US4. Then the testbench pass rates and the smoke test. Then the release commit.
