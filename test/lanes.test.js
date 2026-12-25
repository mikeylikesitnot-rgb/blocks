import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// ops/lanes.sh in small scripts, with macOS's own bash 3.2 where there is one.
const BASH = existsSync('/bin/bash') ? '/bin/bash' : 'bash';
const script = (body) => ['-c', `set -euo pipefail\n. "${resolve('ops/lanes.sh')}"\nlanes_start\n${body}`];
const run = (body) => spawnSync(BASH, script(body), { encoding: 'utf8' });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe('ops/lanes.sh', () => {
  it('runs the checks at the same time and shows each output whole', () => {
    // Each waits for the other's file, so one after the other would never end.
    const r = run(`
meet() { echo "$1 one"; touch "$LANES_DIR/$1.here"; for i in $(seq 100); do [ -e "$LANES_DIR/$2.here" ] && break; sleep 0.1; done; [ -e "$LANES_DIR/$2.here" ]; echo "$1 two"; }
lane a meet a b
lane b meet b a
lanes_wait
echo after`);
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
    const r = run('lanes_cleanup() { [ -d "$LANES_DIR" ] && echo cleaned; }\necho "dir=$LANES_DIR"\nlane a true\nlanes_wait > /dev/null');
    expect(r.stdout).toContain('cleaned');
    expect(existsSync(/dir=(.*)/.exec(r.stdout)[1])).toBe(false);
  });

  it('takes its checks with it when it is stopped', async () => {
    const pidFile = join(mkdtempSync(join(tmpdir(), 'blocks-lanes-')), 'pid');
    const child = spawn(BASH, script(`lane long sh -c 'sleep 60 & echo $! > "${pidFile}"; wait'\nlanes_wait`), { stdio: 'ignore' });
    const ended = new Promise((r) => child.on('exit', r));
    await vi.waitFor(() => expect(readFileSync(pidFile, 'utf8')).toMatch(/^\d+\n/), 8000);
    const pid = Number(readFileSync(pidFile, 'utf8'));
    child.kill('SIGTERM');
    expect(await ended).toBe(130);
    await vi.waitFor(() => expect(alive(pid)).toBe(false), 5000);
  }, 20_000);

  it('refuses two checks with one name, an odd name, and a lane before lanes_start', () => {
    expect(run('lane a true\nlane a true').stderr).toContain('two called a');
    expect(run('lane a/b true').stderr).toContain('a name is');
    expect(spawnSync(BASH, ['-c', `. "${resolve('ops/lanes.sh')}"; lane a true`], { encoding: 'utf8' })).toMatchObject({ status: 2 });
  });
});
