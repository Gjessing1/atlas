#!/usr/bin/env bash
# Install/update the owning user's weekly check for new charted depths. Kartverket
# cuts the files about once a week; when nothing is new the run ends in seconds.
#
# Wednesday morning, clear of the POI refresh at 03:00: that one skips two months
# when it finds the Planetiler lock taken. This one waits for the lock instead.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MARKER="# Atlas depth refresh — installed by infrastructure/depth/install-refresh-cron.sh"
COMMAND="23 5 * * 3 /usr/bin/bash -o pipefail -c 'PLANETILER_LOCK_WAIT=21600 $SCRIPT_DIR/build-depth.sh 2>&1 | /usr/bin/logger -t atlas-depth-refresh'"
TEMP="$(mktemp)"
trap 'rm -f "$TEMP"' EXIT

# Only our own two lines are replaced; every other crontab entry stays as it is.
crontab -l 2>/dev/null \
  | grep -Fv "$MARKER" \
  | grep -Fv "$SCRIPT_DIR/build-depth.sh" \
  > "$TEMP" || true
printf '%s\n%s\n' "$MARKER" "$COMMAND" >> "$TEMP"
crontab "$TEMP"
echo "Installed: $COMMAND"
