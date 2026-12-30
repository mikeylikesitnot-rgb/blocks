// Whether these tests are running inside a macOS sandbox (Project Hub's test-run, Claude Code's own). Some things
// can't work there: Chrome can't start, and pgrep is refused. ci on the test Mac runs everything outside one before
// every ship, so a test that can't run in a sandbox skips there, with the reason in its name (PH-596).
import { spawnSync } from 'node:child_process';

/** A profile that denies something. A trivial "(allow default)" alone would be accepted inside a sandbox too. */
export const PROBE_PROFILE = '(version 1)(allow default)(deny file-link)';

/** On macOS, when the tests are not already in a sandbox (sandbox-exec cannot nest, so the probe fails inside one). */
const probe = process.platform === 'darwin' ? spawnSync('/usr/bin/sandbox-exec', ['-p', PROBE_PROFILE, '/usr/bin/true']) : null;
export const canSandbox = probe?.status === 0;

/** On macOS and already inside a sandbox. */
export const insideSandbox = probe !== null && !canSandbox && probe.error?.code !== 'ENOENT'; // a Mac without sandbox-exec is not in one

/** Added to the name of a test that is skipped only inside a sandbox, so the skip shows why. */
export const sandboxNote = (what) => (insideSandbox ? ` [skipped inside a sandbox: ${what}]` : '');
