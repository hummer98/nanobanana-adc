#!/bin/sh
# SessionStart hook of the Claude Code plugin: make the CLI runnable from the
# plugin directory (install runtime dependencies, compile dist/).
#
#   usage: plugin-setup.sh <plugin root>
#
# A plugin checkout has no node_modules/ and no dist/. Both are produced in a
# private staging directory and moved into place by rename, dist/ last, so:
#   - an interrupted run leaves nothing half-written and the next one starts over
#   - dist/.plugin-stamp (package.json + lockfile) marks a finished setup
#   - sessions starting together are serialised by a lock; the others wait and
#     find the work done
#
# node_modules/ and dist/ made by a developer (no stamp) are never replaced.
# stdout stays empty: Claude Code adds SessionStart stdout to the context.

set -u

ROOT=${1:?usage: plugin-setup.sh <plugin root>}
cd "$ROOT" || exit 1

LOCK=.plugin-setup.lock
STAGE=.plugin-setup.$$
WAIT_SECONDS=${PLUGIN_SETUP_WAIT_SECONDS:-240}

stamp() {
  cat package.json
  if [ -f package-lock.json ]; then cat package-lock.json; fi
}

# Built by this script, but for another package.json / lockfile.
is_outdated() {
  [ -f dist/.plugin-stamp ] && ! stamp | cmp -s - dist/.plugin-stamp
}

is_ready() {
  [ -f dist/cli.js ] && [ -d node_modules ] && ! is_outdated
}

is_ready && exit 0

fail() {
  echo "nanobanana-adc: plugin setup failed: $1" >&2
  if [ -f "$STAGE/log" ]; then tail -n 20 "$STAGE/log" >&2; fi
  echo "nanobanana-adc: it will be retried when the next session starts." >&2
  exit 1
}

# --- lock: a symlink whose target is the owner's pid (created atomically) ---

locked=
cleanup() {
  rm -rf "$STAGE"
  if [ -n "$locked" ] && [ "$(readlink "$LOCK" 2>/dev/null)" = "$$" ]; then
    rm -f "$LOCK"
  fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

[ -w . ] || fail "$ROOT is not writable"

waited=0
until ln -s "$$" "$LOCK" 2>/dev/null; do
  owner=$(readlink "$LOCK" 2>/dev/null) || owner=
  if [ -n "$owner" ] && ! kill -0 "$owner" 2>/dev/null; then
    # The owner died. Move the lock aside, then check it is still the one we
    # judged; if another session took over in between, give its lock back.
    if mv "$LOCK" "$LOCK.$$" 2>/dev/null; then
      moved=$(readlink "$LOCK.$$" 2>/dev/null)
      rm -f "$LOCK.$$"
      [ "$moved" = "$owner" ] || ln -s "$moved" "$LOCK" 2>/dev/null
    fi
    continue
  fi
  [ "$waited" -lt "$WAIT_SECONDS" ] ||
    fail "timed out waiting for another session (pid ${owner:-unknown}); if none is running, remove $ROOT/$LOCK"
  sleep 1
  waited=$((waited + 1))
done
locked=1

# Another session may have finished while we waited.
is_ready && exit 0

# Staging directories of runs that were killed.
for d in .plugin-setup.[0-9]*; do
  [ -d "$d" ] && rm -rf "$d"
done

# --- build in staging ---

command -v npm >/dev/null 2>&1 || fail "npm not found in PATH"

outdated=
is_outdated && outdated=1
need_dist=
if [ -n "$outdated" ] || [ ! -f dist/cli.js ]; then need_dist=1; fi

mkdir "$STAGE" || fail "cannot write to $ROOT"
cp package.json "$STAGE/" || fail "cannot copy package.json"
install=install
if [ -f package-lock.json ]; then
  cp package-lock.json "$STAGE/" || fail "cannot copy package-lock.json"
  install=ci
fi

run() {
  (cd "$STAGE" && "$@") >>"$STAGE/log" 2>&1
}

if [ -n "$need_dist" ]; then
  cp -R src tsconfig.json "$STAGE/" || fail "cannot copy the sources"
  run npm "$install" --include=dev --no-audit --no-fund || fail "npm $install"
  run node_modules/.bin/tsc -p tsconfig.json || fail "tsc"
  [ -f "$STAGE/dist/cli.js" ] || fail "tsc produced no dist/cli.js"
  run npm prune --omit=dev --no-audit --no-fund || fail "npm prune"
  stamp >"$STAGE/dist/.plugin-stamp" || fail "cannot write the stamp"
else
  run npm "$install" --omit=dev --no-audit --no-fund || fail "npm $install"
fi

# --- publish: node_modules first, dist (with the stamp) last ---

if [ -n "$outdated" ] || [ -L node_modules ] || [ ! -d node_modules ]; then
  if [ -e node_modules ] || [ -L node_modules ]; then
    mv node_modules "$STAGE/old_node_modules" || fail "cannot replace node_modules"
  fi
  mv "$STAGE/node_modules" node_modules || fail "cannot move node_modules into place"
fi

if [ -n "$need_dist" ]; then
  if [ -e dist ]; then
    mv dist "$STAGE/old_dist" || fail "cannot replace dist"
  fi
  mv "$STAGE/dist" dist || fail "cannot move dist into place"
fi
