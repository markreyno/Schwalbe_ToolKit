import { EventEmitter } from 'node:events';

export const FASTAPI_HOST = '127.0.0.1';
export const FASTAPI_PORT = 8787;

export type TunnelPhase = 'off' | 'starting' | 'connected' | 'reconnecting' | 'error';

export type SpawnedProcess = {
  pid?: number;
  stdout: EventEmitter;
  stderr: EventEmitter;
  kill: (signal?: NodeJS.Signals) => void;
  on: (event: 'exit' | 'error', listener: (...args: unknown[]) => void) => void;
};

export type RemoteAccessLaunch = {
  python: string;
  cwd: string;
  cloudflared: string;
  token: string;
  localToken: string;
  databaseUrl: string;
  teamDomain: string;
  accessAud: string;
  employeeDomain: string;
  adminEmails: string;
  hostAdminToken?: string;
  backupDir?: string;
  configDir?: string;
  serviceLog?: string;
  databaseMode?: string;
  localOnly?: boolean;
};

type SpawnOptions = { cwd?: string; env: NodeJS.ProcessEnv };

export function redactSecrets(line: string, secrets: string[]): string {
  let output = line;
  for (const secret of secrets) {
    if (secret.length >= 8) output = output.split(secret).join('[redacted]');
  }
  return output.replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[redacted-jwt]');
}

export function buildFastApiArgs(): string[] {
  return ['-m', 'uvicorn', 'api.main:app', '--host', FASTAPI_HOST, '--port', String(FASTAPI_PORT)];
}

export function buildCloudflaredArgs(): string[] {
  return ['tunnel', '--no-autoupdate', 'run'];
}

function definedEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

export function apiEnvironment(base: NodeJS.ProcessEnv, launch: RemoteAccessLaunch): NodeJS.ProcessEnv {
  const env = definedEnv({
    ...base,
    TOOLKIT_WEB_ENV: 'production',
    TOOLKIT_REMOTE_AUTH: launch.localOnly ? '0' : '1',
    TOOLKIT_LOCAL_TOKEN: launch.localToken,
    TOOLKIT_ACCESS_TEAM: launch.teamDomain,
    TOOLKIT_ACCESS_AUD: launch.accessAud,
    TOOLKIT_ACCESS_ADMINS: launch.adminEmails,
    TOOLKIT_ACCESS_EMPLOYEE_DOMAIN: launch.employeeDomain,
    DATABASE_URL: launch.databaseUrl,
    ...(launch.hostAdminToken ? { TOOLKIT_HOST_ADMIN_TOKEN: launch.hostAdminToken } : {}),
    ...(launch.backupDir ? { TOOLKIT_BACKUP_DIR: launch.backupDir, TOOLKIT_BACKUP_SCHEDULER: '1' } : {}),
    ...(launch.configDir ? { TOOLKIT_CONFIG_DIR: launch.configDir } : {}),
    ...(launch.serviceLog ? { TOOLKIT_SERVICE_LOG: launch.serviceLog } : {}),
    ...(launch.databaseMode ? { TOOLKIT_DATABASE_MODE: launch.databaseMode } : {})
  });
  delete env.TUNNEL_TOKEN;
  return env;
}

export function tunnelEnvironment(base: NodeJS.ProcessEnv, token: string): NodeJS.ProcessEnv {
  const env = definedEnv({ ...base, TUNNEL_TOKEN: token });
  delete env.DATABASE_URL;
  delete env.TOOLKIT_LOCAL_TOKEN;
  delete env.TOOLKIT_ACCESS_ADMINS;
  delete env.TOOLKIT_ACCESS_AUD;
  delete env.TOOLKIT_ACCESS_TEAM;
  delete env.TOOLKIT_ACCESS_EMPLOYEE_DOMAIN;
  delete env.TOOLKIT_REMOTE_AUTH;
  delete env.TOOLKIT_HOST_ADMIN_TOKEN;
  delete env.TOOLKIT_BACKUP_DIR;
  delete env.TOOLKIT_BACKUP_SCHEDULER;
  delete env.TOOLKIT_CONFIG_DIR;
  delete env.TOOLKIT_SERVICE_LOG;
  delete env.TOOLKIT_DATABASE_MODE;
  return env;
}

export class RemoteAccessController {
  phase: TunnelPhase = 'off';
  error = '';
  fastApiReady = false;
  logTail: string[] = [];
  reconnect = true;
  private desired = false;
  private serving = false;
  private generation = 0;
  private attempt = 0;
  private launch: RemoteAccessLaunch | null = null;
  private api: SpawnedProcess | null = null;
  private tunnel: SpawnedProcess | null = null;
  private baseEnv: NodeJS.ProcessEnv;
  private deps: {
    spawn: (command: string, args: string[], options: SpawnOptions) => SpawnedProcess;
    health: (localToken: string) => Promise<boolean>;
    sleep: (ms: number) => Promise<void>;
    log: (line: string) => void;
    onChange?: () => void;
    baseEnv?: NodeJS.ProcessEnv;
  };

  constructor(deps: {
    spawn: (command: string, args: string[], options: SpawnOptions) => SpawnedProcess;
    health: (localToken: string) => Promise<boolean>;
    sleep: (ms: number) => Promise<void>;
    log: (line: string) => void;
    onChange?: () => void;
    baseEnv?: NodeJS.ProcessEnv;
  }) {
    this.deps = deps;
    this.baseEnv = deps.baseEnv ?? {};
  }

  async start(launch: RemoteAccessLaunch) {
    if (launch.localOnly) throw new Error('Local-only services cannot start a tunnel.');
    if (this.desired && (this.tunnel || this.phase === 'starting' || this.phase === 'reconnecting')) return;
    this.serving = false;
    this.desired = true;
    this.launch = launch;
    this.attempt = 0;
    this.error = '';
    await this.boot(++this.generation);
  }

  stop() {
    this.desired = false;
    this.serving = false;
    this.generation += 1;
    this.fastApiReady = false;
    this.phase = 'off';
    this.error = '';
    this.stopChildren();
    this.changed();
  }

  private async boot(generation: number) {
    if (!this.desired || !this.launch || generation !== this.generation) return;
    this.phase = this.fastApiReady ? 'reconnecting' : 'starting';
    this.changed();
    this.stopChildren();
    this.fastApiReady = false;
    const launch = this.launch;
    const api = this.deps.spawn(launch.python, buildFastApiArgs(), { cwd: launch.cwd, env: apiEnvironment(this.baseEnv, launch) });
    this.api = api;
    const note = (chunk: unknown) => { if (this.api === api) this.note(String(chunk)); };
    api.stdout.on('data', note);
    api.stderr.on('data', note);
    this.watch(api, () => this.api === api, () => { this.api = null; }, () => this.onApiExit(generation));
    const ready = await this.waitHealthy(generation);
    if (!this.desired || generation !== this.generation || this.api !== api) return;
    if (!ready) {
      this.fail('The website server did not become ready. The tunnel was not started.');
      this.generation += 1;
      this.stopChildren();
      return;
    }
    this.fastApiReady = true;
    this.spawnTunnel(generation);
  }

  private spawnTunnel(generation: number) {
    if (!this.desired || !this.launch || generation !== this.generation) return;
    const launch = this.launch;
    const tunnel = this.deps.spawn(launch.cloudflared, buildCloudflaredArgs(), { env: tunnelEnvironment(this.baseEnv, launch.token) });
    this.tunnel = tunnel;
    const note = (chunk: unknown) => { if (this.tunnel === tunnel) this.note(String(chunk)); };
    tunnel.stdout.on('data', note);
    tunnel.stderr.on('data', note);
    this.watch(tunnel, () => this.tunnel === tunnel, () => { this.tunnel = null; }, () => this.onTunnelExit(generation));
  }

  private watch(child: SpawnedProcess, current: () => boolean, clear: () => void, after: () => void) {
    let closed = false;
    const finish = () => {
      if (closed || !current()) return;
      closed = true;
      clear();
      after();
    };
    child.on('exit', finish);
    child.on('error', finish);
  }

  private async waitHealthy(generation: number) {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      if (!this.desired || generation !== this.generation) return false;
      try {
        if (await this.deps.health(this.launch?.localToken ?? '')) return true;
      } catch { /* The server is still starting. */ }
      await this.deps.sleep(500);
    }
    return false;
  }

  private onApiExit(generation: number) {
    this.fastApiReady = false;
    if (this.tunnel) {
      const tunnel = this.tunnel;
      this.tunnel = null;
      tunnel.kill('SIGTERM');
    }
    this.schedule(generation, () => this.boot(generation));
  }

  private onTunnelExit(generation: number) {
    this.schedule(generation, () => this.spawnTunnel(generation));
  }

  private schedule(generation: number, restart: () => void) {
    if (!this.desired || generation !== this.generation) return;
    if (!this.reconnect) {
      this.fail('Remote access disconnected. Automatic reconnection is off.');
      return;
    }
    this.phase = 'reconnecting';
    this.attempt += 1;
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.attempt, 5));
    this.note(`Remote access disconnected. Reconnecting in ${Math.round(delay / 1000)}s.`);
    void this.deps.sleep(delay).then(() => {
      if (this.desired && generation === this.generation) {
        if (this.reconnect) restart();
        else this.fail('Automatic reconnection is off.');
      }
    });
  }

  private fail(message: string) {
    this.phase = 'error';
    this.error = message;
    this.note(message);
  }

  private note(line: string) {
    const secrets = [this.launch?.token ?? '', this.launch?.localToken ?? '', this.launch?.databaseUrl ?? ''].filter(secret => !secret.startsWith('postgresql:///'));
    const clean = redactSecrets(line, secrets).slice(0, 300);
    this.logTail = [...this.logTail, clean].slice(-30);
    this.deps.log(clean);
    if (/address already in use|EADDRINUSE/i.test(line)) {
      this.desired = false;
      this.phase = 'error';
      this.error = 'Port 8787 is already in use. Remote access was not started.';
      this.generation += 1;
    }
    if (/registered tunnel connection/i.test(line)) {
      this.phase = 'connected';
      this.error = '';
      this.attempt = 0;
    }
    this.changed();
  }

  async startApi(launch: RemoteAccessLaunch) {
    if (this.desired || (this.serving && this.api && this.launch?.databaseUrl === launch.databaseUrl)) return;
    this.fastApiReady = false;
    this.serving = true;
    this.launch = launch;
    this.error = '';
    const generation = ++this.generation;
    this.phase = 'starting';
    this.changed();
    this.stopApiOnly();
    const api = this.deps.spawn(launch.python, buildFastApiArgs(), { cwd: launch.cwd, env: apiEnvironment(this.baseEnv, launch) });
    this.api = api;
    const note = (chunk: unknown) => { if (this.api === api) this.note(String(chunk)); };
    api.stdout.on('data', note);
    api.stderr.on('data', note);
    this.watch(api, () => this.api === api, () => { this.api = null; }, () => {
      this.fastApiReady = false;
      if (this.serving && generation === this.generation) {
        this.serving = false;
        this.phase = 'error';
        this.error = 'The website server stopped.';
        this.changed();
      }
    });
    const ready = await this.waitServing(generation);
    if (!this.serving || generation !== this.generation) return;
    if (!ready) {
      this.fail('The website server did not become ready.');
      this.serving = false;
      this.generation += 1;
      this.stopApiOnly();
      return;
    }
    this.fastApiReady = true;
    this.phase = 'off';
    this.error = '';
    this.changed();
  }

  stopApi() {
    this.serving = false;
    this.generation += 1;
    this.fastApiReady = false;
    if (this.desired) {
      this.stop();
      return;
    }
    this.phase = 'off';
    this.stopApiOnly();
    this.changed();
  }

  stopTunnelOnly() {
    this.desired = false;
    this.generation += 1;
    this.phase = 'off';
    this.error = '';
    if (this.tunnel) {
      const tunnel = this.tunnel;
      this.tunnel = null;
      tunnel.kill('SIGTERM');
    }
    this.changed();
  }

  private async waitServing(generation: number) {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      if (!this.serving || generation !== this.generation) return false;
      try {
        if (await this.deps.health(this.launch?.localToken ?? '')) return true;
      } catch { /* The server is still starting. */ }
      await this.deps.sleep(500);
    }
    return false;
  }

  private stopApiOnly() {
    if (!this.api) return;
    const api = this.api;
    this.api = null;
    api.kill('SIGTERM');
  }

  private changed() {
    this.deps.onChange?.();
  }

  private stopChildren() {
    for (const child of [this.tunnel, this.api]) child?.kill('SIGTERM');
    this.tunnel = null;
    this.api = null;
  }
}
