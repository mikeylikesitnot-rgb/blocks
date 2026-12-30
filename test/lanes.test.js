import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { insideSandbox, sandboxNote } from './sandboxed.js';

// ops/lanes.sh in small scripts, with macOS's own bash 3.2 where there is one.
const BASH = existsSync('/bin/bash') ? '/bin/bash' : 'bash';
const script = (body, opts = 'set -euo pipefail') => ['-c', `${opts}\n. "${resolve('ops/lanes.sh')}"\nlanes_start\n${body}`];
const run = (body, opts) => spawnSync(BASH, script(body, opts), { encoding: 'utf8' });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe('ops/lanes.sh', () => {
  it('runs the checks at the same time and shows each output whole', () => {
    // Each waits for the other's file, so one after the other would never end.
    const r = run(`
meet() { echo "$1 one"; touch "$LANES_DIR/$1.here"; for i in $(seq 100); do [ -e "$LANES_DIR/$2.here" ] && break; sleep 0.1; done; [ -e "$LANES_DIR/$2.here" ]; echo "$1 two"; }
lane a meet a b
lane b meet b a
lanes_wait
echo after
lanes_finish`);
    expect(r.status, r.stderr).toBe(0);
    for (const n of ['a', 'b']) expect(r.stdout).toMatch(new RegExp(`==> ${n}\\n${n} one\\n${n} two\\n==> step ${n}: passed in \\d+s`));
    expect(r.stdout).toMatch(/after\n$/);
  });

  it('fails when a check does, after the others have finished', () => {
    const r = run('lane bad sh -c "echo why; exit 3"\nlane slow sh -c "sleep 0.6; echo fine"\nlanes_wait || { echo "failed=$LANES_FAILED"; exit 1; }');
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/why\n==> step bad: failed in \d+s/);
    expect(r.stdout).toMatch(/fine\n==> step slow: passed/);
    expect(r.stdout).toContain('failed=bad\n');
    expect(r.stderr).toContain('ABORT: failed: bad');
  });

  it('counts a check that dies without a result as failed instead of waiting for ever', () => {
    const r = run('lane gone sleep 30\nkill -9 "$(cat "$LANES_DIR/gone.pid")"\nlanes_wait || exit 1');
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('==> step gone: failed in 0s');
  }, 10_000);

  it('removes its folder, and runs the script\'s own clean-up first', () => {
    const r = run('lanes_cleanup() { [ -d "$LANES_DIR" ] && echo cleaned; }\necho "dir=$LANES_DIR"\nlane a true\nlanes_wait > /dev/null\nlanes_finish');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('cleaned');
    expect(existsSync(/dir=(.*)/.exec(r.stdout)[1])).toBe(false);
  });

  // ops/lanes.sh finds a lane's children with pgrep -P, which a macOS sandbox refuses ("Cannot get process list").
  it.skipIf(insideSandbox)(`takes its checks with it when it is stopped${sandboxNote('pgrep is refused')}`, async () => {
    const pidFile = join(mkdtempSync(join(tmpdir(), 'blocks-lanes-')), 'pid');
    const child = spawn(BASH, script(`lane long sh -c 'sleep 60 & echo $! > "${pidFile}"; wait'\nlanes_wait`), { stdio: 'ignore' });
    const ended = new Promise((r) => child.on('exit', r));
    await vi.waitFor(() => expect(readFileSync(pidFile, 'utf8')).toMatch(/^\d+\n/), 8000);
    const pid = Number(readFileSync(pidFile, 'utf8'));
    child.kill('SIGTERM');
    expect(await ended).toBe(130);
    await vi.waitFor(() => expect(alive(pid)).toBe(false), 5000);
  }, 20_000);

  it('never passes a script that stops early, waits for nothing or skips a check', () => {
    const cases = {
      'an unset variable before the checks': 'echo "$nope"\nlane a true\nlanes_wait\nlanes_finish',
      'an unset variable after them': 'lane a true\nlanes_wait\necho "$nope"\nlanes_finish',
      'no lanes_wait': 'lane a false',
      'lanes_finish without lanes_wait': 'lane a true\nlanes_finish',
      'no checks': 'lanes_wait\nlanes_finish',
      'a check started in a pipe': 'lane a true\nlane b false | cat\nlanes_wait\nlanes_finish',
      'an unset variable inside a check': 'f() { echo "$nope"; }\nlane a f\nlane b true\nlanes_wait\nlanes_finish',
      'an unreadable result after a pass': 'lane a true\nlane b false\nwhile [ ! -f "$LANES_DIR/b.done" ]; do sleep 0.1; done\nchmod 000 "$LANES_DIR/b.done"\nlanes_wait || exit 1\nlanes_finish',
      'names that differ only in capitals': 'lane Test false\nsleep 0.5\nlane test true\nsleep 0.5\nlanes_wait\nlanes_finish',
      'clean-up that exits 0': 'lanes_cleanup() { exit 0; }\nlane a false\nlanes_wait || exit 1\nlanes_finish',
    };
    for (const [name, body] of Object.entries(cases)) expect(run(body).status, name).not.toBe(0);
    // The same without set -e, where a refused check is only a message.
    for (const bad of ["lane 'a b' true", 'lane ok true', 'lane only-a-name', 'LANES_DIR= lane x true', 'lane "x y" false | cat']) {
      expect(run(`lane ok true\n${bad}\nlanes_wait || exit 1\nlanes_finish`, ':').status, bad).toBe(1);
    }
  }, 30_000);

  it('passes with a strict IFS and a relative TMPDIR', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'blocks-lanes-'));
    const go = (body, env = {}) => spawnSync(BASH, script(body), { encoding: 'utf8', cwd, env: { ...process.env, ...env } });
    expect(go("IFS=$'\\n\\t'\nlane a true\nlane b true\nlanes_wait\nlanes_finish").status).toBe(0);
    expect(go('f() { cd /; }\nlane a f\nlanes_wait\nlanes_finish', { TMPDIR: '.' }).status).toBe(0);
  });

  it('works in a temp folder with a space, keeps the step line on its own, and passes when the folder can\'t go', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'blocks lanes '));
    const r = spawnSync(BASH, script('lane a printf "no line break"\nlanes_wait\nmkdir "$LANES_DIR/stuck"; touch "$LANES_DIR/stuck/f"; chmod 500 "$LANES_DIR/stuck"\necho "dir=$LANES_DIR"\nlanes_finish'), { encoding: 'utf8', env: { ...process.env, TMPDIR: tmp } });
    const dir = /dir=(.*)/.exec(r.stdout)[1];
    if (existsSync(join(dir, 'stuck'))) chmodSync(join(dir, 'stuck'), 0o700);
    expect(r.status, r.stderr).toBe(0);
    expect(dir.startsWith(tmp)).toBe(true);
    expect(r.stdout).toContain('no line break\n==> step a: passed');
  });

  it('refuses two checks with one name, an odd name, and a lane before lanes_start', () => {
    expect(run('lane a true\nlane a true').stderr).toContain('two called a');
    expect(run('lane a/b true').stderr).toContain('a name is');
    expect(spawnSync(BASH, ['-c', `. "${resolve('ops/lanes.sh')}"; lane a true`], { encoding: 'utf8' })).toMatchObject({ status: 2 });
  });
});
