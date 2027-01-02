import { describe, expect, it } from 'vitest';
import { createApps, TOOLS } from '../ops/apps.mjs';
import { ABSENT, capture, checkHealth, HEALTH_CHECKS, HEALTH_TOOLS } from '../ops/health.mjs';

const result = (status, stdout = '', timedOut = false) => ({ status, stdout, timedOut });
/** A run that answers per check id (by its script), 0 with no output otherwise. */
const runFor = (answers, platform = 'darwin') => async (cmd, args) => {
  const id = Object.keys(answers).find((k) => TOOLS[k].check[platform][1] === args);
  return id ? answers[id] : result(0);
};
const byId = (checks) => Object.fromEntries(checks.map((c) => [c.id, c]));

describe('computer health (PH-755)', () => {
  it('every check listed for an OS exists in TOOLS with a check for that OS', () => {
    for (const [platform, ids] of Object.entries(HEALTH_CHECKS)) {
      for (const id of ids) expect(TOOLS[id]?.check?.[platform], `${id} on ${platform}`).toBeTruthy();
    }
  });

  it('exit 0 is ok, 3 is not installed, anything else needs attention, each with the last line printed', async () => {
    const run = runFor({ 'os-updates': result(0, 'checking\nUp to date\n'), 'brew-outdated': result(1, '18 outdated\n'), java: result(ABSENT, 'Not installed') });
    const c = byId(await checkHealth({ platform: 'darwin', tools: TOOLS, run }));
    expect(c['os-updates']).toMatchObject({ state: 'ok', detail: 'Up to date', group: 'Updates' });
    expect(c['brew-outdated']).toMatchObject({ state: 'attention', detail: '18 outdated', autofix: true });
    expect(c.java).toMatchObject({ state: 'absent', detail: 'Not installed', autofix: false });
    expect(c.swift).toMatchObject({ state: 'ok', detail: null, group: 'Xcode' });
  });

  it('a silent failure says Missing; a timeout says so even after printing', async () => {
    const run = runFor({ xcode: result(1), docker: result(null, 'Running', true) });
    const c = byId(await checkHealth({ platform: 'darwin', tools: TOOLS, run }));
    expect(c.xcode).toMatchObject({ state: 'attention', detail: 'Missing' });
    expect(c.docker).toMatchObject({ state: 'attention', detail: 'Check timed out' });
  });

  it('an OS with no checks reports none; a listed check missing for the OS throws', async () => {
    expect(await checkHealth({ platform: 'linux', tools: TOOLS, run: async () => result(0) })).toEqual([]);
    await expect(checkHealth({ platform: 'darwin', tools: { ...TOOLS, filevault: { label: 'FileVault', check: {} } }, run: async () => result(0) })).rejects.toThrow(/filevault has no check for darwin/);
  });

  it('createApps().health() runs every check at once, with the tool PATH and each check\'s timeout', async () => {
    const calls = [];
    let running = 0, most = 0;
    const check = async (cmd, args, opts) => {
      calls.push({ cmd, opts }); running++; most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5)); running--;
      return result(0, 'fine');
    };
    const checks = await createApps({ platform: 'win32', check }).health();
    expect(checks.map((c) => c.id)).toEqual(HEALTH_CHECKS.win32);
    expect(calls.every((c) => c.cmd === 'powershell' && typeof c.opts.env.PATH === 'string')).toBe(true);
    expect(calls[0].opts.timeout).toBe(180_000);
    expect(most).toBe(HEALTH_CHECKS.win32.length);
  });

  it('capture kills a check that runs past its timeout, children included', async () => {
    const started = Date.now();
    const r = await capture('sh', ['-c', 'echo begun; sleep 30 & wait'], { timeout: 300, env: process.env });
    expect(r).toMatchObject({ timedOut: true, stdout: 'begun\n' });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await capture('sh', ['-c', 'echo x; exit 3'], { timeout: 5_000, env: process.env })).toEqual({ status: 3, stdout: 'x\n', timedOut: false });
  });

  it('Homebrew Fix upgrades formulae except node and tailscale, then checks again', async () => {
    let upgraded = false;
    const sh = (cmd, args) => {
      if (args === TOOLS['brew-outdated'].check.darwin[1] && !upgraded) throw Object.assign(new Error('Command failed'), { status: 1, stdout: '3 outdated' });
      return '';
    };
    const ran = [];
    const run = async (cmd, args) => { ran.push(cmd); upgraded = true; return { code: 0, lines: [] }; };
    const apps = createApps({ platform: 'darwin', sh, run, log: () => {} });
    expect(await apps.fix('brew-outdated')).toMatchObject({ ok: true, action: 'fixed' });
    expect(ran).toEqual(['sh']);
    const script = HEALTH_TOOLS['brew-outdated'].autofix.darwin[0][1][1];
    expect(script).toMatch(/brew update; .*grep -vxE "node\(@\[0-9\]\+\)\?\|tailscale".*brew upgrade --formula \$o/);
    expect(HEALTH_TOOLS['brew-outdated'].check.darwin[1][1]).toContain('grep -vxE "node(@[0-9]+)?|tailscale"');
  });

  it('a Fix that leaves the check failing says it still needs attention', async () => {
    const sh = (cmd, args) => { if (args === TOOLS['brew-outdated'].check.darwin[1]) throw Object.assign(new Error('x'), { status: 1 }); return ''; };
    const apps = createApps({ platform: 'darwin', sh, run: async () => ({ code: 0, lines: [] }), log: () => {} });
    expect(await apps.fix('brew-outdated')).toMatchObject({ ok: false, note: expect.stringMatching(/still needs attention after the fix/) });
  });

  it('winget has no Fix (it would upgrade Node and Tailscale under the agent)', () => {
    expect(HEALTH_TOOLS['winget-outdated'].autofix).toBeUndefined();
  });
});
