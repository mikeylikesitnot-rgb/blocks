#!/usr/bin/env bash
# Blocks: SSH to Michael's VPS, set up and checked the same way on every computer.
# AutoDealer, TuroApp and the Project Hub portal all deploy to it as `debian-208`.
#
#   vps-ssh.sh check [alias]   exit 0 when this computer can deploy: it really signs in, once.
#                              Otherwise one line saying what to do, exit 1 (2 = the server's
#                              key changed)
#   vps-ssh.sh setup [alias]   add the Host block to ~/.ssh/config (above `Host *`, old
#                              file kept as config.bak-<date>) and save the server's key,
#                              but only when its fingerprint matches the one pinned here
#
# An app's deploy.sh runs `check` first (skip it when DEPLOY_HOST overrides the alias):
#   [ -n "$DEPLOY_HOST" ] || bash node_modules/@mn/blocks/ops/vps-ssh.sh check || exit 1
#
# Blocks is a public repo, so the server's details are not in this file. They are one line,
#   alias|host|user|key file (in the ssh dir)|ED25519 host key fingerprint (SHA256:...)
# in the first of these that exists:
#   $VPS_HOSTS_FILE                  a path you give
#   <app>/ops/vps-hosts              in the app's own private repo: every computer gets it with git
#   ~/.config/blocks/vps-hosts       this computer only
# Without one, `check` uses what ~/.ssh/config already says for the alias. It still signs in with
# strict host key checking, but can't tell you the server moved or compare the pinned fingerprint,
# and `setup` can't run.
#
# The private key (~/.ssh/<key>) is never in a repo. Each computer has its own; its .pub
# line goes in the VPS's ~/.ssh/authorized_keys.
# Works in macOS bash 3.2, Linux and Git Bash on Windows. Tests point it elsewhere with
# VPS_SSH_DIR (default ~/.ssh).
set -u

SSH_DIR="${VPS_SSH_DIR:-$HOME/.ssh}"
CONFIG="$SSH_DIR/config"
KNOWN="$SSH_DIR/known_hosts"
SELF="bash node_modules/@mn/blocks/ops/vps-ssh.sh"

cmd="${1:-check}"
alias="${2:-debian-208}"

# Installed, this script is <app>/node_modules/@mn/blocks/ops/vps-ssh.sh.
APP_HOSTS="$(cd "$(dirname "$0")/../../../.." 2>/dev/null && pwd)/ops/vps-hosts"
MY_HOSTS="${XDG_CONFIG_HOME:-$HOME/.config}/blocks/vps-hosts"
HOSTS_FILE=""
if [ -n "${VPS_HOSTS_FILE:-}" ]; then
  [ -f "$VPS_HOSTS_FILE" ] || { echo "vps-ssh: VPS_HOSTS_FILE is $VPS_HOSTS_FILE, which does not exist" >&2; exit 1; }
  HOSTS_FILE="$VPS_HOSTS_FILE"
elif [ -f "$APP_HOSTS" ]; then HOSTS_FILE="$APP_HOSTS"
elif [ -f "$MY_HOSTS" ]; then HOSTS_FILE="$MY_HOSTS"
fi

ssh_says() { ssh -G -F "$CONFIG" "$alias" 2>/dev/null | awk -v k="$1" '$1 == k { print $2; exit }'; }

HOST="" USER="" KEY="" FP=""
if [ -n "$HOSTS_FILE" ]; then
  known=""
  while IFS='|' read -r a h u k f || [ -n "$a" ]; do
    case "$a" in ''|'#'*) continue ;; esac
    known="$known$a "
    [ "$a" = "$alias" ] || continue
    HOST="$h" USER="$u" KEY="$k" FP=$(printf '%s' "$f" | tr -d '[:space:]')
  done < "$HOSTS_FILE"
  if [ -z "$known" ] || { [ -z "$HOST" ] && [ -n "$known" ]; }; then
    echo "vps-ssh: unknown host alias '$alias' in $HOSTS_FILE (known: ${known% })" >&2
    exit 1
  fi
  case "$USER|$KEY|$FP" in
    ?*"|"?*"|SHA256:"?*) ;;
    *) echo "vps-ssh: the '$alias' line in $HOSTS_FILE must be alias|host|user|key file|SHA256:fingerprint" >&2; exit 1 ;;
  esac
else
  HOST=$(ssh_says hostname)
  # `ssh -G` answers with the alias itself when there is no entry for it.
  if [ "$cmd" = setup ] || [ -z "$HOST" ] || [ "$HOST" = "$alias" ]; then
    echo "vps-ssh: the server's details are not on this computer; put this line in $MY_HOSTS (or ops/vps-hosts in the app's private repo): $alias|<host>|<user>|id_ed25519|SHA256:<the server's ED25519 fingerprint>" >&2
    exit 1
  fi
  USER=$(ssh_says user)
fi

# The fingerprint(s) known_hosts holds for the host, one per line.
known_fps() {
  [ -f "$KNOWN" ] || return 0
  ssh-keygen -F "$HOST" -f "$KNOWN" -l 2>/dev/null | awk '/^[^#]/ { for (i = 1; i <= NF; i++) if ($i ~ /^SHA256:/) print $i }'
}

# The key file the alias uses: the first IdentityFile that exists, else the first one named.
# `ssh -G` prints ~ as it was written, so it is expanded here.
key_file() {
  local f first=""
  while IFS= read -r f; do
    case "$f" in "~/.ssh/"*) f="$SSH_DIR/${f#"~/.ssh/"}" ;; "~/"*) f="$HOME/${f#"~/"}" ;; esac
    [ -n "$first" ] || first="$f"
    [ -f "$f" ] && { echo "$f"; return 0; }
  done <<EOF
$(ssh -G -F "$CONFIG" "$alias" 2>/dev/null | sed -n 's/^identityfile //p')
EOF
  echo "$first"
}

# Signs in once and runs nothing. ControlMaster=no: use a connection that is already open, but
# never start one, which would stay behind holding our output open.
login() {
  local out rc key
  out=$(ssh -F "$CONFIG" -o BatchMode=yes -o ConnectTimeout=10 -o ControlMaster=no \
    -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$KNOWN" "$alias" true 2>&1 </dev/null)
  rc=$?
  [ $rc -eq 0 ] && return 0
  key=$(key_file)
  case "$out" in
    *"Permission denied"*)
      if ! ssh-keygen -y -P "" -f "$key" >/dev/null 2>&1; then
        echo "vps-ssh: $HOST refused the login, and $key has a passphrase (or can't be read), so a deploy can't use it by itself; unlock it with ssh-add $key, then check again. Still refused: add its public key to $USER's ~/.ssh/authorized_keys on the server"
      else
        echo "vps-ssh: $HOST refused the login with $key; add its public key (ssh-keygen -y -f $key prints it) to $USER's ~/.ssh/authorized_keys on the server"
      fi ;;
    *)
      echo "vps-ssh: could not sign in to $HOST (offline, or the firewall's SSH limit: wait a minute): $(printf '%s\n' "$out" | tail -n 1)" ;;
  esac
  return 1
}

# Prints the first problem and returns 1 (2 for a changed server key), or returns 0.
problems() {
  local got key
  got=$(ssh_says hostname)
  if [ "$got" != "$HOST" ]; then
    if [ "$got" != "$alias" ]; then
      echo "vps-ssh: '$alias' in $CONFIG points to $got, but the VPS is now $HOST; change HostName to $HOST and IdentityFile to ~/.ssh/$KEY"
      return 1
    fi
    echo "vps-ssh: no '$alias' entry in $CONFIG; run: $SELF setup"
    return 1
  fi
  key=$(key_file)
  if [ ! -f "$key" ]; then
    echo "vps-ssh: no private key $key on this computer; make one with ssh-keygen -t ed25519 -f $key and add its .pub line to the server's authorized_keys"
    return 1
  fi
  local fps
  fps=$(known_fps)
  if [ -z "$fps" ]; then
    # Without the pinned fingerprint there is nothing safe to compare a new key with.
    if [ -z "$FP" ]; then
      echo "vps-ssh: the server's key for $HOST is not saved yet; put the server's line in $MY_HOSTS, then run: $SELF setup"
      return 1
    fi
    echo "vps-ssh: the server's key for $HOST is not saved yet; run: $SELF setup"
    return 1
  fi
  if [ -n "$FP" ] && ! printf '%s\n' "$fps" | grep -qxF "$FP"; then
    echo "vps-ssh: STOP. known_hosts holds a different key for $HOST than the pinned $FP. Find out why before deploying (server rebuilt? someone in between?); do not just delete the line."
    return 2
  fi
  login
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
    got=$(ssh_says hostname)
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
