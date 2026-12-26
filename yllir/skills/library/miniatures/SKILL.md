---
name: miniatures
description: Library skill. Turns a character, a creature, an object, or a prop held or worn by a creature (for example a cane) into a 3D printable miniature in one piece: a monochrome starting image in a print-friendly pose made through the images skill, then a model made on this computer, checked for printability and saved next to the sheet. Invoked by the entry skill when the master asks for a miniature, a 3D model or something to print of a character, creature, object or prop.
user-invocable: false
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-scale.mjs" *), Bash(node */skills/library/miniatures/scripts/miniature-scale.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-image-check.mjs" *), Bash(node */skills/library/miniatures/scripts/miniature-image-check.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-setup.mjs" *), Bash(node */skills/library/miniatures/scripts/miniature-setup.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-run.mjs" *), Bash(node */skills/library/miniatures/scripts/miniature-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-check.mjs" *), Bash(node */skills/library/miniatures/scripts/miniature-check.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-place.mjs" *), Bash(node */skills/library/miniatures/scripts/miniature-place.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-views.mjs" *), Bash(node */skills/library/miniatures/scripts/miniature-views.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-fidelity.mjs" *), Bash(node */skills/library/miniatures/scripts/miniature-fidelity.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/image-probe.mjs" *), Bash(node */skills/library/images/scripts/image-probe.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/image-select.mjs" *), Bash(node */skills/library/images/scripts/image-select.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/image-prompt.mjs" *), Bash(node */skills/library/images/scripts/image-prompt.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/providers/comfyui/scripts/comfyui-run.mjs" *), Bash(node */skills/library/images/providers/comfyui/scripts/comfyui-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/providers/codex/scripts/codex-run.mjs" *), Bash(node */skills/library/images/providers/codex/scripts/codex-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/providers/openai/scripts/openai-run.mjs" *), Bash(node */skills/library/images/providers/openai/scripts/openai-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/command-run.mjs" *), Bash(node */skills/library/images/scripts/command-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/http-run.mjs" *), Bash(node */skills/library/images/scripts/http-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/image-place.mjs" *), Bash(node */skills/library/images/scripts/image-place.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/provider-check.mjs" *), Bash(node */skills/library/images/scripts/provider-check.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/providers/generate2dmedia/scripts/g2dmedia-run.mjs" *), Bash(node */skills/library/images/providers/generate2dmedia/scripts/g2dmedia-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/maps/maps-setup.mjs" *), Bash(node */skills/library/images/scripts/maps/maps-setup.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/maps/maps-run.mjs" *), Bash(node */skills/library/images/scripts/maps/maps-run.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/maps/map-job.mjs" *), Bash(node */skills/library/images/scripts/maps/map-job.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/maps/map-uvtt.mjs" *), Bash(node */skills/library/images/scripts/maps/map-uvtt.mjs *), Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.mjs" *), Bash(node */scripts/engine.mjs *), Read, Write, Edit, Glob, Grep
---

# Miniatures

You are the AUTHOR. A miniature turns a character, creature or object sheet into a figure you can print: one piece with its base (a prop has no base), made from a single monochrome image. A prop is an object that a creature holds or wears (for example «the cane of the old wizard»): its miniature is made from the creature's sheet and is named after the prop. The image is made through the images skill, the model is made on this computer either by a script that you write (first choice) or by an image-to-3D tool that the setup installs once, never named to the master, and the result is checked for printability and for fidelity to the reference image (the reviewer, Step 7b), then saved next to the sheet. Run commands from the campaign root (the folder that contains `campaign.yaml`), exactly as written, with nothing added. Words for the master come from the lexicon: never say a technical term. The image-to-3D route needs several minutes for each model (hunyuan3d about 6 to 10 minutes), so the master is told that it may take a while (Step 6).

**Rules.**
- Only the PUBLIC part of the sheet goes to the image service: the images scripts build the job, and you never add anything to it.
- The Sculta script contains only public sheet details: the public description, the sheet size and the starting image. Never any master-only text.
- Nothing from a master-only block goes to any service or tool: not to an image service, not to the model tool, not to a web search.
- Never install, download or run Python yourself. Python runs only through `miniature-run.mjs`, and tools are installed only through `miniature-setup.mjs`, and only after the master's yes.
- Never name a service or tool (TripoSR...) to the master, except in the image consent sentence that the images skill gives.
- Files are written only by scripts, and saved only through the engine.
- The sheet text never changes, except the image embed that `image-place.mjs` places (Step 5).
- At most 2 corrective image attempts.
- Never skip Step 7b, not even for a prop. The reviewer decides acceptance, not you; when it answers `refine`, the master decides, and you always ask.
- At most 4 fidelity attempts in total: the limit is `fidelity.max_attempts` in `defaults.yaml`, and the record gives `next: give-up` when it is reached.
- Never switch to another image service because of a poor result, and never offer one: a switch is only for a technical failure of the service, as the images skill says.
- Only one miniature at a time. For several at once, ask one confirmation question first.

## Steps

**Step 1 — Document.** Identify the DOCUMENT: the campaign-relative path of the sheet the master means. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.mjs" query . find "<the name the master used>"` and read its result, or use Glob in the campaign folders. Also identify PROP: when the master asks for something a creature holds or wears, PROP is its name (for example «cane»), and the DOCUMENT is then the creature's sheet. For an object sheet there is no PROP. If two sheets are plausible, ask ONE question naming both by title, and stop. If the master asks for several miniatures at once, ask for confirmation first and make them one at a time.

**Step 2 — Is this an answer?** Look at your previous message in this conversation. If it was a question of this tool, take the master's answer and continue from the step that asked it:
- an install consent: Step 6 (its install branch runs the setup on a yes, and on a no it offers the next route or stops);
- a choice after a failed model: Step 9;
- a choice to refine or keep the model [refine or keep]: Step 7b, point (e);
- a choice of length for a prop [prop measure]: Step 3 with `--real-cm`;
- an image-service consent: follow images Step 2 (it records the consent), then run Step 3 again and continue to Step 4.
If the previous message was not a question of this tool, go to Step 3.

**Step 3 — Scale.** Run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-scale.mjs" . --document "<DOCUMENT>"`, adding `--prop "<PROP>"` only when PROP exists. Read the line `subject`.
- `subject: creature`: read the lines `size`, `height_mm`, `base_mm` and `source`; keep them.
- `subject: prop`: read `length_mm`, `real_cm`, `source` and `name`; keep them. If the output has `needs: measure` (no `length_mm`), ask the master ONE multiple-choice question with the fixed sentence [prop measure], with `<prop>` = `name`. Take the master's choice as a real length in cm (30, 60, 100, 150 or 250) and run the same command again adding `--real-cm <n>`. Read `length_mm`, `real_cm` and `source` from that output and keep them.
- `error: not-a-subject`: say the fixed sentence «Non sono riuscito a completare questa operazione. Non è stato perso nulla: possiamo riprovare.» (English: «I could not complete this operation. Nothing was lost: we can try again.») and stop.
- `error: not-public`: say the fixed sentence [reserved document] and stop.
- any other `error:`: say the fixed sentence «Non sono riuscito a completare questa operazione. Non è stato perso nulla: possiamo riprovare.» (English: «I could not complete this operation. Nothing was lost: we can try again.») and stop.

**Step 4 — Image.** Read `${CLAUDE_PLUGIN_ROOT}/skills/library/images/SKILL.md` with the Read tool, then run its Steps 3 to 6 with OPERATION `miniature`: the Step 5 command is `node "${CLAUDE_PLUGIN_ROOT}/skills/library/images/scripts/image-prompt.mjs" . --document "<DOCUMENT>" --operation miniature`, adding `--prop "<PROP>"` when the subject is a prop of a creature, and `--request` only for a pose correction. The starting image is the base and the reference of the model for every subject. For a prop, the printable image shows the single object, with its thin parts connected. There is no style question for a miniature: skip the style part. Images Step 7 is replaced by the judging below, so its corrections do not run.

Then the judging (T040):
1. Run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-image-check.mjs" . --image "<IMAGE_RESULT>"`, where IMAGE_RESULT is the campaign-relative path of `result.png` in the job folder. If `result: error`, say the lexicon failure sentence and stop.
2. Read the `result`, `problem` and `composite` lines. Read the picture at the `composite` path with the Read tool.
3. If a problem is `no-alpha` or `background`: run images Steps 4 to 6 once more with OPERATION `remove_background` on that image (IMAGE is that image), then check again (step 1 of this judging).
4. If a problem is `colour`, `fragments` or `cut-off`, or your look at the composite shows a pose that will not print (thin parts sticking out, open wings, a raised weapon far from the body, a long tail in the air): one corrective attempt through the images skill, with a short English pose correction as REQUEST (for example «arms close to the body, weapon held against the chest, wings folded»). Then check again.
5. At most 2 corrective attempts in total. When the image still fails: say the fixed sentence [image not printable] and stop. Nothing 3D is placed. Never switch to another image service because of the result, and never offer one.
6. When `result: ok` and the composite shows a printable pose: go to Step 5. Keep JOB and the image's REVIEW sentence for Step 5.

**Step 5 — Place the image.** Run images Step 8 with OPERATION `miniature`, adding `--embed-if-missing` to its `image-place.mjs` command, so the image is embedded only when the sheet has none. Its REVIEW is one English sentence on what matches the public description. Keep IMAGE as the `image` output line (campaign-relative). Run the engine check and commit exactly as images Step 8 says, with the same `--sources`. Do not run images Step 9: the miniature continues here.

**Step 6 — Route.** Run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-run.mjs" . --document "<DOCUMENT>" --image "<IMAGE>" --data-dir "${CLAUDE_PLUGIN_DATA}"`. For a prop, add `--length-mm <length_mm>` and `--prop "<PROP>"`; a prop uses only the Sculta route (`sculta`): there is no other route and no fallback. Read `result`, `reason`, `disk_mb`, `candidates`, `error` and the other lines.

Before the first run of this step for a miniature, tell the master once, in plain words and in the campaign language, that the 3D model may take a while (several minutes; about 6 to 10 for the image route), then go on. Never name a tool.

To make a finer model of a creature that was made by the image route, the master may ask for more detail: run the same command again with `--resolution <n>`, one step up from the route's default (hunyuan3d starts at 512, triposr at 256), steps of 128, never above 768. The size limit of the check still applies.

1. `result: unavailable`, `reason: not-installed`: say the fixed sentence [install consent], with `<GB>` = `disk_mb` divided by 1024, one decimal, never less than 0.1, and stop. The `candidates` line lists the routes in order, comma-separated: CANDIDATES is that list. When the first candidate is `hunyuan3d`, say the fixed sentence [hunyuan notice] in the same message, right after [install consent].
   - On a yes: run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-setup.mjs" . --route <first id of CANDIDATES> --data-dir "${CLAUDE_PLUGIN_DATA}"`, then read its lines:
     - `result: ok`: run Step 6 again;
     - `reason: unsupported`: if more CANDIDATES remain, run the setup for the next one; otherwise say [no 3D on this computer] and stop;
     - `reason: network`: say [install network] and stop;
     - `reason: hash`, `reason: disk` or `reason: failed`: say [install failed] and stop.
   - On a no: if CANDIDATES has another route after the declined one, run Step 6 again with `--exclude <DECLINED>`, where DECLINED is every route declined so far for this miniature, comma-separated (the one just declined included). The run then offers the next candidate: ask its consent as in this branch. Only when no candidate remains, say [3D declined] and stop. The image is already saved.
2. `result: unavailable`, `reason: unsupported`: say [no 3D on this computer] and stop. The image is kept.
3. `result: failed`: `error: no-alpha` goes back to the judging of Step 4 once; `error: network` says [install network] and stops; any other `error:` says [3D failed] and stops.
4. `result: needs-script` (route `sculta`): keep `job`, `folder`, `script`, `reference`, `height_mm`, `base_mm` and `base_thickness_mm`. For a prop, the lines are `subject: prop`, `length_mm` and `name` instead (no height, base or base thickness).
   - Read `${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/providers/sculta/script-guide.md` with the Read tool (for a prop, its section «Props and objects»), and the picture at `reference` with the Read tool.
   - Write the script with the Write tool to the `script` path, following the guide: only the public part of the sheet, its size and the picture.
   - Run the same command as the first call, plus `--job <JOB>` (the second call). Read `result`, `error` and `message`.
   - `result: ok`: go to Step 7 with the values of branch 5.
   - `result: failed` with `error:` script-missing, script-error, not-closed, not-on-ground, wrong-height or wrong-base: correct the script as the guide says (the line named in `message`, or the measure named), then run the second call again. At most 3 corrections in total.
   - For a prop, after 3 corrections, or with `result: failed` and any other `error:`: say the fixed sentence [3D failed] and stop. Nothing else is tried.
   - Otherwise, after 3 corrections, or with `result: failed` and any other `error:`: run the same command with `--exclude sculta` (a new job with the next route) and read its result from this Step.
5. `result: ok`: keep `job`, `folder`, `route` and `fallback_from` (when printed). Go to Step 7.

**Step 7 — Check.** Run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-check.mjs" . --job <JOB>`. Keep the `outcome` line and every `failure` and `warning` line. `outcome: pass` or `warn` goes to Step 7b. `outcome: fail` goes to Step 9.

**Step 7b — Fidelity.** The model must match the reference image, in details, pose and style. For each attempt of this miniature keep its JOB and its three scores (details, pose, style); the first attempt is the job of Step 6. Keep a running number ATTEMPT for this miniature: 1 for the first attempt, then 2, 3... counted across every job, so that a retry on a new job still counts.
(a) Run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-views.mjs" . --job <JOB> --reference <IMAGE>`. Read `result`. On `result: error`, say the lexicon failure sentence and stop. Otherwise keep the `sheet` line (the campaign-relative path of the sheet image).
(b) Launch `yllir:miniature-reviewer` through the Agent tool (its instructions are in `${CLAUDE_PLUGIN_ROOT}/agents/miniature-reviewer.md`; if your tool has no named agents, start a sub-agent, tell it to read that file first and follow it exactly), with exactly these keys and real values: `CAMPAIGN_ROOT` (the absolute path of the campaign folder), `REFERENCE` (= IMAGE), `SHEET` (= the `sheet` line), `ROUTE` (the route of Step 6) and `ATTEMPT` (the running number ATTEMPT of this attempt). Its answer is one JSON object: keep `verdict`, the `score` and `note` of details, pose and style, and the `corrections`.
(c) Record it: run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-fidelity.mjs" . --job <JOB> --verdict <verdict> --details <n> --pose <n> --style <n> --note "<one sentence>" --attempt <ATTEMPT>`, where the note is one short English sentence that names the main difference (or none), and ATTEMPT is the running number of this attempt. Read the `attempt` and `next` lines. On `error:`, say the lexicon failure sentence and stop.
(d) Act on `next`:

- `next: accept`: go to Step 8 with JOB.
- `next: ask`: the model is faithful enough except for some details. Keep JOB, IMAGE, ROUTE, ATTEMPT, the scores and the corrections, send the master the fixed sentence [refine or keep] and stop. `<subject>` is the title of the sheet, or the prop's `name`; `<missing>` is the details of the corrections, in plain words and in the campaign language; `<picture>` is the absolute path of the `sheet` image of point (a), between angle brackets when it contains spaces. Never choose for the master. The answer is handled in point (e).
- `next: retry`: make a new attempt.
  - Script route (`ROUTE` is `sculta`): rewrite the script at the `script` path of Step 6 with the reviewer's corrections, changing only the parts they name (see the Sculta guide, «When the reviewer sends it back»). Then run the second call of Step 6 again, with the same `--job <JOB>`. When it gives `result: ok`, run Step 7 and this step again on the same job.
  - Image-to-3D route (any other `ROUTE`): run Step 6 again, adding `--seed <n>` with a different integer each time. From the third attempt on, also add `--resolution` one step up from the route's default (hunyuan3d starts at 512, triposr at 256), steps of 128, never above 768. Step 6 gives a NEW job. Run Step 7 and this step again on that job.
- `next: give-up`: take as JOB the attempt with the verdict `refine`, if there is one, otherwise any attempt; among several, the one with the highest sum of its three scores (on a tie, the later one). Keep the reviewer's missing parts for Step 11, as the notes of that attempt name them, in plain words. Continue to Step 8 with that JOB.
(e) The master's answer to [refine or keep]:
- keep it as it is: go to Step 8 with the JOB of the question. Do not add the sentence [fidelity limit] in Step 11.
- refine it: make a new attempt, with ATTEMPT increased by 1, always on a NEW job, so that the version the master saw is never overwritten. If the master named something to fix, add it to the corrections. On the script route (`sculta`), run the first call of Step 6 again without `--job`, adding `--route sculta`; read the script of the old job with the Read tool, and write it to the new `script` path with only the parts named by the corrections changed; then go on as Step 6, branch 4. On an image-to-3D route, do as in `next: retry`. Then run Step 7 and this step again on the new job. If the new attempt cannot be made or fails the check of Step 7, do not go to Step 9: go to Step 8 with the JOB of the question and add the sentence [fidelity limit] in Step 11.

(f) The master is never told about the reviewer, the views or the attempts. Apart from the question of point (e), only the final result is reported, and on give-up what is missing.

**Step 8 — Look.** Read `<folder>/preview.png` with the Read tool. Compare it with the sheet's public description and with the image. List:
- FROM_SHEET: the visible traits that come from the sheet, as short English phrases;
- ARTISTIC: the traits that are artistic completions (for example the back of the figure);
- BACK_INFERRED: `yes` when the back was inferred, otherwise `no`;
- REVIEW: one English sentence naming the details that were simplified or lost.

**Step 9 — Fail.** When `outcome: fail`, say the fixed sentence [model failed] with `<reasons>`: translate each failure code into plain words with the lexicon. `open-edges`, `orientation`, `parts` and `base-merge-failed` mean «the model is not one closed solid piece»; `no-flat-base` means «it does not stand flat»; `too-large` means «it does not fit the printer»; `over-size-limit` means «the file is too heavy». Then decide yourself, in this order:
- (a) once, run Step 6 again with `--route <the same route>` (a new generation); for a sculta job, correct the script once more and run the second call (Step 6, branch 4) instead, and if that does not pass, run Step 6 again with `--exclude sculta`;
- (b) back to Step 4 with a simpler pose;
- (c) discard: say [model discarded] and stop.

Whatever is chosen, the new model goes through Step 7, then Step 7b, before Step 8.

Use `--accept-after-told` in Step 10 only after the master was told and you decide to keep a failed model anyway. Never otherwise.

**Step 10 — Place.** Run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/miniatures/scripts/miniature-place.mjs" . --job <JOB> --review "<REVIEW>"`, with one `--from-sheet "<trait>"` for each FROM_SHEET trait, one `--artistic "<trait>"` for each ARTISTIC trait, `--back-inferred <yes|no>`, and `--accept-after-told` only as Step 9 allows. Read the `stl`, `preview` and `provenance` lines; these are SOURCES.
- Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.mjs" check . --sources "<stl>,<preview>,<provenance>"`. If it exits 1, say the lexicon failure sentence and stop.
- Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/engine.mjs" commit . --sources "<stl>,<preview>,<provenance>" --message "<campaign language: Miniatura di <title>>"`. If it exits 1, say the lexicon failure sentence and stop.
- If `miniature-place.mjs` exits 1, say the lexicon failure sentence and stop.

**Step 11 — Report.** Send the master one message in the campaign language, from [model ready]: 2 to 4 sentences. For a creature, say the subject, the height in mm and the base size (`height_mm` and `base_mm` from Step 3). For a prop, use the sentence [prop ready] instead: `<subject>` is the prop's `name`, `<length>` is `length_mm`, and `<check>` and `<simplified>` are filled as below. In both cases say the check in plain words (pass: ready to print; warn: the share of overhang as a percentage that may need supports, and thin parts that may break), what was simplified (REVIEW), that the back was inferred when BACK_INFERRED is yes, and that the file is next to the sheet. Never say file names, tool names or technical words. After a give-up of Step 7b, or a refinement that failed (Step 7b, point (e)), add the sentence [fidelity limit] right after the ready sentence, with `<missing>` the parts the reviewer found missing, in plain words.

## Fixed sentences

Use these sentences as they are. Italian first, English second, from the table «Fixed sentences for miniatures» of the lexicon.

| Situation | Sentence |
|---|---|
| The master must choose the real length of a prop | [prop measure] |
| The sheet is reserved to the master | [reserved document] |
| The tools must be installed, and the master has not said yes yet | [install consent] |
| The first route to install is hunyuan3d: its licence notice, in the same message as the install consent | [hunyuan notice] |
| The master said no to the install | [3D declined] |
| This computer cannot make the model at all | [no 3D on this computer] |
| No internet connection for the first setup | [install network] |
| The setup did not finish | [install failed] |
| The model making failed | [3D failed] |
| No picture in a pose that prints, after 2 corrections | [image not printable] |
| The model failed the check and the master is told | [model failed] |
| The model is ready but the fidelity loop gave up: the missing parts follow the ready sentence | [fidelity limit] |
| The model is faithful except for some details: the master chooses whether to refine it | [refine or keep] |
| The assistant discarded the model | [model discarded] |
| The model is ready | [model ready] |
| The prop model is ready | [prop ready] |
| Any other error that stops the operation | the lexicon sentence «Non sono riuscito a completare questa operazione…» |
