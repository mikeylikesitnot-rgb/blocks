/*
 * Computer health (PH-755): what a work computer should have, checked by `apps.mjs health --json`.
 *
 * Each check is a small script: it prints one line to show (a version, "3 outdated") and exits
 * 0 = ok, 3 = not installed (an optional tool, shown neutral), anything else = needs attention.
 * Entries with `autofix` are added to TOOLS, so `apps.mjs fix <id>` runs them like any other tool.
 * Only lookups here: nothing is installed or changed by a check.
 */

import { spawn } from 'node:child_process';

const sh = (script) => ['sh', ['-c', script]];
const ps = (script) => ['powershell', ['-NoProfile', '-NonInteractive', '-Command', script]];
// Node runs the runner and the agent, and Tailscale is their link to the Hub: a Fix mid-job must not upgrade either.
const BREW_KEEP = 'node(@[0-9]+)?|tailscale';
const BREW_OUTDATED = `HOMEBREW_NO_AUTO_UPDATE=1 brew outdated --formula --quiet`;

export const ABSENT = 3;

/** id -> { label, group, check: {os: [cmd, args]}, fix?: {os: text}, autofix?: {os: steps}, timeout? (ms) } */
export const HEALTH_TOOLS = {
  'os-updates': {
    label: 'System updates', group: 'Updates', timeout: 180_000,
    // macOS's own background check keeps its list here, so this is instant and needs no network or root. macOS 27
    // no longer writes LastRecommendedUpdatesAvailable; RecommendedUpdates (one "Product Key" per update) is still there.
    check: {
      darwin: sh('p=/Library/Preferences/com.apple.SoftwareUpdate; d=$(defaults read $p LastSuccessfulDate 2>/dev/null) || { echo "Never checked"; exit 1; }; n=$(defaults read $p RecommendedUpdates 2>/dev/null | grep -c "Product Key"); if [ "$n" -gt 0 ]; then echo "$n waiting"; exit 1; fi; echo "Up to date (checked ${d%% *})"'),
      win32: ps("try { $n = (New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher().Search(\"IsInstalled=0 and IsHidden=0 and Type='Software'\").Updates.Count } catch { \"Couldn't ask Windows Update\"; exit 1 }; if ($n -gt 0) { \"$n waiting\"; exit 1 }; 'Up to date'"),
    },
    fix: { darwin: 'System Settings → General → Software Update', win32: 'Settings → Windows Update' },
  },
  'brew-outdated': {
    label: 'Homebrew packages', group: 'Updates', timeout: 120_000,
    // Formulae only: casks can need sudo, which has no terminal here. Counts what the last `brew update` knew.
    check: { darwin: sh(`command -v brew >/dev/null || { echo "Homebrew not installed"; exit 3; }; o=$(${BREW_OUTDATED}) || { echo "brew outdated failed"; exit 1; }; n=$(printf "%s\\n" "$o" | grep -vxE "${BREW_KEEP}" | grep -c .); if [ "$n" != 0 ]; then echo "$n outdated"; exit 1; fi; echo "All current"`) },
    fix: { darwin: 'brew update && brew upgrade (not node or tailscale)' },
    autofix: { darwin: [sh(`set -e; brew update; o=$(${BREW_OUTDATED} | grep -vxE "${BREW_KEEP}" || true); [ -z "$o" ] || brew upgrade --formula $o`)] },
  },
  'winget-outdated': {
    label: 'winget packages', group: 'Updates', timeout: 120_000,
    // No Fix here: --all would upgrade Node and Tailscale under the agent, and an installer can wait on UAC (PH-756).
    check: { win32: ps("if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { 'winget not installed'; exit 3 }; $o = winget upgrade --accept-source-agreements --disable-interactivity 2>&1 | Out-String; if ($o -match '(\\d+) upgrades? available') { \"$($Matches[1]) outdated\"; exit 1 }; if ($LASTEXITCODE -ne 0) { 'winget failed'; exit 1 }; 'All current'") },
    fix: { win32: 'winget upgrade --all' },
  },
  'xcode-select': {
    label: 'Xcode selected', group: 'Xcode',
    check: { darwin: sh('[ -d /Applications/Xcode.app ] || { echo "Xcode app not installed"; exit 3; }; p=$(xcode-select -p 2>/dev/null); case "$p" in /Applications/Xcode.app/*) echo "$p";; *) echo "Points at ${p:-nothing}"; exit 1;; esac') },
    fix: { darwin: 'sudo xcode-select -s /Applications/Xcode.app' },
  },
  'xcode-license': {
    label: 'Xcode license', group: 'Xcode',
    // The app's own xcodebuild: the one on PATH may be the command-line tools', which has no license to check.
    check: { darwin: sh('x=/Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild; [ -x "$x" ] || { echo "Xcode app not installed"; exit 3; }; "$x" -license check >/dev/null 2>&1 && echo "Accepted" || { echo "Not accepted"; exit 1; }') },
    fix: { darwin: 'sudo xcodebuild -license accept' },
  },
  'ssh-key': {
    label: 'SSH key', group: 'Access',
    check: {
      darwin: sh('for f in id_ed25519 id_ecdsa id_rsa; do [ -f "$HOME/.ssh/$f.pub" ] && { echo "$f"; exit 0; }; done; echo "No key in ~/.ssh"; exit 1'),
      win32: ps("$f = 'id_ed25519','id_ecdsa','id_rsa' | Where-Object { Test-Path (Join-Path $HOME \".ssh\\$_.pub\") } | Select-Object -First 1; if ($f) { $f } else { 'No key in ~\\.ssh'; exit 1 }"),
    },
    fix: { darwin: 'ssh-keygen -t ed25519', win32: 'ssh-keygen -t ed25519' },
  },
  'github-ssh': {
    label: 'GitHub over SSH', group: 'Access', timeout: 20_000,
    // Known hosts go to /dev/null so a check never writes to ~/.ssh.
    check: {
      darwin: sh('o=$(ssh -T -o BatchMode=yes -o ConnectTimeout=8 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR git@github.com 2>&1); case "$o" in *"successfully authenticated"*) echo "$o" | sed -n "s/^Hi \\([^!]*\\)!.*/Signed in as \\1/p"; exit 0;; *"Permission denied"*) echo "GitHub refused the key"; exit 1;; esac; echo "Couldn\'t reach GitHub"; exit 1'),
      win32: ps("$o = ssh -T -o BatchMode=yes -o ConnectTimeout=8 -o StrictHostKeyChecking=no -o UserKnownHostsFile=NUL -o LogLevel=ERROR git@github.com 2>&1 | Out-String; if ($o -match 'Hi ([^!]+)!') { \"Signed in as $($Matches[1])\" } elseif ($o -match 'Permission denied') { 'GitHub refused the key'; exit 1 } else { \"Couldn't reach GitHub\"; exit 1 }"),
    },
    fix: { darwin: 'gh ssh-key add ~/.ssh/id_ed25519.pub', win32: 'gh ssh-key add $HOME\\.ssh\\id_ed25519.pub' },
  },
  'node-version': {
    label: 'Node.js 22+', group: 'Toolchain',
    check: {
      darwin: sh('command -v node >/dev/null || { echo "Not installed"; exit 1; }; v=$(node -p process.versions.node); echo "v$v"; [ "${v%%.*}" -ge 22 ]'),
      win32: ps("if (-not (Get-Command node -ErrorAction SilentlyContinue)) { 'Not installed'; exit 1 }; $v = node -p process.versions.node; \"v$v\"; if ([int]($v.Split('.')[0]) -lt 22) { exit 1 }"),
    },
    fix: { darwin: 'brew upgrade node', win32: 'winget upgrade OpenJS.NodeJS.LTS' },
  },
  'rust-version': {
    label: 'Rust', group: 'Toolchain',
    check: {
      darwin: sh('command -v cargo >/dev/null || { echo "Not installed"; exit 3; }; cargo --version'),
      win32: ps("if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) { 'Not installed'; exit 3 }; cargo --version"),
    },
    fix: { darwin: 'rustup update', win32: 'rustup update' },
  },
  java: {
    label: 'Java', group: 'Toolchain',
    check: {
      darwin: sh('/usr/libexec/java_home >/dev/null 2>&1 || { echo "Not installed"; exit 3; }; java -version 2>&1 | head -1'),
      win32: ps("if (-not (Get-Command java -ErrorAction SilentlyContinue)) { 'Not installed'; exit 3 }; (java -version 2>&1 | Select-Object -First 1).ToString()"),
    },
    fix: { darwin: 'brew install --cask temurin', win32: 'winget install EclipseAdoptium.Temurin.21.JDK' },
  },
  'android-sdk': {
    label: 'Android SDK', group: 'Toolchain',
    check: {
      darwin: sh('d=${ANDROID_HOME:-$HOME/Library/Android/sdk}; [ -d "$d/platform-tools" ] || { echo "Not installed"; exit 3; }; echo "$d"'),
      win32: ps("$d = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\\Sdk' }; if (-not (Test-Path (Join-Path $d 'platform-tools'))) { 'Not installed'; exit 3 }; $d"),
    },
    fix: { darwin: 'Install Android Studio', win32: 'Install Android Studio' },
  },
  docker: {
    label: 'Docker', group: 'Toolchain',
    check: {
      darwin: sh('command -v docker >/dev/null || { echo "Not installed"; exit 3; }; docker info >/dev/null 2>&1 && echo "Running" || { echo "Installed, not running"; exit 1; }'),
      win32: ps("if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { 'Not installed'; exit 3 }; docker info *> $null; if ($LASTEXITCODE -eq 0) { 'Running' } else { 'Installed, not running'; exit 1 }"),
    },
    fix: { darwin: 'Open Docker Desktop', win32: 'Open Docker Desktop' },
  },
  tailscale: {
    label: 'Tailscale', group: 'System',
    check: {
      darwin: sh('t=$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale); [ -x "$t" ] || { echo "Not installed"; exit 1; }; "$t" status >/dev/null 2>&1 && echo "Connected" || { echo "Not connected"; exit 1; }'),
      win32: ps("if (-not (Get-Command tailscale -ErrorAction SilentlyContinue)) { 'Not installed'; exit 1 }; tailscale status *> $null; if ($LASTEXITCODE -eq 0) { 'Connected' } else { 'Not connected'; exit 1 }"),
    },
    fix: { darwin: 'Open Tailscale and sign in', win32: 'Open Tailscale and sign in' },
  },
  disk: {
    label: 'Disk space', group: 'System',
    check: {
      darwin: sh('a=$(df -Pk / | awk \'NR==2{print $4}\'); g=$((a/1048576)); echo "$g GB free"; [ "$g" -ge 20 ]'),
      win32: ps("$g = [math]::Floor((Get-PSDrive C).Free / 1GB); \"$g GB free\"; if ($g -lt 20) { exit 1 }"),
    },
    fix: { darwin: 'Free up at least 20 GB', win32: 'Free up at least 20 GB on C:' },
  },
  filevault: {
    label: 'FileVault', group: 'System',
    check: { darwin: sh('fdesetup status 2>/dev/null | grep -q "is On" && echo "On" || { echo "Off"; exit 1; }') },
    fix: { darwin: 'System Settings → Privacy & Security → FileVault' },
  },
  'no-sleep': {
    label: 'Never sleeps', group: 'System',
    // A laptop is meant to sleep; only a desktop that serves (the minis) should stay awake.
    check: { darwin: sh('pmset -g batt 2>/dev/null | grep -q InternalBattery && { echo "Laptop"; exit 0; }; s=$(pmset -g | awk \'$1=="sleep"{print $2}\'); [ "$s" = 0 ] && echo "Never sleeps" || { echo "Sleeps after ${s:-?} min"; exit 1; }') },
    fix: { darwin: 'sudo pmset -a sleep 0' },
  },
};

/** The ids `health` runs on each OS, in the order they're shown. Other OSes get none. */
export const HEALTH_CHECKS = {
  darwin: ['os-updates', 'brew-outdated', 'swift', 'xcode', 'xcode-select', 'xcode-license', 'ssh-key', 'github-ssh', 'node-version', 'rust-version', 'java', 'android-sdk', 'docker', 'tailscale', 'disk', 'filevault', 'no-sleep'],
  win32: ['os-updates', 'winget-outdated', 'ssh-key', 'github-ssh', 'node-version', 'rust-version', 'java', 'android-sdk', 'docker', 'tailscale', 'disk'],
};

/** Groups for checks that live in TOOLS (the command-line tools and the Xcode app). */
const GROUP = { swift: 'Xcode', xcode: 'Xcode' };

/**
 * Runs one check in its own process group and resolves with its exit status and stdout. On timeout the whole group
 * is killed, so a grandchild holding the pipe (brew, winget, docker) can't keep it waiting.
 */
export function capture(cmd, args, { timeout, env }) {
  return new Promise((resolve) => {
    const win = process.platform === 'win32';
    const child = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'ignore'], detached: !win, windowsHide: true });
    let stdout = '';
    let timedOut = false;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => { if (stdout.length < 64_000) stdout += d; });
    const timer = setTimeout(() => {
      timedOut = true;
      if (win) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']);
      else process.kill(-child.pid, 'SIGKILL');
    }, timeout);
    const done = (status) => { clearTimeout(timer); resolve({ status, stdout, timedOut }); };
    child.on('error', (e) => { stdout += `${e.message}\n`; done(1); });
    child.on('close', (code) => done(code ?? 1));
  });
}

const lastLine = (out) => String(out ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop()?.slice(0, 120) ?? null;

/**
 * Runs every check for `platform` at once with `run(cmd, args, {timeout})` (resolves {status, stdout, timedOut}, like
 * capture). One entry per check, in HEALTH_CHECKS order: state ok | attention | absent.
 */
export function checkHealth({ platform, tools, run }) {
  return Promise.all((HEALTH_CHECKS[platform] ?? []).map(async (id) => {
    const tool = tools[id];
    if (!tool?.check?.[platform]) throw new Error(`health: ${id} has no check for ${platform}`);
    const [cmd, args] = tool.check[platform];
    const base = { id, label: tool.label, group: tool.group ?? GROUP[id] ?? 'System', fix: tool.fix?.[platform] ?? null, autofix: !!tool.autofix?.[platform] };
    const r = await run(cmd, args, { timeout: tool.timeout ?? 15_000 });
    if (r.timedOut) return { ...base, state: 'attention', detail: 'Check timed out' };
    const state = r.status === 0 ? 'ok' : r.status === ABSENT ? 'absent' : 'attention';
    return { ...base, state, detail: lastLine(r.stdout) ?? (state === 'attention' ? 'Missing' : null) };
  }));
}
