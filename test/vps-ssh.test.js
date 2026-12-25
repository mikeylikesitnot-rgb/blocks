import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// ops/vps-ssh.sh against a scratch ssh dir (VPS_SSH_DIR) and stubs on PATH: ssh-keyscan, and
// ssh, which passes `ssh -G` (reads the config) to the real one and never connects anywhere.
const SCRIPT = resolve('ops/vps-ssh.sh');
const REAL_SSH = spawnSync('sh', ['-c', 'command -v ssh'], { encoding: 'utf8' }).stdout.trim();
const READY = 'Host debian-208\n    HostName 208.113.218.106\n    User debian\n    IdentityFile ~/.ssh/deploy_key\n';
const DENIED = 'debian@208.113.218.106: Permission denied (publickey).';
const REAL = '208.113.218.106 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBnPLHF8WaaMs2LuDxHkhpyssDqMX972HF238k3L6X9q';

function setup({ key = true, config = 'Host *\n    IdentityFile ~/.ssh/id_ed25519\n', scan = REAL, login = '' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'blocks-vps-'));
  const dir = join(root, 'ssh');
  const bin = join(root, 'bin');
  mkdirSync(dir); mkdirSync(bin);
  if (key) writeFileSync(join(dir, 'id_ed25519'), 'k');
  if (config != null) writeFileSync(join(dir, 'config'), config);
  writeFileSync(join(root, 'scan'), scan + '\n');
  writeFileSync(join(bin, 'ssh-keyscan'), '#!/bin/sh\ncat "' + join(root, 'scan') + '"\n');
  chmodSync(join(bin, 'ssh-keyscan'), 0o755);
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
  const run = (...args) => spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, VPS_SSH_DIR: dir, PATH: bin + ':' + process.env.PATH } });
  return { dir, run, logins };
}

function otherKey() {
  const root = mkdtempSync(join(tmpdir(), 'blocks-vps-key-'));
  spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(root, 'k')]);
  const pub = readFileSync(join(root, 'k.pub'), 'utf8').trim().split(' ');
  return '208.113.218.106 ' + pub[0] + ' ' + pub[1];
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
    expect(cfg).toMatch(/HostName 208\.113\.218\.106\n    User debian\n    IdentityFile ~\/\.ssh\/id_ed25519/);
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
      expect(r.stderr).toMatch(/points to 192\.0\.2\.1.*change HostName to 208\.113\.218\.106/);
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
    const r = ready({ login: 'ssh: connect to host 208.113.218.106 port 22: Connection refused' }).run('check');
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
});
