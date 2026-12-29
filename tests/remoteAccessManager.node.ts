import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { parseStartup, startupDefaults, startupPlan } from '../shared/startup.ts';
import { assertReleaseUrl, checksumFor, cloudflaredAsset, installOfficialCloudflared } from '../electron/cloudflaredBinary.ts';
import { enablementError, publicOrigin, remoteAccessState, type RemoteSettings } from '../electron/remoteAccessConfig.ts';
import { RemoteAccessController, buildCloudflaredArgs, buildFastApiArgs, type RemoteAccessLaunch, type SpawnedProcess } from '../electron/remoteAccessManager.ts';

const token = 'abcdefghijklmnopqrstuvwxyz012345';
const localToken = 'local-token-0123456789abcdef';
const databaseUrl = 'postgresql://schwalbe:super-secret@127.0.0.1/schwalbe_toolkit';

class FakeProcess extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  killed: NodeJS.Signals | undefined;
  command: string;
  args: string[];
  options: { cwd?: string; env: NodeJS.ProcessEnv };
  constructor(command: string, args: string[], options: { cwd?: string; env: NodeJS.ProcessEnv }) {
    super();
    this.command = command;
    this.args = args;
    this.options = options;
  }
  kill(signal?: NodeJS.Signals) {
    this.killed = signal;
    this.emit('exit', 0, null);
  }
}

function launch(): RemoteAccessLaunch {
  return {
    python: 'python',
    cwd: '/tmp/web',
    cloudflared: '/usr/local/bin/cloudflared',
    token,
    localToken,
    databaseUrl,
    teamDomain: 'schwalbe.cloudflareaccess.com',
    accessAud: 'audience-tag-1',
    employeeDomain: 'schwalbe.example',
    adminEmails: 'lead@schwalbe.example'
  };
}

function harness(health: () => Promise<boolean>) {
  const children: FakeProcess[] = [];
  const delays: number[] = [];
  const logs: string[] = [];
  const controller = new RemoteAccessController({
    spawn: (command, args, options) => {
      const child = new FakeProcess(command, args, options);
      children.push(child);
      return child as SpawnedProcess;
    },
    health,
    sleep: async milliseconds => { delays.push(milliseconds); },
    log: line => logs.push(line),
    baseEnv: { PATH: '/usr/bin', TUNNEL_TOKEN: 'should-be-replaced', DATABASE_URL: 'postgresql://prod:secret@db/prod' }
  });
  return { controller, children, delays, logs };
}

const settings: RemoteSettings = {
  publicOrigin: 'https://toolkit.schwalbe.example',
  teamDomain: 'schwalbe.cloudflareaccess.com',
  accessAud: 'audience-tag-1',
  employeeDomain: 'schwalbe.example',
  adminEmails: 'lead@schwalbe.example',
  accessTested: true,
  enabled: false,
  cloudflaredPath: '/usr/local/bin/cloudflared'
};

test('the tunnel starts only after the website server is ready', async () => {
  const ready = harness(async () => true);
  await ready.controller.start(launch());
  assert.equal(ready.children.length, 2);
  assert.deepEqual(ready.children[0].args, buildFastApiArgs());
  assert.deepEqual(buildFastApiArgs(), ['-m', 'uvicorn', 'api.main:app', '--host', '127.0.0.1', '--port', '8787']);
  assert.equal(ready.children[0].options.env.DATABASE_URL, databaseUrl);
  assert.equal(ready.children[0].options.env.TOOLKIT_LOCAL_TOKEN, localToken);
  assert.equal(ready.children[0].options.env.TUNNEL_TOKEN, undefined);
  assert.deepEqual(ready.children[1].args, buildCloudflaredArgs());
  assert.equal(ready.children[1].args.includes(token), false);
  assert.equal(JSON.stringify(ready.children[1].args).includes(token), false);
  assert.equal(ready.children[1].options.env.TUNNEL_TOKEN, token);
  assert.equal(ready.children[1].options.env.DATABASE_URL, undefined);
  assert.equal(ready.children[1].options.env.TOOLKIT_LOCAL_TOKEN, undefined);
  ready.children[1].stdout.emit('data', `Registered tunnel connection ${token} eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U`);
  assert.equal(ready.controller.phase, 'connected');
  assert.equal(ready.logs.some(line => line.includes(token) || line.includes('super-secret') || line.includes('eyJhbGci')), false);
  assert.match(ready.logs.at(-1) ?? '', /\[redacted]/);
});

test('a website server that is not ready does not start the tunnel', async () => {
  const offline = harness(async () => false);
  await offline.controller.start(launch());
  assert.equal(offline.children.length, 1);
  assert.equal(offline.children[0].command, 'python');
  assert.equal(offline.controller.phase, 'error');
  assert.match(offline.controller.error, /tunnel was not started/);
  await Promise.resolve();
  assert.equal(offline.children.length, 1);
});

test('the tunnel reconnects until remote access is turned off', async () => {
  const running = harness(async () => true);
  await running.controller.start(launch());
  running.children[1].emit('exit', 1, null);
  assert.equal(running.controller.phase, 'reconnecting');
  await Promise.resolve();
  assert.equal(running.children.length, 3);
  assert.equal(running.delays.at(-1), 2000);
  running.children[2].stdout.emit('data', 'Registered tunnel connection\n');
  assert.equal(running.controller.phase, 'connected');
  running.controller.stop();
  const count = running.children.length;
  running.children[2].emit('exit', 0, null);
  await Promise.resolve();
  assert.equal(running.children.length, count);
  assert.equal(running.controller.phase, 'off');
  assert.equal(running.children[2].killed, 'SIGTERM');
});

test('public remote access state has no credentials', () => {
  const state = remoteAccessState({
    enabled: false, status: 'off', websiteUrl: 'https://toolkit.schwalbe.example', hostname: 'toolkit.schwalbe.example',
    teamDomain: settings.teamDomain, accessAud: settings.accessAud, employeeDomain: settings.employeeDomain,
    adminEmails: settings.adminEmails, tokenConfigured: true, databaseConfigured: true, cloudflaredPath: settings.cloudflaredPath,
    cloudflaredInstalled: true, fastApiReady: false, accessTested: false, error: '', logTail: 'connected'
  });
  assert.equal('token' in state, false);
  assert.equal('databaseUrl' in state, false);
  assert.equal(JSON.stringify(state).includes(token), false);
  assert.equal(publicOrigin('https://toolkit.schwalbe.example'), 'https://toolkit.schwalbe.example');
  assert.equal(publicOrigin('http://toolkit.schwalbe.example'), null);
  assert.equal(publicOrigin('https://127.0.0.1'), null);
  assert.equal(publicOrigin('https://localhost/tools'), null);
  assert.equal(publicOrigin('https://user:pass@toolkit.schwalbe.example'), null);
  assert.match(enablementError({ ...settings, accessTested: false }, { tokenConfigured: true, cloudflaredInstalled: true }) ?? '', /employee account/);
  assert.equal(enablementError(settings, { tokenConfigured: true, cloudflaredInstalled: true }), null);
  assert.match(enablementError(settings, { tokenConfigured: false, cloudflaredInstalled: true }) ?? '', /token/);
});

test('cloudflared install checks the official checksum and host', async () => {
  assert.equal(cloudflaredAsset('linux', 'x64'), 'cloudflared-linux-amd64');
  assert.equal(cloudflaredAsset('win32', 'x64'), 'cloudflared-windows-amd64.exe');
  assert.equal(checksumFor('abc  other\n' + 'a'.repeat(64) + '  cloudflared-linux-amd64\n', 'cloudflared-linux-amd64'), 'a'.repeat(64));
  assert.throws(() => assertReleaseUrl('http://github.com/cloudflare/cloudflared/releases/download/x'), /GitHub/);
  assert.throws(() => assertReleaseUrl('https://example.com/cloudflared'), /GitHub/);
  const bytes = Buffer.from('cloudflared-test-binary');
  const digest = createHash('sha256').update(bytes).digest('hex');
  const asset = cloudflaredAsset();
  assert.ok(asset);
  const directory = await mkdtemp(path.join(tmpdir(), 'cloudflared-'));
  try {
    const fetchImpl = (async (url: string) => {
      const body = url.endsWith('checksums.txt') ? Buffer.from(`${digest}  ${asset}\n`) : bytes;
      return {
        ok: true,
        url,
        headers: { get: (name: string) => name === 'content-length' ? String(body.length) : null },
        arrayBuffer: async () => Uint8Array.from(body).buffer.slice(0)
      } as unknown as Response;
    }) as typeof fetch;
    const installed = await installOfficialCloudflared(directory, fetchImpl);
    assert.equal(await readFile(installed, 'utf8'), bytes.toString());
    if (process.platform !== 'win32') assert.equal((await stat(installed)).mode & 0o777, 0o700);
    const mismatched = (async (url: string) => ({
      ok: true,
      url,
      headers: { get: () => '1' },
      arrayBuffer: async () => Uint8Array.from(url.endsWith('checksums.txt') ? Buffer.from(`${'b'.repeat(64)}  ${asset}\n`) : Buffer.from('nope')).buffer
    })) as unknown as typeof fetch;
    await assert.rejects(() => installOfficialCloudflared(directory, mismatched), /checksum/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('startup settings are validated and a local launch cannot enable remote access', () => {
  assert.throws(() => parseStartup({ ...startupDefaults, login: 'true' }));
  assert.throws(() => parseStartup(null));
  assert.deepEqual(parseStartup({ ...startupDefaults, extra: true }), startupDefaults);
  assert.deepEqual(startupPlan(startupDefaults, false), { postgres: false, website: 'off', inventory: false });
  assert.equal(startupPlan(startupDefaults, true).website, 'tunnel');
  const local = { ...startupDefaults, postgres: true, website: true, inventory: true };
  assert.deepEqual(startupPlan(local, false), { postgres: true, website: 'local', inventory: true });
  assert.equal(startupPlan(local, true).website, 'tunnel');
  assert.equal(startupPlan({ ...local, tunnel: false }, true).website, 'local');
});

test('disabling tunnel recovery cancels a queued reconnect and preserves the running website', async () => {
  const { controller, children } = harness(async () => true);
  await controller.start(launch());
  children[1].emit('exit', 1, null);
  controller.reconnect = false;
  await Promise.resolve();
  assert.equal(children.length, 2);
  assert.equal(controller.phase, 'error');
  assert.equal(controller.fastApiReady, true);
  controller.stop();
});

test('repeated local starts keep the same website through startup and recovery', async () => {
  const { controller, children } = harness(async () => true);
  const local = { ...launch(), localOnly: true };
  await Promise.all([controller.startApi(local), controller.startApi(local)]);
  await controller.startApi(local);
  assert.equal(children.length, 1);
  assert.equal(controller.fastApiReady, true);
  children[0].emit('exit', 1);
  assert.equal(controller.fastApiReady, false);
  await controller.startApi(local);
  children[0].stderr.emit('data', 'address already in use');
  assert.equal(children.length, 2);
  assert.equal(controller.fastApiReady, true);
  assert.equal(controller.phase, 'off');
  controller.stop();
});

test('repeated tunnel starts do not replace the website or connector', async () => {
  const { controller, children } = harness(async () => true);
  await Promise.all([controller.start(launch()), controller.start(launch())]);
  children[1].stdout.emit('data', 'Registered tunnel connection');
  await controller.start(launch());
  assert.equal(controller.phase, 'connected');
  assert.equal(children.length, 2);
  assert.equal(controller.fastApiReady, true);
  controller.stop();
});
