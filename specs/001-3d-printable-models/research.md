# Research: 3D Printable Models from a Sheet (L24)

Phase 0 of [plan.md](plan.md). Each entry: Decision, Rationale, Alternatives considered.

## R1 — Model-making route (FR-010, FR-012)

**Decision (superseded in part by R1b: TRELLIS.2 is now the preferred route on Apple Silicon with 24 GB or more; TripoSR stays as the route everywhere else and the last fallback).** The baseline route is **TripoSR** (single image → full-round mesh, by inferring the volume). It runs on the computer's processor on every operating system and uses Apple Silicon when present. Its code is pinned to a commit and its weights to a revision with sha256. The marching-cubes step uses scikit-image instead of `torchmcubes`, because `torchmcubes` needs compiling. The author's proto-process already ran it this way.

**Rationale.**
- Q1: B asks for a route without an NVIDIA card, on Mac, Windows and Linux. TripoSR is the only tested candidate that meets this.
- Licences were checked on 2026-12-09: TripoSR code is **MIT** ("Copyright (c) 2024 Tripo AI & Stability AI"), and the weights `stabilityai/TripoSR` are **MIT** (model card).
- It runs offline once installed.

**Alternatives considered.**
- **Hunyuan3D-2 via a local Apple Silicon runtime.** This was the best result in the proto-process. It is **rejected as a route** because the *Tencent Hunyuan 3D 2.0 Community License* defines "Territory" as "the worldwide territory, excluding the territory of the European Union, United Kingdom and South Korea", and §5(c) makes use outside the Territory "unlicensed". The author works in Italy, and the target masters include EU users. The author must know this, so it is reported in issue #11.
- **TRELLIS / TRELLIS.2.** Needs an NVIDIA card with CUDA, which excludes Q1: B. The online demo failed on quota in the proto-process.
- **Stability SF3D / SPAR3D.** Stability Community licence with a revenue cap, and support for running without a GPU is uncertain. Not evaluated further; this is a candidate for a later preferred route.
- **Online services wrapped as providers.** Excluded by "no mandatory online service" (FR-010).

### R1b — Evaluation of permissive routes (2026-12-09, author chose option B)

**Superseded 2026-12-10:** the author removed TRELLIS.2 because it cannot be tested here (the development Mac has 16 GB); TripoSR is the only route.

The author asked for Hunyuan3D-2 as the main route. Its licence does not apply in the EU, so the author chose to evaluate permissive alternatives with better detail first, keeping TripoSR as the last fallback.

| Candidate | Licence (code / weights) | Dependencies with their own terms | Hardware | Verdict |
|---|---|---|---|---|
| **TRELLIS.2-4B** via the `trellis-mac` port (PyTorch MPS) | MIT / MIT; port MIT | DINOv3 conditioner: *DINOv3 License*, worldwide, no non-commercial clause, **gated download** (Hugging Face account and acceptance). RMBG-2.0 is CC BY-NC 4.0, so it must not be loaded: we supply the alpha ourselves. | Apple Silicon only, 24 GB+ unified memory recommended (peak about 18 GB), about 15 GB on disk, about 3.5 min on an M4 Pro. On NVIDIA it needs 24 GB of video memory and Linux. | **Proposed preferred route** on Macs with ≥ 24 GB. It is a single-maintainer community port, so pin it to a commit. |
| **TripoSG** | MIT / MIT | DINOv2 (Apache-2.0). RMBG-1.4 is non-commercial, so it must not be loaded. | CUDA with 8 GB or more. The Apple Silicon support PR #44 is **not merged**, and its final stage falls back to the processor. | Not now: no reliable Mac route. |
| **SF3D** (Stability) | Stability AI Community License: worldwide, free under US $1M annual revenue, registration needed for commercial use | Gated download (contact information) | CUDA; Apple Silicon experimental; CPU mode (`SF3D_USE_CPU=1`) | Not proposed: it is the successor of TripoSR with smooth geometry, the gain is small, and the licence and gate add friction. |
| **TripoSR** | MIT / MIT | DINO ViT-B/16 (Apache-2.0) | CPU on every OS; Apple Silicon | **Last fallback**, as the author asked. |

**Decision (author, 2026-12-09).** The automatic order is: 1) TRELLIS.2 when the computer is an Apple Silicon Mac with at least 24 GB, 2) TripoSR everywhere else, or when route 1 fails technically.

**Accepted by the author.** The DINOv3 gate means the master needs a free Hugging Face account and has to accept the licence once, on the web. The installer cannot do this for them. The skill would guide them in plain words and store the token like the other keys (`.campaign/state/keys.json`), so it is never in history.

**Known quality limit.** TripoSR gives less detail than Hunyuan3D-2. Fine features are softer. The preview and the report must say so (FR-023).

## R2 — Installation without a terminal (FR-016, spec gap)

**Decision.** Reuse the existing pinned third-party installer pattern (`yllir/modules/third-party/agent-sprite-forge.json` with `skills/library/images/scripts/maps/lib/install.mjs`):
- a pinned `uv` binary per platform, downloaded and checked by sha256;
- a Python 3.12 environment in the plugin data folder, outside every campaign;
- pinned packages;
- a sparse checkout of the code at a fixed commit.

Two changes:
- The installer moves to `yllir/scripts/lib/third-party/install.mjs` and takes its manifest as a parameter, because two skills now use it (the CLAUDE.md rule on shared code). The maps skill imports it from there, and the maps tests must still pass.
- New manifest `yllir/modules/third-party/triposr.json`. Beyond the maps manifest it contains:
  - per-platform **torch** install options: the CPU wheel index on Linux and Windows, so no CUDA download, and the default wheel on macOS;
  - **weights** with URL, revision and sha256: the TripoSR checkpoint and config, plus the `facebook/dino-vitb16` image encoder that TripoSR's config loads (Apache-2.0);
  - `license` per component;
  - `unsupported` targets listed explicitly (for example win32-arm64 if torch has no wheel), so the skill can give the plain-language message.

Every run sets `HF_HUB_OFFLINE=1` and `TRANSFORMERS_OFFLINE=1`. A test checks that a run after install opens no network connection.

**Rationale.** The maps tools already install this way with no terminal and no master action beyond waiting. It turns the open gap noted in the spec into reuse.

**Alternatives considered.** Asking the master to install Python, conda or Blender (excluded: the master has never used a terminal). Bundling the weights in the plugin (about 1.7 GB, so excluded).

**Size on disk.** About 2–3 GB (torch for CPU, the weights and the encoder). The skill says so in plain words before the first install, and asks consent like the image services do.

## R3 — Where each step runs (constitution rule: scripts do mechanics, the agent judges)

**Decision.**
- **Node (`.mjs`)**, with no third-party packages:
  - orchestration and the route choice;
  - the image measurement;
  - the scale lookup;
  - the **printability check**, the gate (FR-017);
  - placement and provenance.
- **Python**, only inside the managed environment and only through `miniature-run.mjs`:
  - inference;
  - mesh preparation: repair, shell cleanup, decimation, scale, base union and STL export;
  - preview rendering.
- The agent never runs or installs Python itself, as with maps.

**Rationale.**
- The check must not trust the tool (FR-017), so it is written separately, in Node, reading only the final STL.
- Boolean union and decimation are not reasonable to write from scratch in Node. `trimesh` (MIT) and `manifold3d` (Apache-2.0) do them reliably.

**Alternatives considered.**
- Everything in Python. This would make the gate depend on the same stack as the generator.
- Blender for previews. It is a heavy install that needs a terminal.
- GPL libraries such as `pymeshlab`. Excluded by the licence field policy.

## R4 — Image measurement without the 3D tools (FR-008, user story 3)

**Decision.** `miniature-image-check.mjs` in Node uses the existing PNG decoder `decodePng` from `skills/library/atlas/scripts/lib/image.mjs`. That decoder moves to `yllir/scripts/lib/png.mjs`, next to `encodePng`, because two skills use it now; atlas imports it from the new place.

It measures:
- the alpha distribution: the share of fully transparent pixels, the share of partly transparent pixels, and no opaque pixel on the border ring;
- a light-background composite with its bounding box and margins;
- the single colour: hue spread of opaque pixels, weighted by saturation, under a threshold, so only luminance varies;
- that exactly one connected opaque region holds at least 98% of the opaque area.

**Rationale.** The image must be checked and kept even when no 3D route is installed, so the check cannot use the Python environment.

**Flow.** Generate with the `miniature` operation. If the transparency measure fails and the service returned no real alpha, run the existing `remove_background` operation on the result, then measure again. Count corrective attempts as the images skill does: at most 2.

## R5 — Print-friendly image job (FR-005, FR-007)

**Decision.** A new `miniature` operation in `image-job.mjs` and `image-prompt.mjs`:
- **Wrapper.** It wraps the public description with a fixed English wrapper covering:
  - monochrome;
  - transparent background, no floor, shadow or scenery;
  - one subject, head to feet, with margins;
  - near-frontal three-quarter view;
  - the pose rules: feet flat on one plane, limbs close to the body, weapons held close or resting, wings and tails folded against the body, cloaks hanging vertically, no thin or detached parts.

  The wrapper adapts the artwork brief of the proto-process, rewritten from scratch in English.
- **Not the campaign style.** The campaign's style profile is not applied: a technical source image is monochrome by definition.
- **Same consent.** Provider choice and consent go through `image-select.mjs` as for `generate`.

**Rationale.** Q-decided monochrome plus alpha. A single path through the images skill (FR-005). The public part of the sheet only (FR-006): `image-prompt.mjs` already builds jobs this way.

## R6 — Official artwork when missing (FR-009)

**Decision.** `image-place.mjs` gets a `--embed-if-missing` mode, used only by the miniature flow:
- the script embeds the image in the sheet's draft only when the public part of the sheet has no image embed yet;
- otherwise it places the image in `img/` with its sidecar and returns `draft: none`.

The rule lives in the script, not in the agent's memory.

**Rationale.** It is an author decision (issue comment), and it must hold every time.

## R7 — Scale and base from the adapter (FR-014, FR-013)

**Decision.** A new optional adapter key, `miniature_scale`, is added to the `allowed` list in `scripts/lib/adapter.mjs` and validated. It holds:
- `size`: how to read the size from the creature's statistics. This is a statistics-table id read with the existing `statistics-tables.mjs`, with labels per language. In D&D 2024 the sheet gets an optional `size` row; when it is absent, the script falls back to matching size labels in the type line.
- `sizes`: a list of `{id, label_it, label_en, height_mm, base_mm}`. Proposed D&D 2024 values:

  | Size | Height (mm) | Base (mm) |
  |------|-------------|-----------|
  | Tiny | 16 | 25 |
  | Small | 24 | 25 |
  | Medium | 32 | 25 |
  | Large | 56 | 50 |
  | Huge | 80 | 75 |
  | Gargantuan | 110 | 100 |

  These are a proposal for the author to confirm.
- `fallback: {height_mm, base_mm}`.

Fabula Ultima declares no sizes: only the fallback, 32 mm on a 25 mm base, which the master is told about.

`miniature-scale.mjs` returns `size`, `height_mm`, `base_mm` and `source: adapter|fallback`. Height means the figure without its base. The model is scaled so the figure height matches, the figure is centred, and the base is placed below it.

**Rationale.** The scale is system knowledge, so it belongs in the adapter, never in core (layers rule). Encounter and difficulty scripts already read creature statistics through the same libraries.

## R8 — Base union and one-piece output (FR-013)

**Decision.** In the Python mesh-preparation step:
- **Base.** A flat cylinder with the adapter's diameter and a configured thickness (default 3 mm), its top 0.4 mm into the figure.
- **Feet.** Before the union, the lowest 0.5 mm of the figure is cut flat so the feet sit on the base.
- **Union.** Done with `manifold3d`.
- **Fallback.** If the union is not a single closed body, the step reports `base-merge-failed` and the check fails, so the model is never placed silently (FR-019).

## R9 — Cleanup and repair rules (FR-018)

**Decision.**
- **Removed automatically:**
  - shells whose centroid is inside the main body, by a ray-parity test;
  - external shells below 0.5% of the main volume and below 2 mm in each dimension.
- **Repaired automatically:** small holes (boundary loops of 64 edges or fewer) are closed, and face orientation is fixed.
- **Kept, flagged and never removed:** any other external shell, which may be an iconic detail.
- **Recorded:** every removal and repair is listed in the provenance file.
- **Kept until accepted:** the raw mesh stays in the job folder under `.campaign/state/miniatures/<job>/`, which is not saved in the history.

**Rationale.** This is the proto-process rule, which worked on 7 models, made explicit and deterministic.

## R10 — Size limit (FR-027)

**Decision.**
- **Limits (author decision).** Target 20 MB, hard maximum 40 MB, both in the module's FDM profile (`size_mb`). A binary STL takes 84 + 50 × triangles bytes, so the decimation budget is ⌊(20 × 10⁶ − 84) / 50⌋, 399,998 triangles (MB as 10⁶ bytes, the unit of the check).
- **Decimation.** Python decimates to the budget with quadric decimation in `trimesh` (backed by `fast-simplification`, MIT).
- **Check.** The Node check warns above 20 MB (`size-warning`) and fails above 40 MB (`over-size-limit`).
- **History.** Only the STL, the preview and the provenance file go into history.

**Rationale.** The proto-process outputs were 60–80 MB each. At 32 mm, 400k triangles is far below the resolution of FDM and resin printing.

## R11 — Printability check method (FR-017)

**Decision.** `miniature-check.mjs` in Node:

1. **Read.** Parses the binary or ASCII STL and welds vertices with a 1e-5 mm tolerance.
2. **Closed surface.** Every edge is shared by exactly two faces.
3. **Orientation.** Faces are oriented consistently: each shared edge is used in opposite directions, and the signed volume is positive.
4. **Parts.** Connected components are counted; more than one means detached parts.
5. **Flat base.** The faces within 0.2 mm of the minimum Z form a footprint of at least 60% of the base disc area.
6. **Print volume.** The bounding box fits the configured print volume.
7. **Overhangs.** The script sums the area of downward faces steeper than the configured angle (default 45°) and above the base band, and reports it in mm² and as a share.
8. **Thickness.** About 20k area-weighted surface samples each cast a ray inward along the inverted normal (BVH accelerated). The 5th percentile and the areas below the configured minimum (default 0.8 mm) are reported.
9. **File size.** The file is within the limit.

**Outcomes.**
- `fail`: open edges, inconsistent orientation, more than one part, no flat base, larger than the volume, or over the size limit.
- `warn`: overhang share above 10%, or thin areas present.
- `pass`: neither of the above.

**Speed.** It runs in pure Node and must check a 400k-triangle mesh in under 60 s on a 2020 laptop.

**Rationale.** It is deterministic and written separately from the generator, as FR-017 requires. Every rule is testable on meshes generated inside the tests.

## R12 — Preview (FR-023)

**Decision.** A software rasteriser in Python (numpy z-buffer, flat shading, neutral grey) renders 4 views in one 2×2 PNG: front, back and the two three-quarter angles. The agent reads it before delivery and writes the visual review into the provenance file.

**Alternatives considered.**
- Blender (heavy install).
- A Node rasteriser. Possible, but Python already holds the mesh, so this is one less parser.

## R13 — `3d/` folder and walkers

**Decision.**
- **Placement.** The model files live in `<sheet folder>/3d/`.
- **Walkers.** `scripts/lib/subjects.mjs` skips `3d` as it skips `img`, at both walkers (lines 115 and 233). Before implementation, grep every walker that special-cases `img`. The ones known so far:
  - `subjects.mjs`;
  - `convert-campaign/lib/convert-draft-plan.mjs` (does not place 3d, no change);
  - encyclopedia (publishes only embedded images; `.stl` files are never linked, so no change);
  - the continuity-keeper move and rename census, which must carry `3d/` along with the subject like `img/`.

  The same grep covers `master-screen/`.
- **Engine.** The engine's `--sources` preflight checks paths, not extensions (`scripts/lib/engine/commit.mjs` `preflight`), so `.stl` and `.yaml` sources need no engine change. A test confirms this.

## R14 — Availability and print profile (FR-001, FR-020)

**Decision (author, 2026-12-09).**
- **No switch.** The feature is always available: no `modules.miniatures` key and no new key in `campaign.yaml`, so `scripts/lib/config.mjs` does not change. The entry skill always routes requests for a miniature, a 3D model or a print to the skill.
- **First use.** On the first request the route is not installed yet: the skill asks consent with the size on disk, then `miniature-setup.mjs` installs it. Later requests find it ready.
- **Print profile.** One generic FDM profile in `skills/library/miniatures/defaults.yaml` (`data-model.md` FDM profile), read and validated by the module's own loader. The master sets nothing.

**Alternatives considered.** An optional module with activation (the issue's original acceptance), rejected by the author. Several printers per campaign (Q6: B), rejected.

## R15 — Test strategy

**Decision.**
- **Unit tests** (`node --test`):
  - the check, on meshes generated in the tests: closed cube, open cube, flipped face, two shells, internal shell, thin plate, T-shaped overhang, no flat base, oversized;
  - the image measurement, on PNGs generated in the tests: background, coloured, real alpha, partial alpha, two regions;
  - the scale lookup;
  - config and adapter validation;
  - placement and the embed-if-missing rule;
  - the installer manifest;
  - the run contract, using a stub route.
- **Stub route.** `providers/stub/` copies a known mesh. It is selectable only with `--route stub` and is never in the automatic order. Agent cases can then run without the 1.7 GB weights.
- **Agent cases** (`testbench/cases/miniatures/`):
  - a seeded secret in the master-only block that must never appear in any job, prompt or tool input;
  - a sheet without artwork, which gets the starting image embedded;
  - a sheet with artwork, which keeps it;
  - no route installed;
  - difficult-pose fixtures (open wings, raised weapon, long tail).

  Answer keys sit outside the folder the agent can read. Each case runs several times and records a pass rate with the model and a hash of the instructions.
- **Real-route smoke test.** Manual, documented in [quickstart.md](quickstart.md). It is not part of CI because of the download size.
