import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// ops/vps-ssh.sh against a scratch ssh dir (VPS_SSH_DIR) and stubs on PATH: ssh-keyscan, and
// ssh, which passes `ssh -G` (reads the config) to the real one and never connects anywhere.
const SCRIPT = resolve('ops/vps-ssh.sh');
const REAL_SSH = spawnSync('sh', ['-c', 'command -v ssh'], { encoding: 'utf8' }).stdout.trim();
// A made-up server: the real one is in no public file (BLK-144).
const IP = '203.0.113.10';
const READY = 'Host debian-208\n    HostName 203.0.113.10\n    User debian\n    IdentityFile ~/.ssh/deploy_key\n';
const DENIED = 'debian@203.0.113.10: Permission denied (publickey).';
const REAL = otherKey();
const FINGERPRINT = spawnSync('ssh-keygen', ['-lf', '-'], { input: REAL + '\n', encoding: 'utf8' }).stdout.split(' ')[1];
const LINE = `# servers\ndebian-208|${IP}|debian|id_ed25519|${FINGERPRINT}\n`;

function setup({ key = true, config = 'Host *\n    IdentityFile ~/.ssh/id_ed25519\n', scan = REAL, login = '', hosts = LINE } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'blocks-vps-'));
  const dir = join(root, 'ssh');
  const bin = join(root, 'bin');
  mkdirSync(dir); mkdirSync(bin);
  if (key) writeFileSync(join(dir, 'id_ed25519'), 'k');
  if (config != null) writeFileSync(join(dir, 'config'), config);
  writeFileSync(join(root, 'scan'), scan + '\n');
  writeFileSync(join(bin, 'ssh-keyscan'), '#!/bin/sh\ncat "' + join(root, 'scan') + '"\n');
  chmodSync(join(bin, 'ssh-keyscan'), 0o755);
  // The server's line, given with VPS_HOSTS_FILE; null = none anywhere.
  if (hosts != null) writeFileSync(join(root, 'vps-hosts'), hosts);
  // `login`: '' signs in, anything else is ssh's error message.
  writeFileSync(join(root, 'login'), login);
  writeFileSync(join(bin, 'ssh'), `#!/bin/sh
for a in "$@"; do [ "$a" = -G ] && exec "${REAL_SSH}" "$@"; done
echo "$@" >> "${root}/logins"
[ -s "${root}/login" ] || exit 0
cat "${root}/login" >&2; exit 255
`);
  chmodSync(join(bin, 'ssh'), 0o755);
  const logins = () => (existsSync(join(root, 'logins')) ? readFileSync(join(root, 'logins'), 'utf8').split('\n').filter(Boolean) : []);
  const env = { ...process.env, VPS_SSH_DIR: dir, XDG_CONFIG_HOME: join(root, 'config'), PATH: bin + ':' + process.env.PATH };
  delete env.VPS_HOSTS_FILE;
  if (hosts != null) env.VPS_HOSTS_FILE = join(root, 'vps-hosts');
  const runAt = (script, extra, ...args) => spawnSync('bash', [script, ...args], { encoding: 'utf8', env: { ...env, ...extra } });
  const run = (...args) => runAt(SCRIPT, {}, ...args);
  return { root, dir, run, runAt, logins };
}

function otherKey() {
  const root = mkdtempSync(join(tmpdir(), 'blocks-vps-key-'));
  spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(root, 'k')]);
  const pub = readFileSync(join(root, 'k.pub'), 'utf8').trim().split(' ');
  return '203.0.113.10 ' + pub[0] + ' ' + pub[1];
}

describe('vps-ssh.sh', () => {
  it('check names the one thing to do', () => {
    expect(setup({ key: false }).run('setup').stderr).toMatch(/no private key .*id_ed25519/);
    const { run } = setup();
    const r = run('check');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/no 'debian-208' entry .* run: bash node_modules\/@mn\/blocks\/ops\/vps-ssh.sh setup/);
  });
  it('setup adds the block above Host *, keeps a backup, saves the pinned key, then check passes', () => {
    const { dir, run } = setup();
    const r = run('setup');
    expect(r.status).toBe(0);
    const cfg = readFileSync(join(dir, 'config'), 'utf8');
    expect(cfg.indexOf('Host debian-208')).toBeGreaterThanOrEqual(0);
    expect(cfg.indexOf('Host debian-208')).toBeLessThan(cfg.indexOf('Host *'));
    expect(cfg).toMatch(/HostName 203\.0\.113\.10\n    User debian\n    IdentityFile ~\/\.ssh\/id_ed25519/);
    expect(readFileSync(join(dir, 'known_hosts'), 'utf8')).toContain(REAL);
    expect(run('check').stdout).toMatch(/debian-208 ready/);
    // Running setup again changes nothing.
    expect(run('setup').status).toBe(0);
    expect(readFileSync(join(dir, 'config'), 'utf8')).toBe(cfg);
    expect(readFileSync(join(dir, 'known_hosts'), 'utf8').split('\n').filter(Boolean)).toHaveLength(1);
  });
  it('setup refuses a server key that does not match the pinned fingerprint', () => {
    const { dir, run } = setup({ scan: otherKey() });
    const r = run('setup');
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/STOP.*Nothing saved/);
    expect(() => readFileSync(join(dir, 'known_hosts'), 'utf8')).toThrow();
  });
  it('check stops hard when known_hosts holds a different key', () => {
    const { dir, run } = setup({ config: null });
    expect(run('setup').status).toBe(0);
    writeFileSync(join(dir, 'known_hosts'), otherKey() + '\n');
    const r = run('check');
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/STOP/);
  });
  it('names the fix when the alias still points at an older server, and adds no second block', () => {
    const old = 'Host debian-208\n    HostName 192.0.2.1\n';
    const { dir, run } = setup({ config: old });
    for (const cmd of ['check', 'setup']) {
      const r = run(cmd);
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/points to 192\.0\.2\.1.*change HostName to 203\.0\.113\.10/);
    }
    expect(readFileSync(join(dir, 'config'), 'utf8')).toBe(old);
  });
  // An alias with its own key file, and the server's key already saved.
  function ready(opts, passphrase = '') {
    const s = setup({ config: READY, ...opts });
    writeFileSync(join(s.dir, 'known_hosts'), REAL + '\n');
    if (passphrase !== null) spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', passphrase, '-f', join(s.dir, 'deploy_key')]);
    return s;
  }
  it('check signs in once with the key the alias names, and leaves no connection behind', () => {
    const s = ready({ key: false });
    const r = s.run('check');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(s.logins()).toHaveLength(1);
    expect(s.logins()[0]).toMatch(/BatchMode=yes.*ControlMaster=no.*debian-208 true$/);
  });
  it('check is not ready when the server refuses the key, and names that key', () => {
    const r = ready({ login: DENIED }).run('check');
    expect(r.status).toBe(1);
    expect(r.stdout).not.toMatch(/ready/);
    expect(r.stderr).toMatch(/refused the login with .*deploy_key; add its public key/);
  });
  it('check says so when the refused key has a passphrase', () => {
    const r = ready({ login: DENIED }, 'made-up phrase').run('check');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/deploy_key has a passphrase.*ssh-add/);
  });
  it('check does not blame the key when the server cannot be reached', () => {
    const r = ready({ login: 'ssh: connect to host 203.0.113.10 port 22: Connection refused' }).run('check');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/could not sign in.*firewall.*Connection refused/);
    expect(r.stderr).not.toMatch(/authorized_keys/);
  });
  it('check names a missing key file without trying to sign in', () => {
    const s = ready({}, null);
    expect(s.run('check').stderr).toMatch(/no private key .*deploy_key/);
    expect(s.logins()).toHaveLength(0);
  });
  it('rejects an unknown alias', () => {
    expect(setup().run('check', 'nope').stderr).toMatch(/unknown host alias 'nope'/);
  });

  // ---- where the server's details come from (BLK-144) ----
  it('nothing in the package names the real server', () => {
    const src = readFileSync(SCRIPT, 'utf8');
    expect(src).not.toMatch(/\b\d{1,3}(\.\d{1,3}){3}\b/);
    expect(src).not.toMatch(/SHA256:[A-Za-z0-9+/]{20}/);
  });
  it('without details, check uses the entry already in ssh config and signs in', () => {
    const s = ready({ hosts: null });
    const r = s.run('check');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(s.logins()[0]).toMatch(/StrictHostKeyChecking=yes/);
  });
  it('without details, setup and a computer with no entry say what to write and where', () => {
    for (const [s, cmd] of [[ready({ hosts: null }), 'setup'], [setup({ hosts: null }), 'check']]) {
      const r = s.run(cmd);
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/config\/blocks\/vps-hosts .*debian-208\|<host>\|<user>\|id_ed25519\|SHA256:/);
      expect(s.logins()).toHaveLength(0);
    }
  });
  it('without details, an unsaved server key is never trusted', () => {
    const s = ready({ hosts: null });
    writeFileSync(join(s.dir, 'known_hosts'), '');
    const r = s.run('check');
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/not saved yet/);
    expect(s.logins()).toHaveLength(0);
  });
  it("reads ops/vps-hosts of the app it is installed in, then this computer's own file", () => {
    const s = setup({ hosts: null });
    const app = join(s.root, 'app');
    mkdirSync(join(app, 'node_modules/@mn/blocks/ops'), { recursive: true });
    mkdirSync(join(app, 'ops'));
    const script = join(app, 'node_modules/@mn/blocks/ops/vps-ssh.sh');
    writeFileSync(script, readFileSync(SCRIPT));
    writeFileSync(join(app, 'ops/vps-hosts'), LINE.trimEnd()); // no newline at the end
    expect(s.runAt(script, {}, 'setup').status).toBe(0);
    expect(readFileSync(join(s.dir, 'config'), 'utf8')).toContain(`HostName ${IP}`);

    const mine = setup({ hosts: null });
    mkdirSync(join(mine.root, 'config/blocks'), { recursive: true });
    writeFileSync(join(mine.root, 'config/blocks/vps-hosts'), LINE);
    expect(mine.run('setup').status).toBe(0);
  });
  it('refuses a line with no fingerprint, and a named file that is missing', () => {
    expect(setup({ hosts: `debian-208|${IP}|debian|id_ed25519|\n` }).run('setup').stderr).toMatch(/must be alias\|host/);
    const s = setup();
    expect(s.runAt(SCRIPT, { VPS_HOSTS_FILE: '/nope/hosts' }, 'check').stderr).toMatch(/does not exist/);
  });
});
