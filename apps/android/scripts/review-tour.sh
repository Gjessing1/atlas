#!/usr/bin/env bash
# Unattended native review tour: cold-boots a read-only session of the review AVD (swangle, so MapLibre draws symbol
# text; ../e2e/README.md), checks Atlas is installed, runs play-review.mjs --tour into a new
# folder and stops the emulator it booted. The dashboard in ~/projects/tooling/uiux-reviews runs
# it from the browser. Read ../e2e/README.md ("Screenshot review tour") first.
#
#   apps/android/scripts/review-tour.sh --out <new folder> [--compare <previous review>]
#     [--avd atlas_test] [--sizes phone,tablet]
#
# It never builds or installs an APK and never changes the app's saved server: check Settings →
# System → Server on the AVD once (README "Review setup trap"). If an emulator is already running
# it refuses instead of killing it; the review needs the device to itself.
# Exit status: 0 clean · 1 tour finished with failed screens · 2 setup failed.
set -uo pipefail

usage() { sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; }
out='' compare='' avd="${ATLAS_REVIEW_AVD:-atlas_test}" sizes='phone,tablet'
while (($#)); do
  case "$1" in
    --out) out="$2"; shift 2 ;;
    --compare) compare="$2"; shift 2 ;;
    --avd) avd="$2"; shift 2 ;;
    --sizes) sizes="$2"; shift 2 ;;
    -h | --help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done
[[ -n "$out" ]] || { echo "--out is required" >&2; exit 2; }
[[ "$avd" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "Bad AVD name: $avd" >&2; exit 2; }

root="$(cd "$(dirname "$0")/../../.." && pwd)"
serial=emulator-5554
export ANDROID_HOME="${ANDROID_HOME:-$HOME/android-sdk}"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
# shellcheck disable=SC1091
[[ -s "$NVM_DIR/nvm.sh" ]] && . "$NVM_DIR/nvm.sh" && nvm use 24 >/dev/null
cd "$root" || exit 2

log() { echo "[$(date -u +%FT%TZ)] $*"; }
# Anchored at the start of the command line so a shell whose text mentions qemu can't match.
emulator_running() { pgrep -f -- '^[^ ]*qemu-system-[^ ]+ .*-avd ' >/dev/null; }
booted=false
stop_emulator() {
  [[ "$booted" == true ]] || return 0
  adb -s "$serial" emu kill >/dev/null 2>&1
  for _ in $(seq 60); do
    emulator_running || { booted=false; return 0; }
    sleep 2
  done
  pkill -f -- "-avd $avd" && sleep 5
  booted=false
}
tour_pid=''
# SIGTERM reaches the tour first so it restores the display and writes its partial report.
on_signal() {
  log "interrupted"
  [[ -n "$tour_pid" ]] && kill -TERM "$tour_pid" 2>/dev/null && wait "$tour_pid"
  exit 2
}
trap 'stop_emulator' EXIT
trap on_signal INT TERM

if emulator_running || adb devices | grep -q '^emulator-'; then
  log "FAILED: an emulator is already running; this review needs $avd to itself. Stop it first."
  exit 2
fi
if [[ -n "$compare" && ! -f "$compare/manifest.json" ]]; then
  log "FAILED: --compare has no manifest.json: $compare"
  exit 2
fi

log "cold-booting $avd (swangle) for ${sizes}"
mkdir -p "$(dirname "$out")"
ATLAS_ANDROID_AVD="$avd" apps/android/e2e/start-emulator.sh -gpu swangle -read-only \
  >"$(dirname "$out")/emulator.log" 2>&1 </dev/null &
booted=true
if ! timeout 300 adb -s "$serial" wait-for-device; then
  log "FAILED: emulator did not appear"
  exit 2
fi
ready=false
for _ in $(seq 180); do
  if [[ "$(adb -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == 1 ]] &&
    adb -s "$serial" shell pm path android >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 2
done
[[ "$ready" == true ]] || { log "FAILED: emulator did not finish booting"; exit 2; }
# Launcher and SystemUI settle a little after boot_completed.
sleep 30
if ! adb -s "$serial" shell pm path io.gjessing.atlas 2>/dev/null | grep -q '^package:'; then
  log "FAILED: Atlas is not installed on $avd; install it as the Android runbook describes"
  exit 2
fi
log "Atlas $(adb -s "$serial" shell dumpsys package io.gjessing.atlas | tr -d '\r' | sed -n 's/^ *versionName=//p' | head -1) on $avd"

# Navigation uses a simulated Oslo fix. Grant location in the temporary guest so
# Android's permission screen does not replace the app during those captures.
for permission in ACCESS_COARSE_LOCATION ACCESS_FINE_LOCATION ACCESS_BACKGROUND_LOCATION; do
  adb -s "$serial" shell pm grant io.gjessing.atlas "android.permission.$permission" ||
    log "could not grant $permission in the review session"
done

# --compare matches exact PNG bytes, status bar included, so a ticking clock, the battery or a
# notification icon would make every screen "changed". SystemUI demo mode freezes the clock and
# battery. Its network icons are not deterministic on Android 36 (Iris, 2026-11-14: one, two or no
# Wi-Fi icons per boot, and "hide" shows a satellite), so the icon blocklist hides those slots;
# it is a persisted setting, removed again after the tour.
adb -s "$serial" shell settings put secure icon_blacklist wifi,mobile,satellite,airplane,ethernet,vpn,data_saver,rotate,headset,hotspot,cast,bluetooth,location,alarm_clock,zen,volume,managed_profile,nfc,call_strength,connected_display,sensors_off,mute,speakerphone
adb -s "$serial" shell settings put global sysui_demo_allowed 1
for _ in 1 2; do # twice: a SystemUI still settling after boot can drop a command
  for cmd in "enter" "clock -e hhmm 1000" "battery -e level 100 -e plugged false" \
    "notifications -e visible false"; do
    # shellcheck disable=SC2086 # cmd is a list of extras
    adb -s "$serial" shell am broadcast -a com.android.systemui.demo -e command $cmd >/dev/null ||
      log "could not set SystemUI demo mode ($cmd); the status bar will count as changes"
  done
  sleep 2
done

compare_args=()
[[ -n "$compare" ]] && compare_args=(--compare "$compare")
# The dashboard's progress bar: every recipe at every size.
IFS=, read -ra size_list <<<"$sizes"
echo "REVIEW-PLAN total=$(($(node apps/android/scripts/play-review.mjs --list | wc -l) * ${#size_list[@]}))"
ATLAS_REVIEW_READ_ONLY=1 node apps/android/scripts/play-review.mjs --tour --size "$sizes" --serial "$serial" \
  --out "$out" "${compare_args[@]}" &
tour_pid=$!
wait "$tour_pid"
code=$?
tour_pid=''
log "tour exited $code"
# The tour restored the display; Android persists overrides lazily and `emu kill` is abrupt, so
# give it a moment and flush before the EXIT trap stops the emulator (Iris lost them this way).
adb -s "$serial" shell am broadcast -a com.android.systemui.demo -e command exit >/dev/null 2>&1
adb -s "$serial" shell settings delete secure icon_blacklist >/dev/null 2>&1
sleep 5
adb -s "$serial" shell sync 2>/dev/null
[[ -f "$out/manifest.json" ]] || { log "FAILED: the tour wrote no manifest.json"; exit 2; }
((code == 0)) && exit 0
# A stopped run (emulator lost, interrupted) is a setup failure, not a few failed screens.
if node -e 'process.exit(JSON.parse(require("fs").readFileSync(process.argv[1])).stopped ? 0 : 1)' "$out/manifest.json"; then
  exit 2
fi
exit 1
