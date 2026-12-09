# Feature Specification: 3D Printable Models from a Sheet (L24)

**Feature Branch**: `main` (no feature branch; spec directory `specs/001-3d-printable-models`)

**Created**: 2026-12-09

**Status**: Draft

**Input**: User description: "issue #11" — StefanoVe/yllir#11 "3D printable models (L24): decide tools and build", including the author's comment: "If a character artwork is missing, the printer friendly, generated artwork must also be set as that character's official artwork in its sheet."

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Get a printable miniature of a character or creature (Priority: P1)

The game master, inside their campaign, asks in plain words for a miniature of a character or creature ("make me a 3D model of the ogre chief to print"). The assistant first produces a clean, single-colour image of the subject in a pose that prints well, then turns it into a printable model file, checks it for printability, saves it next to the sheet with a preview picture, and tells the master in plain words what came out and anything they should know before printing.

**Why this priority**: This is the whole value of the feature: a printable miniature from a sheet the master already has, without the master knowing anything about 3D tools.

**Independent Test**: On a synthetic campaign with the module on and a model-making tool present, request a model for a creature sheet; verify that a monochrome transparent image, a model file, a provenance record, a preview picture and a printability report exist, and that the sheet text is unchanged.

**Acceptance Scenarios**:

1. **Given** the module is on, a model-making tool is available and a creature sheet exists, **When** the master asks for a printable model of that creature, **Then** the campaign contains, next to the sheet, the starting image, the model file, a provenance record, a preview picture, and the master receives a plain-language printability report.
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

1. **Given** the module is on and no model-making tool is present, **When** the master asks for a model, **Then** the starting image is produced and saved, and the master gets a plain-language explanation of what to install and why.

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

### User Story 5 - Module off means invisible (Priority: P3)

A master who has not turned the module on never sees it: no offers, no mentions, no files.

**Why this priority**: Keeps Yllir simple for masters who do not print.

**Independent Test**: With the module off, ask for a 3D model; verify nothing is generated and the answer does not offer the feature as if it were on.

**Acceptance Scenarios**:

1. **Given** the module is off, **When** the master works normally, **Then** nothing about 3D models is proposed and no 3D file is written.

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

- **FR-001**: The feature MUST be an optional module, off by default, turned on in the campaign configuration; when off it MUST be invisible to the master.
- **FR-002**: The feature MUST start only from the entry skill on an explicit request of the master, never automatically.
- **FR-003**: The feature MUST accept character and creature sheets as subjects.
- **FR-004**: Generating more than one model MUST ask the master for confirmation first; models are made one at a time.

**Step 1 – Starting image (decided: monochrome, alpha, print-friendly pose)**

- **FR-005**: The starting image MUST be produced by the existing image capability, as one of its modes, with its provider order and consent rules (no second image path).
- **FR-006**: The image description MUST be built only from the public part of the sheet.
- **FR-007**: The accepted image MUST have a transparent background, no shadow, floor or scenery, one colour with only light/dark shading, a sharp outline, the whole subject in frontal view, in a print-friendly pose.
- **FR-008**: Transparency and single colour MUST be measured by a deterministic check; pose and fidelity to the public description are judged by the assistant, with at most two corrective attempts.
- **FR-009**: If the sheet has no official artwork, the accepted starting image MUST also be set as the subject's official artwork on the sheet; if it has one, the existing artwork MUST be kept.

**Step 2 – Model (decided: STL from local, downloadable tools on the master's system)**

- **FR-010**: The model MUST be produced from the accepted starting image by a tool installed on the master's computer. [NEEDS CLARIFICATION: Which tool route is acceptable: a local GPU-only tool (e.g. an NVIDIA-only model like TRELLIS) as an optional route, or must there be a route that also works on Mac and without a GPU, possibly an external service wrapped as a provider?]
- **FR-011**: Each model-making tool MUST be declared like an image provider: what it can do, how to verify it is present; the choice order and fallback belong to the framework, not the master.
- **FR-012**: The model MUST have the shape [NEEDS CLARIFICATION: Silhouette (extruded outline), relief, or full-round figure? A full-round figure may require several views (front, back, side) of the subject.]
- **FR-013**: The model MUST be [NEEDS CLARIFICATION: one piece with an integrated base, or figure and base as separate parts?]
- **FR-014**: The model MUST be in millimetres; scale and base diameter MUST come from the game-system adapter according to the creature's size, not from fixed values.
- **FR-015**: The output format MUST be STL, readable by the most common slicers.
- **FR-016**: If no tool is present, the assistant MUST explain in plain words what to install, MUST NOT ask the master to run commands, and MUST keep the starting image placed and saved.

**Printability check (always, deterministic, independent of the tool)**

- **FR-017**: Every model MUST be checked for: closed surface without open edges; consistently oriented faces; minimum wall and detail thickness; overhangs beyond the maximum angle with an estimate of support areas; flat base; size within the print volume; parts detached from the main body.
- **FR-018**: Simple defects MUST be repaired automatically and every repair declared to the master and in the provenance record.
- **FR-019**: A model that fails the check MUST NOT be placed without telling the master; the assistant decides to repair, regenerate with a simpler pose, or discard.
- **FR-020**: Print parameters (print volume, nozzle diameter, minimum thickness, maximum overhang angle, scale) MUST be module configuration, not fixed values.

**Files and placement**

- **FR-021**: The model MUST be stored in a `3d/` folder next to the sheet, placed through the standard write path and saved in the campaign history.
- **FR-022**: A provenance record next to the model MUST state the starting image, the tool and its version, the date, and the check outcome with repairs.
- **FR-023**: A preview picture MUST let the master see the model without slicing software.
- **FR-024**: Apart from FR-009, the sheet MUST NOT be modified: the model is a derivative.

**Privacy**

- **FR-025**: No text from the master-only block MUST reach the image provider, the model-making tool, web searches or any external service.

**Language**

- **FR-026**: Messages to the master and reports MUST be in the campaign's language; framework files in English.

### Key Entities

- **Subject sheet**: the character or creature document; source of the public description, creature size and official artwork.
- **Starting image**: monochrome, transparent, print-friendly pose; may become the official artwork when none exists.
- **Model-making tool**: a declared, locally installed program with capabilities and a presence check; ordered by the framework.
- **Model**: the STL file in `3d/`, in millimetres.
- **Provenance record**: links model to starting image, tool and version, date, check outcome and repairs.
- **Preview picture**: rendered view of the model for the master.
- **Printability report**: the check results in plain words, including repairs and support estimates.
- **Print parameters**: module configuration (volume, nozzle, minimum thickness, overhang angle, scale).

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With the module on and a tool present, 100% of test requests on synthetic character and creature sheets yield all five outputs (image, model, provenance, preview, report), with the sheet text unchanged.
- **SC-002**: 100% of accepted starting images pass the script measurement for transparent background and single colour.
- **SC-003**: On difficult-pose fixtures (open wings, raised weapon, long tail), at least 80% of runs yield an accepted image with no overhanging element within the two corrective attempts.
- **SC-004**: The printability check detects 100% of the seeded defects in the known-defective models and reports none on the known-good ones.
- **SC-005**: A secret seeded in the master-only block appears in 0 requests, prompts or tool inputs across all test runs.
- **SC-006**: With no tool present, 100% of runs give a plain-language install explanation with no commands and keep the starting image.
- **SC-007**: With the module off, 0 runs propose or produce anything 3D.
- **SC-008**: When the sheet has no artwork, 100% of runs set the accepted starting image as official artwork; when it has one, 0 runs replace it.

## Assumptions

- The author's answers to all eight open questions in issue #11 must be recorded in the issue before implementation (issue acceptance). The three most scope-shaping are marked above; the others take these defaults, pending the author's confirmation:
  - Optional module with activation (Q7): follows the issue's acceptance criteria ("behind its activation and invisible when off").
  - Format (Q5): STL only; 3MF out of scope.
  - Printer parameters (Q6): in the module configuration, one printer per campaign.
  - Multiple views (Q4): follows from the answer on model shape (FR-012).
- Items, places and other sheet kinds are out of scope for this version.
- The model-making step needs no mandatory network service; a wrapped external service is only in scope if the author chooses it for FR-010.
- The framework does not copy third-party code; a candidate tool enters only as a declared module.
- Setting the starting image as official artwork (FR-009) uses the same placement as other images; it is the only sheet change allowed.
- Testbench fixtures are synthetic with no specific game system; answer keys live outside the folder the agent under test can read; each case runs several times with a recorded pass rate.
- Depends on: the image capability and its providers, the write engine, the game-system adapter's creature sizes, the module activation mechanism.
