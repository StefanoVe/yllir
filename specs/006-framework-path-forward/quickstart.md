# Quickstart: validate the fix

All automated checks use temp folders and `YLLIR_HOME_DIR`; nothing touches the real `~/.yllir`.

## 1. Automated tests

```sh
# launcher, session start, migration, update guard
find yllir/scripts/launcher yllir/scripts/session-start.test.mjs \
     yllir/skills/library/update -name '*.test.mjs' | xargs node --test

# master screen (server + client)
cd master-screen && npm test
```

Expected: all pass, including the new cases listed in [launcher-contract.md](contracts/launcher-contract.md) and [alignment-contract.md](contracts/alignment-contract.md).

## 2. Session start keeps the newer record (US1, US2, US3)

In a temp home, build `cache/yllir/0.119.3/` and `cache/yllir/0.121.9/`, each with `.claude-plugin/plugin.json` and `scripts/launcher/start.sh`.

| Record before | Session started from | Record after |
|---|---|---|
| 0.121.9 | 0.119.3 | 0.121.9 |
| 0.119.3 | 0.121.9 | 0.121.9 |
| missing folder | 0.119.3 | 0.119.3 |
| 0.121.9 with `.orphaned_at` | 0.119.3 (unmarked) | 0.119.3 |

## 3. Shortcut picks the newest installation (US4)

Render the shortcut with `writeShortcut` into a temp campaign; give each fake `start.sh` a body that prints its own folder. Run the shortcut with `HOME` = temp home.

- record → 0.119.3, 0.121.9 next to it → prints 0.121.9;
- 0.121.9 marked `.orphaned_at`, 0.119.3 not → prints 0.119.3;
- every folder marked → prints the newest;
- record → a development copy with no sibling installation → prints the recorded folder;
- record missing → prints the `{{FRAMEWORK_DEFAULT}}` folder.

## 4. Migration refreshes old shortcuts

Take a testbench campaign with a v1 shortcut written by the current framework, stamp it with the previous version, run `update-campaign.mjs <campaign>`: `shortcut-v2` is listed as complete, the shortcut body is the new one, a non-Yllir file with the shortcut name is untouched.

## 5. Older framework on a newer campaign (US5)

Stamp a test campaign `.campaign/version.yaml` with a version above the installed one.

- `node yllir/skills/library/update/scripts/update-campaign.mjs <campaign> --dry-run` → `status: failed`, code `campaign-newer`, `git status` clean;
- start the master screen on it → the plain "older version" message, Close works, no alignment conversation is created.

## 6. Manual check on the author's machine (SC-003)

After installing the release: keep an old Claude window open, restart it, open the master screen from the campaign shortcut. Expected: the screen reports the new version, no alignment window.
