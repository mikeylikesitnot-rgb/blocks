#!/usr/bin/env bash
# Blocks: SSH to Michael's VPS, set up and checked the same way on every computer.
# AutoDealer, TuroApp and the Project Hub portal all deploy to it as `debian-208`.
#
#   vps-ssh.sh check [alias]   exit 0 when this computer can deploy; otherwise one line
#                              saying what to run, exit 1 (2 = the server's key changed)
#   vps-ssh.sh setup [alias]   add the Host block to ~/.ssh/config (above `Host *`, old
#                              file kept as config.bak-<date>) and save the server's key,
#                              but only when its fingerprint matches the one pinned here
#
# An app's deploy.sh runs `check` first (skip it when DEPLOY_HOST overrides the alias):
#   [ -n "$DEPLOY_HOST" ] || bash node_modules/@mn/blocks/ops/vps-ssh.sh check || exit 1
#
# The private key (~/.ssh/<key>) is never in a repo. Each computer has its own; its .pub
# line goes in the VPS's ~/.ssh/authorized_keys.
# Works in macOS bash 3.2, Linux and Git Bash on Windows. Tests point it elsewhere with
# VPS_SSH_DIR (default ~/.ssh).
set -u

# alias | host | user | key file (in the ssh dir) | ED25519 host key fingerprint
HOSTS="debian-208|208.113.218.106|debian|id_ed25519|SHA256:vBUHHUZoXXMeeuJoEWX9syP87Nem+EpzD1Uw5Ej4u5c"

SSH_DIR="${VPS_SSH_DIR:-$HOME/.ssh}"
CONFIG="$SSH_DIR/config"
KNOWN="$SSH_DIR/known_hosts"
SELF="bash node_modules/@mn/blocks/ops/vps-ssh.sh"

cmd="${1:-check}"
alias="${2:-debian-208}"
row=""
for r in $HOSTS; do
  case "$r" in "$alias|"*) row="$r" ;; esac
done
if [ -z "$row" ]; then
  echo "vps-ssh: unknown host alias '$alias' (known: $(for r in $HOSTS; do printf '%s ' "${r%%|*}"; done))" >&2
  exit 1
fi
IFS='|' read -r _ HOST USER KEY FP <<EOF
$row
EOF

# The fingerprint(s) known_hosts holds for the host, one per line.
known_fps() {
  [ -f "$KNOWN" ] || return 0
  ssh-keygen -F "$HOST" -f "$KNOWN" -l 2>/dev/null | awk '/^[^#]/ { for (i = 1; i <= NF; i++) if ($i ~ /^SHA256:/) print $i }'
}

# Prints the first problem and returns 1 (2 for a changed server key), or returns 0.
problems() {
  if [ ! -f "$SSH_DIR/$KEY" ]; then
    echo "vps-ssh: no private key $SSH_DIR/$KEY on this computer; make one with ssh-keygen -t ed25519 and add its .pub line to the server's authorized_keys"
    return 1
  fi
  local got
  got=$(ssh -G -F "$CONFIG" "$alias" 2>/dev/null | awk '$1 == "hostname" { print $2; exit }')
  if [ "$got" != "$HOST" ]; then
    if [ "$got" != "$alias" ]; then
      echo "vps-ssh: '$alias' in $CONFIG points to $got, but the VPS is now $HOST; change HostName to $HOST and IdentityFile to ~/.ssh/$KEY"
      return 1
    fi
    echo "vps-ssh: no '$alias' entry in $CONFIG; run: $SELF setup"
    return 1
  fi
  local fps
  fps=$(known_fps)
  if [ -z "$fps" ]; then
    echo "vps-ssh: the server's key for $HOST is not saved yet; run: $SELF setup"
    return 1
  fi
  if ! printf '%s\n' "$fps" | grep -qxF "$FP"; then
    echo "vps-ssh: STOP. known_hosts holds a different key for $HOST than the pinned $FP. Find out why before deploying (server rebuilt? someone in between?); do not just delete the line."
    return 2
  fi
  return 0
}

add_block() {
  mkdir -p "$SSH_DIR" && chmod 700 "$SSH_DIR"
  [ -f "$CONFIG" ] && cp -p "$CONFIG" "$CONFIG.bak-$(date +%Y-%m-%d)"
  local block tmp
  block="# Michael's VPS (AutoDealer, TuroApp, Project Hub portal deploys). Written by Blocks ops/vps-ssh.sh.
Host $alias
    HostName $HOST
    User $USER
    IdentityFile ~/.ssh/$KEY
    IdentitiesOnly yes
    ControlMaster auto
    ControlPath ~/.ssh/cm-%C
    ControlPersist 2m
"
  tmp="$CONFIG.vps-ssh.$$"
  if [ -f "$CONFIG" ] && grep -q '^Host \*[[:space:]]*$' "$CONFIG"; then
    # Above `Host *`: ssh uses the first value it finds, so the catch-all must come last.
    BLOCK="$block" awk 'BEGIN { b = ENVIRON["BLOCK"] } !done && /^Host \*[[:space:]]*$/ { printf "%s\n", b; done = 1 } { print }' "$CONFIG" > "$tmp"
  else
    { [ -f "$CONFIG" ] && cat "$CONFIG" && echo; printf '%s' "$block"; } > "$tmp"
  fi
  mv "$tmp" "$CONFIG" && chmod 600 "$CONFIG"
  echo "vps-ssh: added '$alias' to $CONFIG"
}

save_key() {
  local scan got
  scan=$(ssh-keyscan -T 10 -t ed25519 "$HOST" 2>/dev/null | grep -v '^#')
  if [ -z "$scan" ]; then
    echo "vps-ssh: could not read $HOST's key (offline, or the firewall's SSH limit: wait a minute)" >&2
    return 1
  fi
  got=$(printf '%s\n' "$scan" | ssh-keygen -lf - 2>/dev/null | awk '{ print $2; exit }')
  if [ "$got" != "$FP" ]; then
    echo "vps-ssh: STOP. $HOST offers key $got, not the pinned $FP. Nothing saved. Check the server's key in the VPS provider's console before trusting it." >&2
    return 2
  fi
  mkdir -p "$SSH_DIR" && touch "$KNOWN" && chmod 600 "$KNOWN"
  printf '%s\n' "$scan" >> "$KNOWN"
  echo "vps-ssh: saved $HOST's key ($FP) to $KNOWN"
}

case "$cmd" in
  check)
    msg=$(problems); rc=$?
    [ $rc -eq 0 ] && { echo "vps-ssh: $alias ready"; exit 0; }
    echo "$msg" >&2; exit $rc
    ;;
  setup)
    got=$(ssh -G -F "$CONFIG" "$alias" 2>/dev/null | awk '$1 == "hostname" { print $2; exit }')
    # An entry for another address (the VPS moved) is changed by hand: ssh uses the first
    # match, so a second block below it would never be read.
    if [ -n "$got" ] && [ "$got" != "$HOST" ] && [ "$got" != "$alias" ]; then
      problems >&2; exit 1
    fi
    [ "$got" = "$HOST" ] || add_block
    fps=$(known_fps)
    if [ -n "$fps" ] && ! printf '%s\n' "$fps" | grep -qxF "$FP"; then
      echo "vps-ssh: STOP. known_hosts already holds a different key for $HOST. Not touching it; find out why first." >&2
      exit 2
    fi
    [ -n "$fps" ] || save_key || exit $?
    msg=$(problems); rc=$?
    [ $rc -eq 0 ] && { echo "vps-ssh: $alias ready"; exit 0; }
    echo "$msg" >&2; exit $rc
    ;;
  *)
    echo "usage: vps-ssh.sh check|setup [alias]" >&2; exit 64 ;;
esac
