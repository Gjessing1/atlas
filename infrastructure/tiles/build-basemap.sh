#!/usr/bin/env bash
# Builds the self-hosted basemap: OSM extract -> Planetiler -> PMTiles.
#
# Runs Planetiler in Docker (no Java needed on the host). Downloads the OSM
# extract (Geofabrik) plus supporting datasets (Natural Earth, water polygons)
# into a cache dir on first run, then generates a single .pmtiles file that the
# backend serves via HTTP range requests (see backend tile routes).
#
# Intended to run as a scheduled batch job (e.g. weekly, overnight) — never in
# response to a user request (see docs/ARCHITECTURE.md, Hardware Budget).
#
# **The output is clipped to the area's Geofabrik polygon** (`--polygon`), and
# the same .poly is published next to the archive for the tile route to read.
# Without the clip Planetiler emits tiles across the whole *bounding box* of the
# extract, and fills them from its global sources (the water-polygons shapefile,
# Natural Earth). Norway's box is -11.4,57.6 -> 35.5,81.1, so norway.pmtiles
# carried water-only tiles over Stockholm, Helsinki and the Baltic. Those tiles
# are not empty, so the tile route counted them as coverage and served them
# instead of proxying the world upstream: a grey map wherever the box overhangs
# the region. A missing polygon is a hard failure here — building unclipped is
# the bug, not a fallback.
#
# **Where it runs.** With `auto`, the default, the Ally-X worker takes the build when it is
# awake, plugged in and idle, and this host does otherwise, at once — a scheduled night run never
# waits for a handheld. Great Britain took 23 minutes there with 3 GB of transfers included,
# against 41 here, and the two archives were byte-identical (2026-12-22). Both run the same tiler
# digest over the same bytes: this host downloads the sources, keeps them, and publishes the
# archive, and the worker's copies are thrown away. The move happens only before the worker has
# started. A build that started there and failed is a failed build.
# build-outdoor.sh stays local on purpose: it takes 3 minutes here, less than the transfer.
#
# Usage:
#   ./build-basemap.sh [area]              # default area: norway
#   ATLAS_TILES_BACKEND=local ./build-basemap.sh great-britain
#   PLANETILER_CPUS=1 ./build-basemap.sh   # leave the rest of the box usable
#
# Env: ATLAS_TILES_BACKEND auto (default) | local | ally-x (the worker or fail).
#      Local builds only: PLANETILER_CPUS (default 2), PLANETILER_MEMORY (6g),
#      PLANETILER_XMX (3g), PLANETILER_THREADS (defaults to PLANETILER_CPUS),
#      PLANETILER_TMP_DIR (~/.cache/atlas-planetiler; needs ~6x the extract, on an SSD).
#
# Output: $DATA_DIR/tiles/<area>.pmtiles (atomic rename after a successful build)
#     and $DATA_DIR/tiles/<area>.poly (coverage, read by the tile route)
set -euo pipefail

AREA="${1:-norway}"
DATA_DIR="${ATLAS_DATA_DIR:-/mnt/data/atlas}"
CACHE_DIR="$DATA_DIR/planetiler"
TILES_DIR="$DATA_DIR/tiles"
LOG_DIR="$CACHE_DIR/logs"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

BACKEND="${ATLAS_TILES_BACKEND:-auto}"
case "$BACKEND" in
  auto | ally-x | local) ;;
  *) echo "ATLAS_TILES_BACKEND must be auto, ally-x or local, not '$BACKEND'" >&2; exit 2 ;;
esac
JOB_CLIENT="${ALLY_X_JOB_CLIENT:-$HOME/projects/tooling/sysadmin/ally-x-worker/bin/ally-x-job}"
# The worker has 16 GB of RAM and a 110-minute limit per job. Great Britain is 2.2 GB and
# Germany 4.8 GB; Europe is over 30 GB and belongs on neither host.
WORKER_MAX_PBF_BYTES=$((5 * 1024 * 1024 * 1024))

# Every other Atlas build script caps its container (see build-tiles.sh,
# build-index.sh); this one used to run uncapped at Planetiler's default of four
# threads, which is the whole box. Host RAM is 15 GB with swap routinely at
# zero, so --memory-swap == --memory: the container must never reach for swap
# that is not there.
CPUS="${PLANETILER_CPUS:-2}"
MEM="${PLANETILER_MEMORY:-6g}"
XMX="${PLANETILER_XMX:-3g}"
# Planetiler picks threads from the host CPU count, not the cgroup limit, so a
# --cpus 1 run would still start four workers to share one core: more heap
# churn and context switching for no throughput. Keep them equal.
THREADS="${PLANETILER_THREADS:-$CPUS}"

# Pinned by digest in infrastructure/tools.json: this
# archive becomes a pack input, recorded there by size, mtime and digest, and a
# tag that moved would make "which tiler cut this" unanswerable.
PLANETILER_IMAGE="$(jq -er '.planetiler.image' "$SCRIPT_DIR/../tools.json")"

mkdir -p "$CACHE_DIR" "$TILES_DIR" "$LOG_DIR"

LOG="$LOG_DIR/$AREA-$(date -u +%Y%m%dT%H%M%SZ).log"
exec > >(tee -a "$LOG") 2>&1
echo ">> Logging to $LOG"

# The basemap and outdoor builds share this cache (and its downloaded
# norway.osm.pbf), and two Planetiler runs at once would not fit in RAM.
exec 9>"$CACHE_DIR/.build.lock"
if ! flock -n 9; then
  echo "!! another Planetiler build holds $CACHE_DIR/.build.lock — refusing to start" >&2
  exit 1
fi

# Geofabrik publishes the clipping polygon beside every extract, so derive it
# from the same index Planetiler resolves --area against rather than hardcoding
# a continent path.
POLY="$CACHE_DIR/$AREA.poly"
if [ ! -s "$POLY" ]; then
  echo ">> Fetching clipping polygon for $AREA"
  PBF_URL="$(curl -fsSL --retry 3 https://download.geofabrik.de/index-v1.json \
    | jq -er --arg a "$AREA" '[.features[] | select(.properties.id == $a) | .properties.urls.pbf][0]')"
  curl -fsSL --retry 3 -o "$POLY.tmp" "${PBF_URL%-latest.osm.pbf}.poly"
  mv -f "$POLY.tmp" "$POLY"
fi

# Planetiler's own name for an area's extract inside its download directory.
PBF="$CACHE_DIR/sources/$(sed -E 's/[^a-zA-Z]+/_/g' <<<"$AREA").osm.pbf"
OUTPUT="$CACHE_DIR/$AREA.pmtiles"
BUILD_ARGS=(--area="$AREA" --polygon="/data/$AREA.poly")

# Planetiler looks up every way's nodes at random in a memory-mapped file several GB large.
# The data dir is a spinning-disk pool, where Great Britain's 3 GB node map got ~200 reads/s
# and used 0.1 of its 2 cores (2026-12-22); the system disk is NVMe.
TMP_DIR="${PLANETILER_TMP_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/atlas-planetiler}"

planetiler_here() { # planetiler_here <docker flags…> -- <planetiler args…>
  local flags=()
  while [[ "$1" != -- ]]; do flags+=("$1"); shift; done
  shift
  docker run --rm "${flags[@]}" -u "$(id -u):$(id -g)" -v "$CACHE_DIR":/data \
    "$PLANETILER_IMAGE" "$@"
}

# 0 = built, 75 = the worker declined before starting, anything else = the build failed.
build_on_worker() {
  local pbf_bytes job log expected status
  [[ -r "$JOB_CLIENT" ]] || { echo ">> no Ally-X job client at $JOB_CLIENT"; return 75; }
  bash "$JOB_CLIENT" --check || return 75

  # This host owns the sources, so both backends tile the same bytes. Fetching them is
  # network and disk work; a cached extract is reused, as it always was.
  planetiler_here --memory 2g --cpus 1 -e JAVA_TOOL_OPTIONS=-Xmx1g -- \
    "${BUILD_ARGS[@]}" --download --only-download || return 1
  pbf_bytes="$(stat -c %s "$PBF")" || return 1
  if ((pbf_bytes > WORKER_MAX_PBF_BYTES)); then
    echo ">> $AREA is $((pbf_bytes / 1048576)) MB, more than the worker can hold"
    return 75
  fi

  job="$(mktemp -d "$CACHE_DIR/ally-x-job.XXXXXX")" || return 1
  log="$job/log"
  # shellcheck disable=SC2064 # expand now: the name is local to this function
  trap "rm -rf '$job'" EXIT
  printf '%s' "$PLANETILER_IMAGE" >"$job/image"
  printf '%s\n' "${BUILD_ARGS[@]}" >"$job/args"
  mkdir "$job/data"
  ln "$CACHE_DIR/$AREA.poly" "$job/data/" || return 1
  if [[ -f "$CACHE_DIR/tile_weights.tsv.gz" ]]; then
    ln "$CACHE_DIR/tile_weights.tsv.gz" "$job/data/" || return 1
  fi
  mkdir "$job/data/sources"
  ln "$PBF" "$CACHE_DIR/sources/"{lake_centerline.shp,natural_earth_vector.sqlite,water-polygons-split-3857}.zip \
    "$job/data/sources/" || return 1
  # Not compressed: a .pbf and three .zip files would only cost time.
  tar -cf "$job/input.tar" -C "$job" image args data || return 1

  echo ">> Building $AREA.pmtiles on Ally-X ($(du -h "$job/input.tar" | cut -f1) of input)"
  status=0
  bash "$JOB_CLIENT" --input "$job/input.tar" --output "$job/out.pmtiles" \
    --script "$SCRIPT_DIR/worker-planetiler.sh" --docker --transfer-timeout 1800 \
    2>&1 | tee "$log" || status="${PIPESTATUS[0]}"
  if ((status != 0)); then
    rm -rf "$job" # gigabytes of packed input, useless to a local build
    return "$status"
  fi
  # Not anchored to the line start: Planetiler's last colour reset lands in front of it.
  expected="$(sed -nE 's/.*WORKER SHA256 ([0-9a-f]{64}).*/\1/p' "$log" | tail -1)"
  if [[ -z "$expected" ]] || ! sha256sum --status -c - <<<"$expected  $job/out.pmtiles"; then
    echo "!! the archive copied back from Ally-X does not match what it built" >&2
    return 1
  fi
  # A copy from Windows arrives with a mode of its own (0605 once), and the backend serves this.
  chmod 644 "$job/out.pmtiles" || return 1
  mv -f "$job/out.pmtiles" "$OUTPUT" || return 1
  rm -rf "$job"
}

build_here() {
  # Preflight rather than discover it at hour three: a container that cannot get
  # its cap is an OOM kill mid-build, and the atomic publish means a killed build
  # leaves the live archive untouched but wastes the whole run.
  avail_mb="$(awk '/^MemAvailable:/ {print int($2 / 1024)}' /proc/meminfo)"
  need_mb="$(( $(numfmt --from=iec "${MEM^^}") / 1048576 + 512 ))"
  if [ "$avail_mb" -lt "$need_mb" ]; then
    echo "!! only ${avail_mb} MB available, need ~${need_mb} MB for --memory $MEM" >&2
    echo "!! wait for the other build to finish, or lower PLANETILER_MEMORY" >&2
    exit 1
  fi

  mkdir -p "$TMP_DIR"
  # Its own directory, so the cleanup can never reach anything else under TMP_DIR.
  local tmp
  tmp="$(mktemp -d "$TMP_DIR/build.XXXXXX")"
  # shellcheck disable=SC2064 # expand now: the name is local to this function
  trap "rm -rf '$tmp'" EXIT

  echo ">> Building $AREA.pmtiles here (cache: $CACHE_DIR, tmp: $tmp, cpus: $CPUS, mem: $MEM)"
  planetiler_here --memory "$MEM" --memory-swap "$MEM" --cpus "$CPUS" \
    -e JAVA_TOOL_OPTIONS="-Xmx$XMX" -v "$tmp":/scratch -- \
    "${BUILD_ARGS[@]}" --download --tmpdir=/scratch --threads="$THREADS" --output="/data/$AREA.pmtiles" --force
}

started="$SECONDS"
built_on=local
if [[ "$BACKEND" != local ]]; then
  worker_status=0
  build_on_worker || worker_status=$?
  if ((worker_status == 0)); then
    built_on=ally-x
  elif ((worker_status != 75)); then
    echo "!! the Ally-X build failed (exit $worker_status); not repeating it here" >&2
    exit 1
  elif [[ "$BACKEND" == ally-x ]]; then
    echo "!! Ally-X did not take the build and ATLAS_TILES_BACKEND=ally-x forbids building here" >&2
    exit 1
  else
    echo ">> Ally-X did not take the build; building here"
  fi
fi
if [[ "$built_on" == local ]]; then build_here; fi

# Atomic-ish publish: rename within the same filesystem so the backend never
# sees a half-written file. The polygon goes with it — the tile route reads
# <area>.poly to decide whether this archive covers a tile at all.
mv -f "$CACHE_DIR/$AREA.pmtiles" "$TILES_DIR/$AREA.pmtiles"
cp -f "$POLY" "$TILES_DIR/$AREA.poly"
echo ">> Done on $built_on in $(((SECONDS - started) / 60)) min: $TILES_DIR/$AREA.pmtiles ($(du -h "$TILES_DIR/$AREA.pmtiles" | cut -f1))"
