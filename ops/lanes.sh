#!/usr/bin/env bash
# Runs a repo's checks side by side and shows each one's output whole when it ends, so the lines never mix.
# For a repo's scripts/ci-local.sh (bash 3.2+), sourced after npm ci:
#
#   . node_modules/@mn/blocks/ops/lanes.sh
#   lanes_start                    # makes $LANES_DIR for the outputs; it goes away when the script ends
#   lane lint npm run lint         # starts a check aside: <name> <command or function...>
#   lane test tests
#   lanes_wait || exit 1           # waits for all of them; fails if any did, naming them in $LANES_FAILED
#
# The checks must share nothing that one of them writes: give the build a copy of the folder, and each test worker its
# own database. `==> step <name>: passed in 12s` is what the ci command (claude-skills/scripts/ci.sh) reads for its times.
# lanes_start sets the EXIT, INT, TERM and HUP traps, so a stopped run takes its checks with it. A script with clean-up
# of its own defines lanes_cleanup, which runs first.

LANES_DIR=; LANES_PIDS=; LANES_LEFT=; LANES_FAILED=

lanes_stop_tree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do lanes_stop_tree "$c"; done; kill "$1" 2>/dev/null || true; }

lanes_end() {
  local p
  for p in $LANES_PIDS; do lanes_stop_tree "$p"; done
  if declare -F lanes_cleanup >/dev/null; then lanes_cleanup || true; fi
  rm -rf "$LANES_DIR"
}

lanes_start() {
  LANES_DIR=$(mktemp -d) || return 1
  trap lanes_end EXIT
  trap 'exit 130' INT TERM HUP
}

lane() {
  local name=$1; shift
  [ -n "$LANES_DIR" ] || { echo "lane: call lanes_start first" >&2; return 2; }
  case $name in ''|*[!A-Za-z0-9_-]*) echo "lane: a name is letters, digits, - and _: \"$name\"" >&2; return 2 ;; esac
  case " $LANES_LEFT " in *" $name "*) echo "lane: there are two called $name" >&2; return 2 ;; esac
  (
    trap - EXIT INT TERM HUP
    s=0; from=$SECONDS
    "$@" > "$LANES_DIR/$name.log" 2>&1 < /dev/null || s=$?
    echo "$s $((SECONDS - from))" > "$LANES_DIR/$name.tmp"; mv "$LANES_DIR/$name.tmp" "$LANES_DIR/$name.done"
  ) &
  echo "$!" > "$LANES_DIR/$name.pid"
  LANES_PIDS="$LANES_PIDS $!"; LANES_LEFT="$LANES_LEFT $name"
}

lanes_wait() {
  local n still code secs
  while [ -n "$LANES_LEFT" ]; do
    still=
    for n in $LANES_LEFT; do
      if [ ! -f "$LANES_DIR/$n.done" ]; then
        if kill -0 "$(cat "$LANES_DIR/$n.pid")" 2>/dev/null; then still="$still $n"; continue; fi
        # Gone without a result (killed, or the disk is full): a failure, not something to wait for. Looked at again,
        # because it may have ended between the two checks.
        if [ ! -f "$LANES_DIR/$n.done" ]; then
          printf '\n==> %s\n' "$n"; cat "$LANES_DIR/$n.log" 2>/dev/null || true
          echo "$n stopped without a result"; echo "==> step $n: failed in 0s"
          LANES_FAILED="$LANES_FAILED $n"; continue
        fi
      fi
      read -r code secs < "$LANES_DIR/$n.done"
      printf '\n==> %s\n' "$n"; cat "$LANES_DIR/$n.log"
      if [ "$code" = 0 ]; then echo "==> step $n: passed in ${secs}s"
      else echo "==> step $n: failed in ${secs}s"; LANES_FAILED="$LANES_FAILED $n"; fi
    done
    LANES_LEFT=$still
    [ -z "$LANES_LEFT" ] || sleep 0.3
  done
  LANES_FAILED=${LANES_FAILED# }
  [ -z "$LANES_FAILED" ] || { echo "ABORT: failed: $LANES_FAILED" >&2; return 1; }
}
