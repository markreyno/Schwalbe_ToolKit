import assert from 'node:assert/strict';
import test from 'node:test';
import { nextSetupStep, type SetupState } from '../shared/serverSetup.ts';
import { buildDatabaseUrl, checkVerifier, composeArgs, confirmMatches, createVerifier, describeDatabase, localDatabaseUrl } from '../electron/adminControl.ts';
import { RemoteAccessController, type RemoteAccessLaunch, type SpawnedProcess } from '../electron/remoteAccessManager.ts';
import { seal, unseal } from '../electron/secretStore.ts';
import { EventEmitter } from 'node:events';

const secret = 'super-secret-db-password';

class FakeProcess extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  killed: NodeJS.Signals | undefined;
  command: string;
  args: string[];
  options: { env: NodeJS.ProcessEnv };
  constructor(command: string, args: string[], options: { env: NodeJS.ProcessEnv }) {
    super();
    this.command = command;
    this.args = args;
    this.options = options;
  }
  kill(signal?: NodeJS.Signals) { this.killed = signal; this.emit('exit', 0, null); }
}

test('database settings shown to the desktop do not include the password', () => {
  const url = buildDatabaseUrl({ mode: 'remote', host: 'db.internal', port: 5432, database: 'schwalbe_toolkit', user: 'app', password: secret, sslMode: 'require' });
  assert.ok(url);
  assert.equal(url.includes(secret), true);
  const described = describeDatabase(url);
  assert.equal(described.passwordConfigured, true);
  assert.equal(described.host, 'db.internal');
  assert.equal(JSON.stringify(described).includes(secret), false);
  const localPassword = 'a'.repeat(24);
  const localUrl = localDatabaseUrl(localPassword);
  assert.ok(localUrl);
  assert.equal(describeDatabase(localUrl).mode, 'local');
  assert.equal(JSON.stringify(describeDatabase(localUrl)).includes(localPassword), false);
  assert.equal(buildDatabaseUrl({ mode: 'local', host: '', port: 0, database: '', user: '', password: localPassword, sslMode: 'disable' }), localUrl);
  assert.equal(buildDatabaseUrl({ mode: 'local', host: '', port: 0, database: '', user: '', password: '', sslMode: 'disable' }), null);
  assert.equal(buildDatabaseUrl({ mode: 'remote', host: 'bad host', port: 5432, database: 'db', user: 'app', password: secret, sslMode: 'require' }), null);
});

test('service commands and stored secrets do not put credentials on the command line', () => {
  const args = composeArgs('/tmp/docker-compose.yml', 'start');
  assert.deepEqual(args, ['compose', '-f', '/tmp/docker-compose.yml', 'up', '-d', '--wait']);
  assert.equal(JSON.stringify(args).includes(secret), false);
  assert.equal(confirmMatches('stop', 'STOP'), true);
  assert.equal(confirmMatches('restore', '20261211T020000Z-ab12', '20261211T020000Z-ab12'), true);
  assert.equal(confirmMatches('restore', 'RESTORE', '20261211T020000Z-ab12'), false);
  const verifier = createVerifier('correct-horse-1');
  assert.equal(checkVerifier('correct-horse-1', verifier), true);
  assert.equal(checkVerifier('wrong-password', verifier), false);
  assert.equal(verifier.includes('correct-horse-1'), false);
  const encrypt = (plain: string) => Buffer.from(`enc:${plain}`);
  const decrypt = (bytes: Buffer) => bytes.toString('utf8').slice(4);
  const sealed = seal(secret, encrypt);
  assert.equal(sealed.startsWith('safe:'), true);
  assert.equal(sealed.includes(secret), false);
  assert.equal(unseal(sealed, decrypt), secret);
  assert.equal(unseal(seal(secret, null), null), secret);
});

test('the website server can run without opening the tunnel', async () => {
  const children: FakeProcess[] = [];
  const controller = new RemoteAccessController({
    spawn: (command, args, options) => {
      const child = new FakeProcess(command, args, options);
      children.push(child);
      return child as SpawnedProcess;
    },
    health: async () => true,
    sleep: async () => undefined,
    log: () => undefined,
    baseEnv: { PATH: '/usr/bin', DATABASE_URL: `postgresql://app:${secret}@db/prod`, TUNNEL_TOKEN: 'tunnel-secret-value' }
  });
  const launch: RemoteAccessLaunch = {
    python: 'python', cwd: '/tmp/web', cloudflared: 'cloudflared', token: 'tunnel-token-value-0123456789',
    localToken: 'local-token-0123456789abcdef', databaseUrl: `postgresql://app:${secret}@127.0.0.1/schwalbe_toolkit`,
    teamDomain: 'schwalbe.cloudflareaccess.com', accessAud: 'audience-tag-1', employeeDomain: 'schwalbe.example', adminEmails: 'lead@schwalbe.example',
    hostAdminToken: 'h'.repeat(32)
  };
  await assert.rejects(controller.start({ ...launch, localOnly: true }), /cannot start a tunnel/);
  await controller.startApi({ ...launch, localOnly: true });
  assert.equal(children[0].options.env.TOOLKIT_REMOTE_AUTH, '0');
  assert.equal(children.length, 1);
  assert.equal(children[0].command, 'python');
  assert.equal(children[0].options.env.TOOLKIT_HOST_ADMIN_TOKEN, 'h'.repeat(32));
  assert.equal(children[0].options.env.TUNNEL_TOKEN, undefined);
  assert.equal(controller.fastApiReady, true);
  controller.stopApi();
  assert.equal(children[0].killed, 'SIGTERM');
  assert.equal(controller.fastApiReady, false);
});

test('server setup resumes from host checks and protects configured databases', () => {
  const state: SetupState = { folder: '', wsl: false, engine: false, runtime: false, managed: false,
    database: false, website: false, inventory: false, customDatabase: false };
  assert.equal(nextSetupStep(state), 'wsl');
  state.wsl = true;
  assert.equal(nextSetupStep(state), 'engine');
  state.engine = true;
  assert.equal(nextSetupStep(state), 'runtime');
  state.runtime = true;
  assert.equal(nextSetupStep(state), 'start');
  state.managed = state.database = state.website = state.inventory = true;
  assert.equal(nextSetupStep(state), 'ready');
  for (const key of ['managed', 'database', 'website', 'inventory']) {
    assert.equal(nextSetupStep({ ...state, [key]: false }), 'start');
  }
  state.customDatabase = true;
  assert.equal(nextSetupStep(state), 'external');
  assert.equal(nextSetupStep({ ...state, engine: false }), 'external');
});
