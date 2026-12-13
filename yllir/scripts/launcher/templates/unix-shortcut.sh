#!/bin/sh
# yllir-shortcut v1
# Opens the Yllir master screen for the campaign folder this file is in.
# Written by Yllir; refreshed by the framework when it changes.

HERE=$(cd "$(dirname "$0")" && pwd)

# The framework is the newest usable installation next to the recorded one (same parent
# folder). Folders marked with .orphaned_at are used only when no other one is usable.
RECORDED=$(head -n 1 "$HOME/.yllir/framework-path" 2>/dev/null | tr -d '\r' | sed 's/[[:space:]]*$//')
FW=""

# version_of FILE: the leading MAJOR.MINOR.PATCH of the "version" value, or nothing.
version_of() {
  sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\).*/\1/p' "$1" 2>/dev/null | head -n 1
}

# compare_versions A B: prints 1 when A is newer than B, 0 when equal, -1 when older.
compare_versions() {
  awk -v a="$1" -v b="$2" 'BEGIN {
    split(a, x, "."); split(b, y, ".")
    for (i = 1; i <= 3; i++) {
      if (x[i] + 0 > y[i] + 0) { print 1; exit }
      if (x[i] + 0 < y[i] + 0) { print -1; exit }
    }
    print 0
  }'
}

# take_over VERSION PATH BEST_VERSION BEST_PATH: true when PATH should replace BEST_PATH.
# An equal version replaces the best only when PATH is the recorded installation.
take_over() {
  [ -z "$4" ] && return 0
  case $(compare_versions "$1" "$3") in
    1) return 0 ;;
    0) [ "$2" = "$RECORDED" ] && return 0 ;;
  esac
  return 1
}

if [ -n "$RECORDED" ]; then
  PARENT=$(dirname "$RECORDED")
  BEST_OPEN=""; BEST_OPEN_V=""
  BEST_ANY=""; BEST_ANY_V=""
  for D in "$PARENT"/*/; do
    D=${D%/}
    [ -d "$D" ] || continue
    [ -f "$D/scripts/launcher/start.sh" ] || continue
    V=$(version_of "$D/.claude-plugin/plugin.json")
    [ -n "$V" ] || continue
    if take_over "$V" "$D" "$BEST_ANY_V" "$BEST_ANY"; then BEST_ANY=$D; BEST_ANY_V=$V; fi
    if [ ! -e "$D/.orphaned_at" ] && take_over "$V" "$D" "$BEST_OPEN_V" "$BEST_OPEN"; then
      BEST_OPEN=$D; BEST_OPEN_V=$V
    fi
  done
  if [ -n "$BEST_OPEN" ]; then FW=$BEST_OPEN; else FW=$BEST_ANY; fi
fi
if [ -z "$FW" ] && [ -n "$RECORDED" ] && [ -f "$RECORDED/scripts/launcher/start.sh" ]; then
  FW=$RECORDED
fi
if [ -z "$FW" ] && [ -f "{{FRAMEWORK_DEFAULT}}/scripts/launcher/start.sh" ]; then
  FW="{{FRAMEWORK_DEFAULT}}"
fi
if [ -z "$FW" ]; then
  echo "{{NOT_FOUND}}"
  read -r _
  exit 1
fi

sh "$FW/scripts/launcher/start.sh" "$HERE" --lang {{LANG}}
status=$?
if [ "$status" -ne 0 ]; then
  read -r _
fi
exit "$status"
