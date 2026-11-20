#!/usr/bin/env bash
# Unattended responsive-web review tour in the matching Playwright container (../e2e/README.md,
# "Screenshot review tour"), against a running Atlas (default: the deployed backend on :3100).
# The dashboard in ~/projects/tooling/uiux-reviews runs it from the browser.
#
#   apps/web/scripts/review-tour.sh --out <new folder> [--compare <previous web review>]
#     [--sizes phone,tablet,desktop] [--url http://127.0.0.1:3100]
#
# The output and baseline folders are mounted at their own host paths, so paths in the report
# read the same inside and outside the container.
# Exit status: 0 clean · 1 tour finished with failed screens · 2 setup failed.
set -uo pipefail

usage() { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; }
out='' compare='' sizes='phone,tablet,desktop' url='http://127.0.0.1:3100'
image=mcr.microsoft.com/playwright:v1.61.1-noble
while (($#)); do
  case "$1" in
    --out) out="$2"; shift 2 ;;
    --compare) compare="$2"; shift 2 ;;
    --sizes) sizes="$2"; shift 2 ;;
    --url) url="$2"; shift 2 ;;
    -h | --help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done
[[ -n "$out" ]] || { echo "--out is required" >&2; exit 2; }
root="$(cd "$(dirname "$0")/../../.." && pwd)"
log() { echo "[$(date -u +%FT%TZ)] $*"; }

mkdir -p "$out" || exit 2
out="$(cd "$out" && pwd)"
mounts=(-v "$root:$root:ro" -v "$out:$out")
args=(--tour --size "$sizes" --url "$url" --out "$out")
if [[ -n "$compare" ]]; then
  [[ -f "$compare/manifest.json" ]] || { log "FAILED: --compare has no manifest.json: $compare"; exit 2; }
  compare="$(cd "$compare" && pwd)"
  mounts+=(-v "$compare:$compare:ro")
  args+=(--compare "$compare")
fi
if ! curl -fsS --max-time 10 "$url/api/health" >/dev/null; then
  log "FAILED: no Atlas answers at $url/api/health"
  exit 2
fi
log "deployed: $(curl -fsS --max-time 10 "$url/api/health")"

# The dashboard's progress bar: every recipe at every size.
IFS=, read -ra size_list <<<"$sizes"
echo "REVIEW-PLAN total=$(($(node apps/web/scripts/play-review.mjs --list | wc -l) * ${#size_list[@]}))"

name="atlas-web-review-$$"
# The runner stops on SIGTERM at the next screen boundary and keeps its partial report.
trap 'log "interrupted"; docker stop -t 60 "$name" >/dev/null 2>&1; exit 2' INT TERM
docker run --rm --init --name "$name" --network host "${mounts[@]}" -w "$root" \
  -u "$(id -u):$(id -g)" -e HOME=/tmp "$image" \
  node apps/web/scripts/play-review.mjs "${args[@]}" &
wait $!
code=$?
log "tour exited $code"
[[ -f "$out/manifest.json" ]] || { log "FAILED: the tour wrote no manifest.json"; exit 2; }
((code == 0)) && exit 0
if node -e 'process.exit(JSON.parse(require("fs").readFileSync(process.argv[1])).stopped ? 0 : 1)' "$out/manifest.json"; then
  exit 2
fi
exit 1
