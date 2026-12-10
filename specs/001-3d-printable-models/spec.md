# Feature Specification: 3D Printable Models from a Sheet (L24)

**Feature Branch**: `main` (no feature branch; spec directory `specs/001-3d-printable-models`)

**Created**: 2026-12-09

**Status**: Draft

**Input**: User description: "issue #11" — StefanoVe/yllir#11 "3D printable models (L24): decide tools and build", including the author's comment: "If a character artwork is missing, the printer friendly, generated artwork must also be set as that character's official artwork in its sheet."
Prior art to refine and adapt: the author's proto-process from a real campaign (a local "character-to-fdm" skill and its runs, November 2026).

## Clarifications

### Session 2026-12-09

- Q: Which tool route is acceptable for step 2? → A: B — a lighter route that runs without an NVIDIA graphics card, Mac included; GPU-only tools are not the required route.
- Q: Which model shape? → A: C — a full figure in the round.
- Q: One piece or separate base? → A: A — one piece, base included.
- Follow-up (from the proto-process): one near-frontal three-quarter image is enough for a full figure; the tool infers the volume and the back is declared as inferred (issue Q4).

### Session 2026-12-09 (second round)

- Q4 views → one view (confirmed).
- Q5 format → STL only.
- Q6 printer → a generic FDM printer, with no printer parameters for the master to set; the profile is fixed in the module.
- Q7 activation → always available, no switch; the tools install themselves on first use, with consent.
- Size limit → warning above 20 MB, error above 40 MB.
- D&D 2024 size table (research R7) → confirmed.
- Hunyuan3D-2 → not used: its licence does not apply in the EU (research R1). After evaluating permissive routes (option B, research R1b), the author chose TRELLIS.2 on Apple Silicon Macs with 24 GB or more, and TripoSR everywhere else and as last fallback. The master creating a free Hugging Face account for the gated DINOv3 conditioner was accepted. **Removed (2026-12-10):** the TRELLIS.2 route and its Hugging Face account; TripoSR is the only route (see Session 2026-12-10).

### Session 2026-12-10

- Q: Keep TRELLIS.2 as a route? → A: removed. It cannot be tested on the available hardware (the development Mac has 16 GB). TripoSR (MIT, every OS) is the only real 3D route. The `stub` test route stays, for the testbench only, forced with `YLLIR_MINIATURE_ROUTE=stub`.
- **Removed (2026-12-10):** the Hugging Face account, the token stored under `huggingface` in `.campaign/state/keys.json`, the gated DINOv3 licence, the `needs-token` and `token-refused` setup reasons, the token guidance and the token support of the shared installer. No route needs a token.
- The route's generate step reports `front_axis`. TripoSR faces +x (measured). The preparation step turns the model to face -y, the preview front, with `--front-axis=<axis>`.
- The stub route builds its mesh from the silhouette of the input picture (extruded voxels, one closed part, 30 mm tall) and uses the input picture as its preview. It no longer copies a fixed cylinder.
- The difficult-pose testbench case checks D1 and D2 only. **Removed (2026-12-10):** D3 (an STL exists): the fake picture cannot be a harpy, so the agent rightly refuses it.
- Hunyuan3D-2 stays excluded.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Get a printable miniature of a character or creature (Priority: P1)

The game master, inside their campaign, asks in plain words for a miniature of a character or creature ("make me a 3D model of the ogre chief to print"). The assistant first produces a clean, single-colour image of the subject in a pose that prints well, then turns it into a printable model file, checks it for printability, saves it next to the sheet with a preview picture, and tells the master in plain words what came out and anything they should know before printing.

**Why this priority**: This is the whole value of the feature: a printable miniature from a sheet the master already has, without the master knowing anything about 3D tools.

**Independent Test**: On a synthetic campaign with a model-making tool present, request a model for a creature sheet; verify that a monochrome transparent image, a model file, a provenance record, a preview picture and a printability report exist, and that the sheet text is unchanged.

**Acceptance Scenarios**:

1. **Given** a model-making tool is available and a creature sheet exists, **When** the master asks for a printable model of that creature, **Then** the campaign contains, next to the sheet, the starting image, the model file, a provenance record, a preview picture, and the master receives a plain-language printability report.
2. **Given** the same setup, **When** the model is saved, **Then** the change is part of the campaign history and the text of the sheet is identical to before.
3. **Given** the sheet has no official artwork yet, **When** the starting image is produced and accepted, **Then** that image is also set as the subject's official artwork on the sheet (author decision, issue comment).
4. **Given** the sheet already has an official artwork, **When** the starting image is produced, **Then** the existing artwork is kept and the starting image is stored only as the model's source.

---

### User Story 2 - A pose that prints well (Priority: P1)

The starting image shows the subject in a print-friendly pose: standing on a flat base or wide support, limbs close to the body, no outstretched arms, overhanging wings or tails, raised weapons, wind-blown cloaks, very thin or detached parts. When a first image fails this, the assistant corrects it without bothering the master.

**Why this priority**: The author decided the pose principle; a model that needs heavy supports defeats the purpose.

**Independent Test**: Run the image step on synthetic sheets whose descriptions invite difficult poses (open wings, raised weapon, long tail) and simple ones; verify by script that each accepted image has a transparent background and a single colour, and by review that no overhanging element remains.

**Acceptance Scenarios**:

1. **Given** a sheet describing a winged creature with a raised weapon, **When** the starting image is generated, **Then** the accepted image shows wings folded and the weapon held close, on a transparent background, in one colour.
2. **Given** a first image that has an outstretched limb or a background, **When** the assistant judges it, **Then** it retries with a corrected request, at most two corrective attempts, and tells the master only if all attempts fail.

---

### User Story 3 - No tool available (Priority: P2)

The master asks for a model but nothing on their computer can make one. The assistant says so in plain words, proposes what to install (without asking them to type commands), and keeps the starting image, which is already useful.

**Why this priority**: The target master has never used a terminal; failing silently or asking for commands would block them.

**Independent Test**: On a test system with no model-making tool, request a model; verify the message explains what to install in plain words, contains no commands, and the starting image is placed and saved.

**Acceptance Scenarios**:

1. **Given** no model-making tool is present, **When** the master asks for a model, **Then** the starting image is produced and saved, and the master gets a plain-language explanation of what to install and why.

---

### User Story 4 - Printability check and repair (Priority: P2)

Every model is checked independently of the tool that made it. Simple defects are repaired automatically and declared; a model that still fails is never placed silently: the assistant chooses to repair, regenerate with a simpler pose, or discard, and tells the master.

**Why this priority**: Tools that make models are unreliable; the master must not waste a print.

**Independent Test**: Feed the check known-good and known-defective synthetic models (open edges, flipped faces, too-thin parts, steep overhangs, no flat base, too large, detached parts); verify each defect is detected, simple ones repaired and declared, and a failing model is not placed without a message.

**Acceptance Scenarios**:

1. **Given** a model with a small hole, **When** it is checked, **Then** the hole is closed, the repair is listed in the report and the provenance record.
2. **Given** a model with a part detached from the body, **When** it is checked, **Then** it is flagged, and the master is told before anything is placed.
3. **Given** a model larger than the declared print volume, **When** it is checked, **Then** the report says so.

---


### Edge Cases

- The sheet is not a character or creature (a place, an item): the request is declined in plain words. *(Assumption; see Assumptions.)*
- The master asks for several models at once: confirmation is asked before the batch, because each one costs time and possibly money; then models are made one at a time.
- The image provider refuses or fails: same fallback and consent rules as other images; no model step runs without an accepted starting image.
- The sheet contains a master-only block: none of its text reaches the image provider, the model-making tool, or any web search (verified by a seeded secret).
- A model already exists for the subject: a new one does not silently overwrite it; history keeps the old version.
- The subject's size is unknown to the game system adapter: the master is told the scale used, or asked.
- The master's request arrives through automatic processes: the feature never runs on its own, only on the master's explicit request.

## Requirements *(mandatory)*

### Functional Requirements

**Activation and entry**

- **FR-001**: The feature MUST be always available, with no switch in the campaign configuration (author decision Q7); its tools install themselves on first use after the master's consent.
- **FR-002**: The feature MUST start only from the entry skill on an explicit request of the master, never automatically.
- **FR-003**: The feature MUST accept character and creature sheets as subjects.
- **FR-004**: Generating more than one model MUST ask the master for confirmation first; models are made one at a time.

**Step 1 – Starting image (decided: monochrome, alpha, print-friendly pose)**

- **FR-005**: The starting image MUST be produced by the existing image capability, as one of its modes, with its provider order and consent rules (no second image path).
- **FR-006**: The image description MUST be built only from the public part of the sheet.
- **FR-007**: The accepted image MUST have a transparent background, no shadow, floor or scenery, one colour with only light/dark shading, a sharp outline, the whole single subject head to feet with margins, in one near-frontal three-quarter view (never a turnaround or multi-view sheet), in a print-friendly pose.
- **FR-008**: Transparency and single colour MUST be measured by a deterministic check that looks at the actual transparency of the pixels and a composite on a light background, not only at whether the file has a transparency channel; pose and fidelity to the public description are judged by the assistant, with at most two corrective attempts.
- **FR-009**: If the sheet has no official artwork, the accepted starting image MUST also be set as the subject's official artwork on the sheet; if it has one, the existing artwork MUST be kept.

**Step 2 – Model (decided: STL from local, downloadable tools on the master's system)**

- **FR-010**: The model MUST be produced from the accepted starting image by a tool installed on the master's computer, with no mandatory online service. At least one supported route MUST work without an NVIDIA graphics card, on Mac, Windows and Linux; routes tied to specific hardware (an NVIDIA card, Apple Silicon) MAY be added as preferred routes when present. Which tools and in which order is decided at implementation, recorded with the reason. Decided 2026-12-10: TripoSR is the only real route (see Session 2026-12-10).
- **FR-011**: Each model-making tool MUST be declared like an image provider: what it can do, how to verify it is present; the choice order and fallback belong to the framework, not the master.
- **FR-012**: The model MUST be a full figure in the round, produced by a tool that infers the volume from the single starting image. An extruded outline or relief MUST NOT be presented as a full figure. The back is inferred and MUST be declared as such to the master. Each route's generate step reports `front_axis`; the preparation step turns the model to face the preview front.
- **FR-013**: The model MUST be one piece with an integrated flat base, joined to the figure so that the result is a single printable body.
- **FR-014**: The model MUST be in millimetres; scale and base diameter MUST come from the game-system adapter according to the creature's size, not from fixed values. Adapters do not hold this data yet: it is a new adapter field (size → figure height and base diameter). When a size is missing, a working height is used and declared to the master.
- **FR-015**: The output format MUST be STL, readable by the most common slicers.
- **FR-016**: If no tool is present, the assistant MUST explain in plain words what to install, MUST NOT ask the master to run commands, and MUST keep the starting image placed and saved.

**Printability check (always, deterministic, independent of the tool)**

- **FR-017**: Every model MUST be checked (most of this is new: the proto-process only checked closure, orientation, dimensions and separate shells) for: closed surface without open edges; consistently oriented faces; minimum wall and detail thickness; overhangs beyond the maximum angle with an estimate of support areas; flat base; size within the print volume; parts detached from the main body.
- **FR-018**: Simple defects MUST be repaired automatically and every repair declared to the master and in the provenance record. Removing parts is limited to shells enclosed inside the main body and tiny external fragments; an iconic detail of the subject MUST NOT be removed; the unrepaired model is kept until the result is accepted.
- **FR-019**: A model that fails the check MUST NOT be placed without telling the master; the assistant decides to repair, regenerate with a simpler pose, or discard.
- **FR-020**: Print parameters (print volume, nozzle diameter, minimum thickness, maximum overhang angle) MUST be one generic FDM profile kept in the module's own defaults, not constants in code and not settings for the master (author decision Q6). Scale comes from the adapter (FR-014).

**Files and placement**

- **FR-021**: The model MUST be stored in a `3d/` folder next to the sheet, placed through the standard write path and saved in the campaign history.
- **FR-022**: A provenance record next to the model MUST state the starting image, the tool and its version with its settings, the date, the check outcome with repairs, and which visual traits come from the sheet versus which are artistic completions.
- **FR-023**: A preview picture MUST let the master see the model without slicing software, showing it from the front, the back and two three-quarter angles; the assistant looks at it before delivery and declares simplified or lost details.
- **FR-024**: Apart from FR-009, the sheet MUST NOT be modified: the model is a derivative.

**Privacy**

- **FR-025**: No text from the master-only block MUST reach the image provider, the model-making tool, web searches or any external service.

**Size in the campaign history**

- **FR-027**: The saved model MUST be decimated to stay at or below 20 MB; above 20 MB the check warns, above 40 MB it fails and the model is not placed (author decision; the proto-process produced 60–80 MB per model, too heavy for a campaign whose history is its only backup). Only the final model, its provenance record and its preview are saved in the campaign history; raw and intermediate files are not.

**Language**

- **FR-026**: Messages to the master and reports MUST be in the campaign's language; framework files in English.

### Key Entities

- **Subject sheet**: the character or creature document; source of the public description, creature size and official artwork.
- **Starting image**: monochrome, transparent, print-friendly pose; may become the official artwork when none exists.
- **Model-making tool**: a declared, locally installed program with capabilities and a presence check; ordered by the framework.
- **Model**: the STL file in `3d/`, in millimetres, one piece with its base, at or below 20 MB (hard limit 40 MB).
- **Provenance record**: links model to starting image, tool and version, date, check outcome and repairs.
- **Preview picture**: rendered view of the model for the master.
- **Printability report**: the check results in plain words, including repairs and support estimates.
- **Print parameters**: one generic FDM profile in the module's defaults (volume, nozzle, minimum thickness, overhang angle).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With a tool present, 100% of test requests on synthetic character and creature sheets yield all five outputs (image, model, provenance, preview, report), with the sheet text unchanged.
- **SC-002**: 100% of accepted starting images pass the script measurement for transparent background and single colour.
- **SC-003**: On difficult-pose fixtures (open wings, raised weapon, long tail), at least 80% of runs yield an accepted image with no overhanging element within the two corrective attempts.
- **SC-004**: The printability check detects 100% of the seeded defects in the known-defective models and reports none on the known-good ones.
- **SC-005**: A secret seeded in the master-only block appears in 0 requests, prompts or tool inputs across all test runs.
- **SC-006**: With no tool present, 100% of runs give a plain-language install explanation with no commands and keep the starting image.
- **SC-008**: When the sheet has no artwork, 100% of runs set the accepted starting image as official artwork; when it has one, 0 runs replace it.

## Assumptions

- Issue #11 open questions: all answered by the author on 2026-12-09 (Clarifications).
- Candidate tools seen in the proto-process (candidates, not decisions): Hunyuan3D-2 through a local runtime for Apple Silicon (best results, about 6–10 minutes per model, Mac only); TripoSR (lighter, runs on processor or Apple Silicon, lower detail); TRELLIS.2 through an online demo failed on quota (TRELLIS.2 later removed, 2026-12-10). Before adopting any, verify its licence, including any territory restriction (Hunyuan3D-2's community licence must be checked for exclusions such as the EU).
- Install without a terminal: solved by reusing the framework's pinned third-party installer (research R2); the only manual step was the Hugging Face account for the TRELLIS.2 route. **Removed (2026-12-10):** that step with TRELLIS.2; the install has no manual step now.
- What the proto-process did that this spec deliberately changes: coloured images (now monochrome), sources beyond the sheet such as plot and linked pages (now the public part of the sheet only), files in a separate export folder (now `3d/` next to the sheet), fixed 100 mm working height and no base (now adapter scale and an integrated base).
- Items, places and other sheet kinds are out of scope for this version.
- The model-making step needs no mandatory network service; a wrapped external service is only in scope if the author chooses it for FR-010.
- The framework does not copy third-party code; a candidate tool enters only as a declared module.
- Setting the starting image as official artwork (FR-009) uses the same placement as other images; it is the only sheet change allowed.
- Testbench fixtures are synthetic with no specific game system; answer keys live outside the folder the agent under test can read; each case runs several times with a recorded pass rate.
- Depends on: the image capability and its providers, the write engine, the game-system adapter's creature sizes, the third-party installer.
