# shellcheck shell=bash
# Sourced by the producers that run from cron (POI, NVDB, depth). Makes sure the `node`
# on PATH can import node:sqlite (Node >= 22.5), and fails fast if none can.
#
# Why this exists: cron's PATH is /usr/bin:/bin, and the node there is the
# distro's v18, which has no node:sqlite. Run by hand from a login shell, the
# scripts got nvm's Node and worked. Run from cron, every one died at its first
# SQLite step: the NVDB refresh failed every night from its 2026-10-03 install,
# and the 2026-11-01 POI refresh failed only after an 80-minute Europe cut. The
# check has to come before any heavy work.
#
# Order: the node already on PATH if it is good enough, otherwise the newest nvm
# install that is. On success that install's bin/ (with its npm) goes first on
# PATH.

atlas_require_node() {
  local probe='import("node:sqlite").then(() => process.exit(0), () => process.exit(1))'
  if command -v node >/dev/null 2>&1 && node -e "$probe" >/dev/null 2>&1; then
    return 0
  fi
  local found dir
  found="$(command -v node 2>/dev/null && node -v 2>/dev/null || echo none)"
  while IFS= read -r dir; do
    if [[ -x "$dir/node" ]] && "$dir/node" -e "$probe" >/dev/null 2>&1; then
      export PATH="$dir:$PATH"
      echo ">> Using $(node -v) from $dir (PATH node lacks node:sqlite)"
      return 0
    fi
  done < <(ls -d "${NVM_DIR:-$HOME/.nvm}"/versions/node/v*/bin 2>/dev/null | sort -rV)
  echo "no Node with node:sqlite (>= 22.5) on PATH or under nvm; found: ${found//$'\n'/ }" >&2
  return 1
}
