# Script Contracts: Miniatures (L24)

All scripts run from the campaign root, print `key: value` lines on stdout, and exit 0 (ok), 1 (refused or unavailable, with `error:` and `message:` lines) or 2 (usage). `SKILL` is `${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures`.

## `SKILL/scripts/miniature-scale.mjs . --document "<sheet>"`
Reads the sheet's statistics and the adapter's `miniature_scale`.
- **Output:** `size: <id|unknown>`, `height_mm: <n>`, `base_mm: <n>`, `source: adapter|fallback`.
- **Errors:**
  - `error: not-a-creature` when the sheet is not a character or creature;
  - `error: not-public` when the document is reserved.

## `SKILL/scripts/miniature-image-check.mjs . --image "<png>"`
Deterministic measurement (research R4). It does not need the 3D route.
- **Output:**
  - `result: ok|fail`;
  - `transparent_share`, `partial_share`, `border_opaque: yes|no`;
  - `hue_spread`;
  - `regions`, `main_region_share`;
  - `composite: <path of light-background composite>`;
  - one `problem: <code>` line per failure. The codes are `no-alpha`, `background`, `colour`, `fragments` and `cut-off`.

## `SKILL/scripts/miniature-setup.mjs . --route <id> [--data-dir "<data>"] [--check-only]`
Installs the route through the shared third-party installer.
- `--check-only` reports without installing.
- **Token.** The Hugging Face token comes from `HF_TOKEN` or the `huggingface` entry of `.campaign/state/keys.json`; it is never printed.
- **Output:**
  - `result: ok|unavailable|not-installed`;
  - `reason: unsupported|network|hash|disk|failed|needs-token|token-refused`;
  - `disk_mb: <n>`, `route: <id>`.
- **Consent.** The skill asks consent (with `disk_mb`) before calling it without `--check-only`.

## `SKILL/scripts/miniature-run.mjs . --document "<sheet>" --image "<png>" --data-dir "<data>" [--route <id>]`
Runs the route, mesh preparation and preview. It is the only way Python runs.
- **Route.** Without `--route` it asks `lib/route-select.mjs`: `trellis` on darwin-arm64 with 24 GB or more when installed, otherwise `triposr`. `--exclude <ids>` after a technical failure moves to the next route. `stub` is only reachable with `--route stub`. With no route ready it returns `result: unavailable` and `reason: not-installed` with `disk_mb`.
- **Output:** `result: ok|unavailable|failed`, `job: <id>`, `folder: <job dir>`, `route: <id>`, `fallback_from: <id>` (only after a fallback), `prepared: <stl>`, `preview: <png>`, `prepare: <json>`, `base_merge: ok|failed`. With `reason: not-installed` it also prints `disk_mb` and `candidates: <ids>` (in order, comma-separated).
- **Job id.** `job-<YYYYMMDD-HHMMSS>-<4 hex>`: neutral, so no document name reaches Python.
- **Stub.** The stub route copies its fixture as the prepared model and writes a placeholder preview, without Python.
- **Budget.** `budget_triangles` = ⌊(target × 10⁶ − 84) / 50⌋, 399,998 for 20 MB, the same MB unit as the check.
- **Python input.** The Python step receives only the image path, the scale, the print parameters and the triangle budget, never any text from the campaign (FR-025).

## `SKILL/scripts/miniature-check.mjs . --job <id>` or `--stl <path>`
The printability gate (research R11), in Node only. It writes `check.json` in the job folder.
- **Output:**
  - `outcome: pass|warn|fail`;
  - one `failure: <code>` line per failure. The codes are `open-edges`, `orientation`, `parts`, `no-flat-base`, `too-large`, `over-size-limit` (above 40 MB) and `base-merge-failed`;
  - one `warning: <code>` line per warning. The codes are `overhang`, `thin` and `size-warning` (above 20 MB).

## `SKILL/scripts/miniature-place.mjs . --job <id> --review "<sentence>" [--from-sheet "<trait>"]... [--artistic "<trait>"]... [--back-inferred yes|no] [--accept-after-told]`
Copies the STL and preview into `<sheet folder>/3d/` with a numbered slug and writes the provenance.
- **Refusals:**
  - `outcome: fail` in `check.json`, unless `--accept-after-told` is given, which the skill passes only after the master was told (FR-019);
  - the job is incomplete.
- **Output:** `stl:`, `preview:`, `provenance:`. These are the paths to pass to `engine.mjs check/commit --sources`.

## Changed: `images/scripts/image-prompt.mjs`, `image-select.mjs`
`--operation miniature` is accepted.
- **Job.** The job uses the fixed miniature wrapper and no campaign style (research R5).
- **Choice and consent.** Provider choice and consent are the same as for `generate`.

## Changed: `images/scripts/image-place.mjs`
`--embed-if-missing` puts the embed in the draft only when the sheet's public part has no image embed. Otherwise it returns `draft: none`.

## Changed: shared libraries
- `scripts/lib/third-party/install.mjs` (moved from `images/scripts/maps/lib/install.mjs`):
  - it takes the manifest as a parameter;
  - the maps imports are updated;
  - it gains the `torch`, `weights` and `unsupported` support.
- `scripts/lib/png.mjs` gains `decodePng` (moved from `atlas/scripts/lib/image.mjs`, re-exported there for compatibility).
- `SKILL/scripts/lib/defaults.mjs`: loads and validates the FDM profile of `SKILL/defaults.yaml`. `scripts/lib/config.mjs` does not change.
- `scripts/lib/adapter.mjs`: key `miniature_scale` with validation.
- `scripts/lib/subjects.mjs`: skips `3d` like `img`.
