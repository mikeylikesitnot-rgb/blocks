#!/usr/bin/env bash
# Runs a repo's checks side by side and shows each one's output whole when it ends, so the lines never mix.
# For a repo's scripts/ci-local.sh (bash 3.2+), sourced after npm ci:
#
#   . node_modules/@mn/blocks/ops/lanes.sh
#   lanes_start                    # makes $LANES_DIR for the outputs; it goes away when the script ends
#   lane lint npm run lint         # starts a check aside: <name> <command or function...>
#   lane test tests
#   lanes_wait || exit 1           # waits for all of them; fails if any did, naming them in $LANES_FAILED
#   lanes_finish                   # the script's LAST line: without it the script ends as failed
#
# lanes_finish is there because macOS's bash 3.2 ends a script with a trap as passed when it stops at an unset variable.
#
# A function with several commands must join them with && (or be `bash -ec '...'`): only its last one counts, as in any
# `f || ...`. The checks must share nothing that one of them writes: give the build a copy of the folder, and each test
# worker its own database. `==> step <name>: passed in 12s` is what the ci command (claude-skills/scripts/ci.sh) reads
# for its times. lanes_start sets the EXIT, INT, TERM and HUP traps, so a stopped run takes its checks with it. A script
# with clean-up of its own defines lanes_cleanup, which runs once they are stopped and before $LANES_DIR goes; it must
# not set an EXIT trap, which would replace the one that guards the result. Call lane and lanes_wait plainly, not in a pipe.

LANES_DIR=; LANES_NAMES=; LANES_LEFT=; LANES_FAILED=; LANES_WAITED=; LANES_FINISHED=

lanes_stop_tree() { local c IFS=$' \t\n'; for c in $(pgrep -P "$1" 2>/dev/null); do lanes_stop_tree "$c"; done; kill "$1" 2>/dev/null || true; }

lanes_end() {
  local rc=$? n IFS=$' \t\n'
  # Only those without a result: the number of one that ended may belong to another program by now.
  for n in $LANES_NAMES; do [ -f "$LANES_DIR/$n.done" ] || lanes_stop_tree "$(cat "$LANES_DIR/$n.pid" 2>/dev/null || echo none)"; done
  if declare -F lanes_cleanup >/dev/null; then ( lanes_cleanup ) || true; fi
  [ -z "$LANES_DIR" ] || rm -rf "$LANES_DIR" || true
  if [ "$rc" = 0 ] && [ -z "$LANES_FINISHED" ]; then echo "ABORT: the script ended before lanes_finish, so this is not a pass" >&2; rc=1; fi
  exit "$rc"
}

lanes_start() {
  trap lanes_end EXIT
  trap 'exit 130' INT TERM HUP
  LANES_DIR=$(mktemp -d "${TMPDIR:-/tmp}/lanes.XXXXXX") || { LANES_DIR=; echo "lanes_start: can't make a folder" >&2; return 1; }
  LANES_DIR=$(cd "$LANES_DIR" && pwd) # whole, for a check that changes folder
}

# A check that can't be started has failed, also in a script without set -e. The file is for one refused in a pipe.
lanes_refuse() { echo "lane: $1" >&2; LANES_FAILED="$LANES_FAILED ${2:-?}"; [ -z "$LANES_DIR" ] || : > "$LANES_DIR/refused"; return 2; }

lane() {
  local _lane=${1:-}
  [ $# -ge 2 ] || { lanes_refuse "needs a name and a command"; return 2; }
  shift
  # No capitals: on a Mac's disk Test.done and test.done are one file. Spelled out, as a-z takes in capitals in some languages.
  case $_lane in ''|*[!abcdefghijklmnopqrstuvwxyz0123456789_-]*) lanes_refuse "a name is lower-case letters, digits, - and _: \"$_lane\""; return 2 ;; esac
  [ -n "$LANES_DIR" ] || { lanes_refuse "call lanes_start first" "$_lane"; return 2; }
  [ -z "$LANES_WAITED" ] || { lanes_refuse "$_lane comes after lanes_wait" "$_lane"; return 2; }
  case " $LANES_NAMES " in *" $_lane "*) lanes_refuse "there are two called $_lane" "$_lane"; return 2 ;; esac
  (
    trap - EXIT INT TERM HUP
    _lane_rc=0; _lane_from=$SECONDS
    "$@" > "$LANES_DIR/$_lane.log" 2>&1 < /dev/null || _lane_rc=$?
    echo "$_lane_rc $((SECONDS - _lane_from))" > "$LANES_DIR/$_lane.tmp" && mv "$LANES_DIR/$_lane.tmp" "$LANES_DIR/$_lane.done"
  ) &
  LANES_NAMES="$LANES_NAMES $_lane"; LANES_LEFT="$LANES_LEFT $_lane"
  echo "$!" > "$LANES_DIR/$_lane.pid"
}

# The output of a check, ending in a line break so the step line stands on its own.
lanes_show() { printf '\n==> %s\n' "$1"; cat "$LANES_DIR/$1.log" 2>/dev/null || true; [ -z "$(tail -c 1 "$LANES_DIR/$1.log" 2>/dev/null)" ] || echo; }

lanes_wait() {
  local n f still code secs IFS=$' \t\n'
  while [ -n "$LANES_LEFT" ]; do
    still=
    for n in $LANES_LEFT; do
      if [ ! -f "$LANES_DIR/$n.done" ]; then
        if kill -0 "$(cat "$LANES_DIR/$n.pid" 2>/dev/null || echo none)" 2>/dev/null; then still="$still $n"; continue; fi
        # Gone without a result (killed, or the disk is full): a failure, not something to wait for. Looked at again,
        # because it may have ended between the two checks.
        if [ ! -f "$LANES_DIR/$n.done" ]; then
          lanes_show "$n"; echo "$n stopped without a result"; echo "==> step $n: failed in 0s"
          LANES_FAILED="$LANES_FAILED $n"; continue
        fi
      fi
      # Emptied first: an unreadable result must not pass on the last check's.
      code=; secs=
      read -r code secs < "$LANES_DIR/$n.done" || code=
      lanes_show "$n"
      if [ "$code" = 0 ]; then echo "==> step $n: passed in ${secs}s"
      else echo "==> step $n: failed in ${secs:-0}s"; LANES_FAILED="$LANES_FAILED $n"; fi
    done
    LANES_LEFT=$still
    [ -z "$LANES_LEFT" ] || sleep 0.3
  done
  LANES_WAITED=1
  # Started in a pipe or a ( ), so this shell never knew of it and didn't wait.
  for f in "$LANES_DIR"/*.pid; do
    [ -n "$LANES_DIR" ] && [ -e "$f" ] || continue
    n=$(basename "$f" .pid)
    case " $LANES_NAMES " in *" $n "*) ;; *) echo "lane: $n was started in a subshell, so nothing waited for it" >&2; LANES_FAILED="$LANES_FAILED $n" ;; esac
  done
  if [ -z "$LANES_FAILED" ] && [ -e "$LANES_DIR/refused" ]; then LANES_FAILED="a refused check"; fi
  LANES_FAILED=${LANES_FAILED# }
  [ -z "$LANES_FAILED" ] || { echo "ABORT: failed: $LANES_FAILED" >&2; return 1; }
  [ -n "$LANES_NAMES" ] || { echo "ABORT: no checks were started" >&2; return 1; }
}

lanes_finish() {
  [ -n "$LANES_WAITED" ] && [ -n "$LANES_NAMES" ] && [ -z "$LANES_FAILED" ] || { echo "ABORT: lanes_finish without a passed lanes_wait" >&2; exit 1; }
  LANES_FINISHED=1
}
