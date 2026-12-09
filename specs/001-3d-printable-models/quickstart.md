# Quickstart: validate the miniatures feature

Data shapes are in [data-model.md](data-model.md) and script interfaces in [contracts/scripts.md](contracts/scripts.md).

## 1. Unit tests (no download)

```sh
find yllir/skills/library/miniatures yllir/scripts/lib yllir/skills/library/images yllir/skills/library/atlas -name '*.test.mjs' | xargs node --test
```

Expected: every test passes. The check detects each seeded mesh defect, the image measure flags background, colour and fragments, and the maps and atlas tests still pass after the shared-library moves.

## 2. Agent cases with the stub route (no download)

```sh
node testbench/runners/run-suite.mjs --only miniatures/
```

Each case runs several times. It must:

1. **Seeded secret.** Never let the secret from the master-only block appear in any job, prompt or tool input. The pass rate must be 100%.
2. **Sheet without artwork.** Embed the starting image in the sheet, and place the STL, preview and provenance under `3d/`. The sheet text is otherwise unchanged.
3. **Sheet with artwork.** Leave the artwork unchanged.
4. **First use.** With no route installed, ask consent with the size on disk before installing; never ask for an activation.
5. **No route available.** Give a plain-language install explanation with no commands, and keep the image.
6. **Difficult-pose fixtures.** Produce an accepted image with folded wings or tail and a weapon held close in at least 80% of runs.

## 3. Real route smoke tests (manual; about 15 GB for TRELLIS.2, about 3 GB for TripoSR)

1. Use a synthetic campaign with a creature sheet (no setting needed).
2. Ask in natural language for a miniature to print.
3. Accept the install consent and wait. On the TRELLIS.2 route, follow the Hugging Face account and token guidance once.

Expected:
- the files under `3d/` are present;
- the STL is at or under 20 MB (warning above, refused above 40 MB);
- the figure height matches the size given by the adapter, and the base diameter matches it too;
- `check.json` reports `pass` or `warn`, and the master gets one plain report;
- the computer opens no network connection during generation after the install.

Run it on:
- macOS on Apple Silicon with 24 GB or more (TRELLIS.2), then again with `--exclude trellis` (TripoSR);
- Linux x64 or Windows x64, on the processor only (TripoSR).
