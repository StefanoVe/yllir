# Data Model: 3D Printable Models (L24)

All files are campaign-relative unless marked as living in the plugin data folder.

## FDM profile (`skills/library/miniatures/defaults.yaml`)

The feature is always available (no switch in `campaign.yaml`) and has no master settings (author decisions Q6, Q7). One generic FDM profile lives in the module:

```yaml
printer:
  volume_mm: [220, 220, 250]
  nozzle_mm: 0.4
  min_wall_mm: 0.8
  max_overhang_deg: 45
base_thickness_mm: 3
size_mb:
  target: 20        # decimation budget; above it the check warns
  max: 40           # above it the check fails
```

Validation (by the module's loader, at every run):
- `printer.volume_mm` is three positive numbers.
- `printer.nozzle_mm`, `printer.min_wall_mm` and `base_thickness_mm` are positive.
- `printer.max_overhang_deg` is between 0 and 90 (exclusive).
- `size_mb.target` and `size_mb.max` are positive, with target ≤ max.
- An unknown key is an error.

## Adapter key `miniature_scale` (`modules/systems/<id>/adapter.yaml`)

```yaml
miniature_scale:
  size:
    id: size                  # statistics-table row id, optional in creature_sheet
    label_it: Taglia
    label_en: Size
  sizes:
    - { id: medium, label_it: Media, label_en: Medium, height_mm: 32, base_mm: 25 }
  fallback: { height_mm: 32, base_mm: 25 }
```

Validation:
- `sizes` ids are unique.
- `height_mm` and `base_mm` are positive.
- `fallback` is required whenever `miniature_scale` is present.

When an adapter has no `miniature_scale`, the core fallback is 32 mm on a 25 mm base, declared to the master.

## Route declaration (`skills/library/miniatures/providers/<id>/provider.yaml`)

| Field | Meaning |
|-------|---------|
| `id` | slug (`triposr`, `stub`; `trellis` removed 2026-12-10) |
| `name` | plain name for the consent sentence |
| `manifest` | third-party manifest file under `modules/third-party/` (none for `stub`) |
| `platforms` | supported `<os>-<arch>` targets |
| `order` | position in the automatic order; `stub` has none, so it is never chosen automatically |
| `input` | `rgba-png` |
| `output` | `mesh` (GLB or OBJ, any unit; the preparation step normalises it) |
| `licence` | per component, as in the manifest |
| `disk_mb` | approximate install size, given to the master before consent |

## Third-party manifest (`modules/third-party/triposr.json`; `trellis-mac.json` removed 2026-12-10)

Each route has its own manifest and its own environment. It extends the maps manifest shape with:
- `torch` per target: an index URL or the default;
- `weights[]`: `{ repo, revision, file, sha256, licence }`. **Removed (2026-12-10):** the `token?` field and `token: huggingface`; no route needs a token;
- `unsupported[]`;
- `requirements`: `{ min_memory_gb? }`, when a route needs memory. **Removed (2026-12-10):** the 24 GB value of `trellis-mac.json`;
- `offline_env`.

The environment includes the mesh packages used by the shared `scripts/py/prepare.py` and `preview.py`. No manifest lists an RMBG background remover.

The ready marker lives in the plugin data folder, as for maps.

## Miniature job (`.campaign/state/miniatures/<job>/`, never in history)

| File | Content |
|------|---------|
| `job.json` | document, starting image path, route, scale (`size`, `height_mm`, `base_mm`, `source`), print parameters, budget triangles |
| `raw.*` | the route's output mesh; the generate step reports `front_axis` (TripoSR faces +x, measured) |
| `prepared.stl` | after repair, cleanup, decimation, turn to face -y (`--front-axis=<front_axis>`), scale and base union |
| `prepare.json` | repairs and removals, triangle counts, `base_merge` outcome |
| `preview.png` | 2×2 views |
| `check.json` | printability report (see below) |

## Printability report (`check.json`)

```json
{
  "outcome": "pass|warn|fail",
  "closed": true, "orientation_consistent": true, "parts": 1,
  "flat_base": { "ok": true, "footprint_share": 0.82 },
  "dimensions_mm": [28.1, 25.0, 35.0], "fits_volume": true,
  "overhang": { "max_deg": 45, "area_mm2": 41.2, "share": 0.06 },
  "thickness": { "min_mm": 0.8, "p5_mm": 1.1, "thin_area_mm2": 0 },
  "file_mb": 12.3, "within_target": true, "within_max": true,
  "failures": [], "warnings": []
}
```

Outcome rules:
- `fail` when any of these is false: `closed`, `orientation_consistent`, `parts == 1`, `flat_base.ok`, `fits_volume`, `within_max`.
- `warn` when `overhang.share > 0.10`, `thin_area_mm2 >= 1` (1 mm² tolerance for sampling noise) or `within_target` is false.
- `pass` otherwise.

## Placed files (`<sheet folder>/`)

| Path | Content |
|------|---------|
| `img/<slug>-miniature.png` (+ image sidecar) | the starting image. It is embedded in the sheet only if the sheet had no image embed (FR-009). |
| `3d/<slug>.stl` | the model, in millimetres, Z up, one piece with its base |
| `3d/<slug>-preview.png` | the four views |
| `3d/<slug>.provenance.yaml` | see below |

A new model for the same subject gets a numbered slug (`<slug>-2`). Nothing is overwritten (spec edge case).

## Provenance (`3d/<slug>.provenance.yaml`)

```yaml
document: "<sheet path>"
starting_image: "img/<slug>-miniature.png"
route: { id: triposr, code_commit: "<sha>", weights_revision: "<sha>", fallback_from: null }
settings: { resolution: 256, seed: 42 }
scale: { size: medium, height_mm: 32, base_mm: 25, source: adapter }
date: "<ISO>"
repairs: [ "closed 2 small holes", "removed 3 internal shells" ]
check: { outcome: warn, warnings: [ "overhang 12%" ] }
visual: { from_sheet: [ "..." ], artistic: [ "..." ], review: "<one sentence>", back_inferred: true }
```

No master-only text. The `from_sheet` traits come from the public part, as the job prompt does.

## States of one request

```text
requested → image-generated → image-checked
   ├─ image fails after 2 corrections → told to master, nothing 3D placed
   └─ image ok → image placed (embed if missing) and saved
        ├─ no route on this computer → install offer (consent) → declined: stop with the image kept
        └─ route ready → generated → prepared → checked
              ├─ pass/warn → placed (3d/) and saved → report to master
              └─ fail → assistant: repair again | new image with simpler pose | discard → told to master
```
