#!/usr/bin/env bash
# Runs one Planetiler build inside the Ally-X worker's Ubuntu (WSL2). Sent there by
# build-basemap.sh through ally-x-job, which holds the cross-project worker lock.
#
# Input tar:  image  the tiler, by digest — the caller reads it from tools.json
#             args   one Planetiler argument per line
#             data/  mounted as /data: the sources and the clipping polygon
# Output:     data/out.pmtiles. Its SHA-256 is printed so the caller can check the copy.
set -euo pipefail

run_id="${1:?}"
work="/root/atlas-tiles/$run_id"
input="/mnt/c/soyo/work/$run_id.input"
output="/mnt/c/soyo/results/$run_id.output"
mkdir -p "$work"
# --rm does not cover a job killed at its time limit: the container outlives its client.
trap 'docker rm -f "atlas-$run_id" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
tar -xf "$input" -C "$work"
rm -f "$input"

# The handheld has 16 GB and Windows is using half of it. Take what Windows says is free, less
# what the WSL VM itself costs, and never more than the VM can see. Planetiler keeps its big
# structures in memory-mapped files, so less memory costs time rather than correctness.
vm_mb="$(awk '/^MemAvailable:/ {print int($2 / 1024)}' /proc/meminfo)"
mem_mb=$((${SOYO_HOST_FREE_MB:?} - 1536))
((mem_mb <= vm_mb - 512)) || mem_mb=$((vm_mb - 512))
((mem_mb <= 8192)) || mem_mb=8192
((mem_mb >= 4096)) || { echo "only ${mem_mb} MB for Planetiler; need 4096" >&2; exit 1; }
heap_mb=$((mem_mb / 2))
# One worker per physical core. The second hardware thread buys little and costs heap.
threads=$(($(nproc) / 2))
((threads >= 1)) || threads=1

mapfile -t args <"$work/args"
image="$(<"$work/image")"
[[ "$image" == *@sha256:* ]] || { echo "tiler is not pinned by digest: $image" >&2; exit 1; }
echo "WORKER PLANETILER $image (threads $threads, memory ${mem_mb} MB, heap ${heap_mb} MB)"
docker run --rm --name "atlas-$run_id" -u "$(id -u):$(id -g)" \
  --memory "${mem_mb}m" --memory-swap "${mem_mb}m" \
  -e JAVA_TOOL_OPTIONS="-Xmx${heap_mb}m" \
  -v "$work/data":/data \
  "$image" "${args[@]}" --threads="$threads" --output=/data/out.pmtiles --force

cp "$work/data/out.pmtiles" "$output"
echo "WORKER SHA256 $(sha256sum "$work/data/out.pmtiles" | cut -d' ' -f1)"
