#!/usr/bin/env bash
# Builds the depth archive: Kartverket's open depth data and wreck register ->
# GDAL (prepare.py) -> Planetiler (depth-schema.yml) -> PMTiles.
#
# Kartverket cuts the depth files anew about once a week. The script asks for the
# files' dates first and stops there when neither has changed, so it can run from
# cron every week (install-refresh-cron.sh). The backend notices a replaced archive
# by itself.
#
# Usage:
#   ./build-depth.sh           # build when the source is newer than the archive
#   ./build-depth.sh --force   # build anyway
#
# Env: ATLAS_DATA_DIR (default /mnt/data/atlas)
#      ATLAS_DEPTH_WORK   sources and leftovers, about 15 GB
#                         (default ~/.cache/atlas-depth; keep it on a fast disk)
#      ATLAS_DEPTH_OUTPUT (default $ATLAS_DATA_DIR/tiles/depth.pmtiles)
#      PLANETILER_CPUS (2), PLANETILER_MEMORY (6g), PLANETILER_XMX (3g),
#      PLANETILER_LOCK_WAIT (0)
set -euo pipefail

DATA_DIR="${ATLAS_DATA_DIR:-/mnt/data/atlas}"
WORK="${ATLAS_DEPTH_WORK:-$HOME/.cache/atlas-depth}"
OUTPUT="${ATLAS_DEPTH_OUTPUT:-$DATA_DIR/tiles/depth.pmtiles}"
CPUS="${PLANETILER_CPUS:-2}"
MEM="${PLANETILER_MEMORY:-6g}"
XMX="${PLANETILER_XMX:-3g}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOOLS="$SCRIPT_DIR/../tools.json"
GDAL_IMAGE="$(jq -er '.gdal.image' "$TOOLS")"
PLANETILER_IMAGE="$(jq -er '.planetiler.image' "$TOOLS")"
PMTILES_IMAGE="$(jq -er '.pmtiles.image' "$TOOLS")"

HOST=https://nedlasting.geonorge.no/geonorge
DEPTH_ZIP=Basisdata_0000_Norge_4258_Dybdedata_FGDB
WRECK_ZIP=Forurensning_0000_Norge_4258_VrakogHefterSjokart_GPKG
DEPTH_URL="$HOST/Basisdata/Dybdedata/FGDB/$DEPTH_ZIP.zip"
WRECK_URL="$HOST/Forurensning/VrakogHefterSjokart/GPKG/$WRECK_ZIP.zip"
# OpenStreetMap's sea, already here for the basemap: it tells sea without depth
# data from land.
OCEAN_ZIP="$DATA_DIR/planetiler/sources/water-polygons-split-3857.zip"

mkdir -p "$WORK/source" "$WORK/build"
exec 8>"$WORK/.lock"
flock -n 8 || { echo "!! another depth build is running" >&2; exit 1; }

# The check at the end runs on Node with the built packages. Cron's own Node is too
# old, and without this it would say so only after half an hour of work.
# shellcheck source=../lib/require-node.sh
source "$SCRIPT_DIR/../lib/require-node.sh"
atlas_require_node
(cd "$SCRIPT_DIR" && node --input-type=module -e 'await import("@atlas/core"); await import("@atlas/navigation"); await import("pmtiles");') || {
  echo "!! the depth check cannot start; run: npm run build:packages" >&2
  exit 1
}

# Fetches a file unless the copy here is the source's newest. Call it on a line of
# its own: in a condition bash ignores `set -e`, and a broken download would take
# the good file's place.
fetch() { # url
  local file headers stamp size
  file="$WORK/source/$(basename "$1")"
  headers="$(curl -fsSI --retry 3 -A atlas-maps/1.0 "$1")"
  stamp="$(sed -n 's/^last-modified: *//Ip; s/^content-length: *//Ip' <<<"$headers" | tr -d '\r')"
  size="$(grep -xE '[0-9]+' <<<"$stamp" || true)"
  [[ -n "$size" && "$stamp" != "$size" ]] || { echo "!! no date or size on $1" >&2; exit 1; }
  if [[ -f "$file" && -f "$file.stamp" && "$(cat "$file.stamp")" == "$stamp" ]]; then
    return 0
  fi
  echo ">> fetching $(basename "$1")"
  curl -fsS --retry 3 -A atlas-maps/1.0 -o "$file.part" "$1"
  [[ "$(stat -c %s "$file.part")" == "$size" ]] || {
    echo "!! $(basename "$1") is not the size it was announced with; the next run fetches it again" >&2
    exit 1
  }
  mv -f "$file.part" "$file"
  printf '%s\n' "$stamp" >"$file.stamp"
}

fetch "$DEPTH_URL"
fetch "$WRECK_URL"
built="$WORK/source/.built"
wanted="$(cat "$WORK/source/"*.stamp | sha256sum)"
if [[ "${1:-}" != --force && -f "$OUTPUT" && -f "$built" && "$(cat "$built")" == "$wanted" ]]; then
  echo ">> the archive is already built from the newest files"
  exit 0
fi

echo ">> unpacking"
rm -rf "$WORK/build"
mkdir -p "$WORK/build/depth" "$WORK/build/wrecks" "$WORK/build/ocean" "$WORK/build/tmp"
# Python rather than unzip, which this host does not have.
python3 -m zipfile -e "$WORK/source/$DEPTH_ZIP.zip" "$WORK/build/depth"
python3 -m zipfile -e "$WORK/source/$WRECK_ZIP.zip" "$WORK/build/wrecks"
python3 -m zipfile -e "$OCEAN_ZIP" "$WORK/build/ocean"
cd "$WORK/build"
gdb="$(find depth -maxdepth 2 -name '*.gdb' -print -quit)"
wrecks="$(find wrecks -maxdepth 2 -name '*.gpkg' -print -quit)"
ocean="$(find ocean -maxdepth 2 -name '*.shp' -print -quit)"
[[ -n "$gdb" && -n "$wrecks" && -n "$ocean" ]] || { echo "!! a source file is missing" >&2; exit 1; }

echo ">> preparing"
nice docker run --rm --network none --cpus "$CPUS" -u "$(id -u):$(id -g)" \
  -v "$WORK/build":/w -v "$SCRIPT_DIR":/s:ro "$GDAL_IMAGE" \
  python3 /s/prepare.py "/w/$gdb" "/w/$wrecks" "/w/$ocean" /w/depth.gpkg | tee prepare.log
summary="$(tail -n 1 prepare.log)"
jq -e '.dataDate and .features' <<<"$summary" >/dev/null
rm -rf depth wrecks ocean

# One Planetiler at a time on this host (tiles/build-outdoor.sh has the reason).
exec 9>"$DATA_DIR/planetiler/.build.lock"
flock -w "${PLANETILER_LOCK_WAIT:-0}" 9 || {
  echo "!! another Planetiler build is running (PLANETILER_LOCK_WAIT=<seconds> waits for it)" >&2
  exit 1
}
echo ">> tiling"
nice docker run --rm --network none \
  --memory "$MEM" --memory-swap "$MEM" --cpus "$CPUS" -u "$(id -u):$(id -g)" \
  -e JAVA_TOOL_OPTIONS="-Xmx$XMX" \
  -v "$WORK/build":/data -v "$SCRIPT_DIR":/schema:ro "$PLANETILER_IMAGE" \
  generate-custom --schema=/schema/depth-schema.yml --tmpdir=/data/tmp \
  --threads="$CPUS" --output=/data/depth.pmtiles --force
flock -u 9

# The dates travel inside the archive, so a piece cut from it still knows its age.
pmtiles() { docker run --rm --network none -u "$(id -u):$(id -g)" -v "$WORK/build":/d "$PMTILES_IMAGE" "$@"; }
pmtiles show /d/depth.pmtiles --metadata >metadata.json
jq -c --argjson s "$summary" '. + {dataDate: $s.dataDate, wreckDate: $s.wreckDate}' metadata.json >dated.json
pmtiles edit /d/depth.pmtiles --metadata=/d/dated.json

echo ">> checking"
node "$SCRIPT_DIR/check-depth.mjs" depth.pmtiles
if [[ -f "$OUTPUT" ]]; then
  old="$(stat -c %s "$OUTPUT")"
  new="$(stat -c %s depth.pmtiles)"
  if ((new * 10 < old * 8)); then
    echo "!! the new archive is much smaller than the old ($new < $old bytes); not published" >&2
    exit 1
  fi
fi

# A rename on the same disk: the backend never sees half a file.
cp depth.pmtiles "$OUTPUT.next"
mv -f "$OUTPUT.next" "$OUTPUT"
printf '%s\n' "$wanted" >"$built"
rm -rf "$WORK/build"
echo ">> done: $OUTPUT ($(du -h "$OUTPUT" | cut -f1)), $summary"
