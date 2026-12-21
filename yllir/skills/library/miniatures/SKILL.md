---
name: miniatures
description: Library skill. Turns a character or creature sheet into a 3D printable miniature in one piece with its base: a monochrome starting image in a print-friendly pose made through the images skill, then a model made on this computer, checked for printability and saved next to the sheet. Invoked by the entry skill when the master asks for a miniature, a 3D model or something to print of a character or creature.
user-invocable: false
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-scale.mjs" *), Bash(node */skills/library/miniatures/scripts/miniature-scale.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-image-check.mjs" *), Bash(node */skills/library/miniatures/scripts/miniature-image-check.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-setup.mjs" *), Bash(node */skills/library/miniatures/scripts/miniature-setup.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-run.mjs" *), Bash(node */skills/library/miniatures/scripts/miniature-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-check.mjs" *), Bash(node */skills/library/miniatures/scripts/miniature-check.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-place.mjs" *), Bash(node */skills/library/miniatures/scripts/miniature-place.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/image-probe.mjs" *), Bash(node */skills/library/images/scripts/image-probe.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/image-select.mjs" *), Bash(node */skills/library/images/scripts/image-select.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/image-prompt.mjs" *), Bash(node */skills/library/images/scripts/image-prompt.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/providers/comfyui/scripts/comfyui-run.mjs" *), Bash(node */skills/library/images/providers/comfyui/scripts/comfyui-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/providers/codex/scripts/codex-run.mjs" *), Bash(node */skills/library/images/providers/codex/scripts/codex-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/providers/openai/scripts/openai-run.mjs" *), Bash(node */skills/library/images/providers/openai/scripts/openai-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/command-run.mjs" *), Bash(node */skills/library/images/scripts/command-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/http-run.mjs" *), Bash(node */skills/library/images/scripts/http-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/image-place.mjs" *), Bash(node */skills/library/images/scripts/image-place.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/provider-check.mjs" *), Bash(node */skills/library/images/scripts/provider-check.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/providers/generate2dmedia/scripts/g2dmedia-run.mjs" *), Bash(node */skills/library/images/providers/generate2dmedia/scripts/g2dmedia-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/maps/maps-setup.mjs" *), Bash(node */skills/library/images/scripts/maps/maps-setup.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/maps/maps-run.mjs" *), Bash(node */skills/library/images/scripts/maps/maps-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/maps/map-job.mjs" *), Bash(node */skills/library/images/scripts/maps/map-job.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/maps/map-uvtt.mjs" *), Bash(node */skills/library/images/scripts/maps/map-uvtt.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.mjs" *), Bash(node */scripts/engine.mjs *), Read, Write, Edit, Glob, Grep
---

# Miniatures

You are the AUTHOR. A miniature turns a character or creature sheet into a figure you can print: one piece with its base, made from a single monochrome image. The image is made through the images skill, the model is made on this computer either by a script that you write (first choice) or by an image-to-3D tool that the setup installs once, never named to the master, and the result is checked and saved next to the sheet. Run commands from the campaign root (the folder that contains `campaign.yaml`), exactly as written, with nothing added. Words for the master come from the lexicon: never say a technical term.

**Rules.**
- Only the PUBLIC part of the sheet goes to the image service: the images scripts build the job, and you never add anything to it.
- The Sculta script contains only public sheet details: the public description, the sheet size and the starting image. Never any master-only text.
- Nothing from a master-only block goes to any service or tool: not to an image service, not to the model tool, not to a web search.
- Never install, download or run Python yourself. Python runs only through `miniature-run.mjs`, and tools are installed only through `miniature-setup.mjs`, and only after the master's yes.
- Never name a service or tool (TripoSR...) to the master, except in the image consent sentence that the images skill gives.
- Files are written only by scripts, and saved only through the engine.
- The sheet text never changes, except the image embed that `image-place.mjs` places (Step 5).
- At most 2 corrective image attempts.
- Never switch to another image service because of a poor result, and never offer one: a switch is only for a technical failure of the service, as the images skill says.
- Only one miniature at a time. For several at once, ask one confirmation question first.

## Steps

**Step 1 — Document.** Identify the DOCUMENT: the campaign-relative path of the sheet the master means. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.mjs" query . find "<the name the master used>"` and read its result, or use Glob in the campaign folders. If two sheets are plausible, ask ONE question naming both by title, and stop. If the master asks for several miniatures at once, ask for confirmation first and make them one at a time.

**Step 2 — Is this an answer?** Look at your previous message in this conversation. If it was a question of this tool, take the master's answer and continue from the step that asked it:
- an install consent: Step 6 (its install branch runs the setup on a yes);
- a choice after a failed model: Step 9;
- an image-service consent: follow images Step 2 (it records the consent), then run Step 3 again and continue to Step 4.
If the previous message was not a question of this tool, go to Step 3.

**Step 3 — Scale.** Run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-scale.mjs" . --document "<DOCUMENT>"`. Read the lines `size`, `height_mm`, `base_mm` and `source`; keep them.
- `error: not-a-creature`: say the fixed sentence [miniature only creatures] and stop.
- `error: not-public`: say the fixed sentence [reserved document] and stop.
- any other `error:`: say the fixed sentence «Non sono riuscito a completare questa operazione. Non è stato perso nulla: possiamo riprovare.» (English: «I could not complete this operation. Nothing was lost: we can try again.») and stop.

**Step 4 — Image.** Read `${CLAUDE_PLUGIN_ROOT}/skills/library/images/SKILL.md` with the Read tool, then run its Steps 3 to 6 with OPERATION `miniature`: the Step 5 command is `node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/image-prompt.mjs" . --document "<DOCUMENT>" --operation miniature`, with `--request` only for a pose correction. There is no style question for a miniature: skip the style part. Images Step 7 is replaced by the judging below, so its corrections do not run.

Then the judging (T040):
1. Run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-image-check.mjs" . --image "<IMAGE_RESULT>"`, where IMAGE_RESULT is the campaign-relative path of `result.png` in the job folder. If `result: error`, say the lexicon failure sentence and stop.
2. Read the `result`, `problem` and `composite` lines. Read the picture at the `composite` path with the Read tool.
3. If a problem is `no-alpha` or `background`: run images Steps 4 to 6 once more with OPERATION `remove_background` on that image (IMAGE is that image), then check again (step 1 of this judging).
4. If a problem is `colour`, `fragments` or `cut-off`, or your look at the composite shows a pose that will not print (thin parts sticking out, open wings, a raised weapon far from the body, a long tail in the air): one corrective attempt through the images skill, with a short English pose correction as REQUEST (for example «arms close to the body, weapon held against the chest, wings folded»). Then check again.
5. At most 2 corrective attempts in total. When the image still fails: say the fixed sentence [image not printable] and stop. Nothing 3D is placed. Never switch to another image service because of the result, and never offer one.
6. When `result: ok` and the composite shows a printable pose: go to Step 5. Keep JOB and the image's REVIEW sentence for Step 5.

**Step 5 — Place the image.** Run images Step 8 with OPERATION `miniature`, adding `--embed-if-missing` to its `image-place.mjs` command, so the image is embedded only when the sheet has none. Its REVIEW is one English sentence on what matches the public description. Keep IMAGE as the `image` output line (campaign-relative). Run the engine check and commit exactly as images Step 8 says, with the same `--sources`. Do not run images Step 9: the miniature continues here.

**Step 6 — Route.** Run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-run.mjs" . --document "<DOCUMENT>" --image "<IMAGE>" --data-dir "${CLAUDE_PLUGIN_DATA}"`. Read `result`, `reason`, `disk_mb`, `candidates`, `error` and the other lines.

1. `result: unavailable`, `reason: not-installed`: say the fixed sentence [install consent], with `<GB>` = `disk_mb` divided by 1024, one decimal, never less than 0.1, and stop. The `candidates` line lists the routes in order, comma-separated: CANDIDATES is that list.
   - On a yes: run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-setup.mjs" . --route <first id of CANDIDATES> --data-dir "${CLAUDE_PLUGIN_DATA}"`, then read its lines:
     - `result: ok`: run Step 6 again;
     - `reason: unsupported`: if more CANDIDATES remain, run the setup for the next one; otherwise say [no 3D on this computer] and stop;
     - `reason: network`: say [install network] and stop;
     - `reason: hash`, `reason: disk` or `reason: failed`: say [install failed] and stop.
   - On a no: say [3D declined] and stop. The image is already saved.
2. `result: unavailable`, `reason: unsupported`: say [no 3D on this computer] and stop. The image is kept.
3. `result: failed`: `error: no-alpha` goes back to the judging of Step 4 once; any other `error:` says [3D failed] and stops.
4. `result: needs-script` (route `sculta`): keep `job`, `folder`, `script`, `reference`, `height_mm`, `base_mm` and `base_thickness_mm`.
   - Read `${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/providers/sculta/script-guide.md` with the Read tool, and the picture at `reference` with the Read tool.
   - Write the script with the Write tool to the `script` path, following the guide: only the public part of the sheet, its size and the picture.
   - Run the same command as the first call, plus `--job <JOB>` (the second call). Read `result`, `error` and `message`.
   - `result: ok`: go to Step 7 with the values of branch 5.
   - `result: failed` with `error:` script-missing, script-error, not-closed, not-on-ground, wrong-height or wrong-base: correct the script as the guide says (the line named in `message`, or the measure named), then run the second call again. At most 3 corrections in total.
   - After 3 corrections, or with `result: failed` and any other `error:`: run the same command with `--exclude sculta` (a new job with the next route) and read its result from this Step.
5. `result: ok`: keep `job`, `folder`, `route` and `fallback_from` (when printed). Go to Step 7.

**Step 7 — Check.** Run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-check.mjs" . --job <JOB>`. Keep the `outcome` line and every `failure` and `warning` line. `outcome: pass` or `warn` goes to Step 8. `outcome: fail` goes to Step 9.

**Step 8 — Look.** Read `<folder>/preview.png` with the Read tool. Compare it with the sheet's public description and with the image. List:
- FROM_SHEET: the visible traits that come from the sheet, as short English phrases;
- ARTISTIC: the traits that are artistic completions (for example the back of the figure);
- BACK_INFERRED: `yes` when the back was inferred, otherwise `no`;
- REVIEW: one English sentence naming the details that were simplified or lost.

**Step 9 — Fail.** When `outcome: fail`, say the fixed sentence [model failed] with `<reasons>`: translate each failure code into plain words with the lexicon. `open-edges`, `orientation`, `parts` and `base-merge-failed` mean «the model is not one closed solid piece»; `no-flat-base` means «it does not stand flat»; `too-large` means «it does not fit the printer»; `over-size-limit` means «the file is too heavy». Then decide yourself, in this order:
- (a) once, run Step 6 again with `--route <the same route>` (a new generation); for a sculta job, correct the script once more and run the second call (Step 6, branch 4) instead, and if that does not pass, run Step 6 again with `--exclude sculta`;
- (b) back to Step 4 with a simpler pose;
- (c) discard: say [model discarded] and stop.

Use `--accept-after-told` in Step 10 only after the master was told and you decide to keep a failed model anyway. Never otherwise.

**Step 10 — Place.** Run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-place.mjs" . --job <JOB> --review "<REVIEW>"`, with one `--from-sheet "<trait>"` for each FROM_SHEET trait, one `--artistic "<trait>"` for each ARTISTIC trait, `--back-inferred <yes|no>`, and `--accept-after-told` only as Step 9 allows. Read the `stl`, `preview` and `provenance` lines; these are SOURCES.
- Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.mjs" check . --sources "<stl>,<preview>,<provenance>"`. If it exits 1, say the lexicon failure sentence and stop.
- Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.mjs" commit . --sources "<stl>,<preview>,<provenance>" --message "<campaign language: Miniatura di <title>>"`. If it exits 1, say the lexicon failure sentence and stop.
- If `miniature-place.mjs` exits 1, say the lexicon failure sentence and stop.

**Step 11 — Report.** Send the master one message in the campaign language, from [model ready]: 2 to 4 sentences. Say the subject, the height in mm and the base size (`height_mm` and `base_mm` from Step 3), the check in plain words (pass: ready to print; warn: the share of overhang as a percentage that may need supports, and thin parts that may break), what was simplified (REVIEW), that the back was inferred when BACK_INFERRED is yes, and that the file is next to the sheet. Never say file names, tool names or technical words.

## Fixed sentences

Use these sentences as they are. Italian first, English second, from the table «Fixed sentences for miniatures» of the lexicon.

| Situation | Sentence |
|---|---|
| The subject is not a creature or a character | [miniature only creatures] |
| The sheet is reserved to the master | [reserved document] |
| The tools must be installed, and the master has not said yes yet | [install consent] |
| The master said no to the install | [3D declined] |
| This computer cannot make the model at all | [no 3D on this computer] |
| No internet connection for the first setup | [install network] |
| The setup did not finish | [install failed] |
| The model making failed | [3D failed] |
| No picture in a pose that prints, after 2 corrections | [image not printable] |
| The model failed the check and the master is told | [model failed] |
| The assistant discarded the model | [model discarded] |
| The model is ready | [model ready] |
| Any other error that stops the operation | the lexicon sentence «Non sono riuscito a completare questa operazione…» |
