# Characters of the scenes (characters-field-v1)

Guided part of the migration `characters-field-v1`. Follow the rules in `${CLAUDE_PLUGIN_ROOT}/skills/library/update/post-update.md` (commands and writes, questions, result). Run the scene commands of this file exactly as written, from the campaign root, with `${CLAUDE_PLUGIN_ROOT}` for the plugin root.

The characters of a scene are no longer written in its metadata. They are the character sheets that the scene links to in its text. This migration removes the old `characters` field from each scene whose characters are all linked (the deterministic part, already done). It leaves the scenes that name a character without a link, and asks the master about each of them.

## Steps

1. Run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/update/scripts/characters-field.mjs" . --scan`. Its JSON lists `scenes`: each has a `file`, the `unlinked` characters (`id` and `sheet`, the path of the character sheet, or null when there is none) and `readable`. If `status` is `complete`, go to Completion. If `status` is `failed`, stop and leave the migration pending.
2. Take the scenes one at a time, in the order of the list. For each scene, read it with the Read tool and read the sheet of each unlinked character. Then ask the master ONE question in the campaign language, in plain words, naming the scene by its title and the character by name: is this character really in this scene? Then stop and wait for the answer.
   - If the master says the character is not in the scene, run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/update/scripts/characters-field.mjs" . --remove <SCENE_FILE> --drop-unlinked`. Its status must be `removed`. Go on to the next scene.
   - If the master says the character is in the scene, the scene must link that character's sheet in its text. Add the link through the write cycle (see `post-update.md`):
     a. If a sentence of the body already names the character, make it a Markdown link to the sheet, with the path relative to the scene file, as the other links of the scene do. Change nothing else in that sentence.
     b. If no sentence names the character, propose one short sentence that says the character is present, in the campaign language, and ask the master to accept it or to change it. Do not write it before the answer.
     c. Never change the metadata block (the `<!-- yllir` block at the top), the master-only block (from `<!-- master -->` to the end), or any other text. Never put the link in the master-only block. Write the draft to `.campaign/drafts/<SCENE_FILE>`, run the checks of `post-update.md`, and commit it with the intent «link the characters of the scene» and a version message in the campaign language.
     d. Once the link is committed, run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/update/scripts/characters-field.mjs" . --remove <SCENE_FILE>`. Its status must be `removed`. If it is `pending`, the scene still names an unlinked character: keep the scene pending and ask again.
3. A scene that has a question, an unreadable field (`readable` is false) or a failed write stays pending. Ask the master about it, and do not drop the field of an unreadable scene without the master's yes.
4. When every scene of the list is handled, run step 1 again. Repeat until the status is `complete`. If a pass changes no scene, stop and leave the migration pending.

## Completion

When the scan is complete, run `node "${CLAUDE_PLUGIN_ROOT}/skills/library/update/scripts/update-campaign.mjs" . --complete characters-field-v1`. Report the migration complete only when its status is `complete`.

## Result

Your message to the master, in the campaign language, says only:
- how many scenes now take their characters from the links in the text, and how many characters were dropped from scenes because the master said they are not in them;
- any scene that is still pending, and the question you asked about it.

Do not mention steps, scripts, drafts, reviews, fields or markers.
