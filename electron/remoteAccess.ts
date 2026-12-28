import { app, BrowserWindow, dialog, ipcMain, safeStorage } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { installOfficialCloudflared } from './cloudflaredBinary';
import { enablementError, normalizeAdminEmails, normalizeAud, normalizeDatabaseUrl, normalizeEmployeeDomain, normalizeTeamDomain, normalizeTunnelToken, publicOrigin, remoteAccessState, type RemoteAccessState, type RemoteSettings } from './remoteAccessConfig';
import { FASTAPI_PORT, RemoteAccessController, type SpawnedProcess } from './remoteAccessManager';
import { describeDatabase, localDatabaseUrl } from './adminControl';
import { hostAdminToken, setHostControl, type HostLaunchExtras } from './hostControl';
import { readHostSecrets, writeHostSecrets, type HostSecrets } from './secretStore';

const emptySettings: RemoteSettings = {
  publicOrigin: '',
  teamDomain: '',
  accessAud: '',
  employeeDomain: '',
  adminEmails: '',
  accessTested: false,
  enabled: false,
  cloudflaredPath: ''
};

type Secrets = HostSecrets;

export async function registerRemoteAccess(window: () => BrowserWindow | null) {
  const directory = path.join(app.getPath('userData'), 'remote-access');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const localDatabasePassword = await ensureLocalDatabasePassword(directory, webRoot());
  await chmod(directory, 0o700).catch(() => undefined);
  const settingsPath = path.join(directory, 'settings.json');
  const secretsPath = path.join(directory, 'secrets.json');
  const logPath = path.join(directory, 'remote-access.log');
  await appendFile(logPath, '', { mode: 0o600 }).catch(() => undefined);
  await chmod(logPath, 0o600).catch(() => undefined);
  let settings = await readSettings(settingsPath);
  let secrets = await readSecrets(secretsPath);
  const controller = new RemoteAccessController({
    spawn: spawnChild,
    health: localToken => probeHealth(localToken),
    sleep: milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
    log: line => { void appendFile(logPath, `${new Date().toISOString()} ${line}\n`).catch(() => undefined); },
    onChange: () => publish(),
    baseEnv: process.env
  });

  function publish() {
    const contents = window()?.webContents;
    if (contents && !contents.isDestroyed()) contents.send('toolkit:remote-access-state', snapshot());
  }

  function snapshot(): RemoteAccessState {
    const origin = publicOrigin(settings.publicOrigin) ?? '';
    return remoteAccessState({
      enabled: settings.enabled,
      status: controller.phase,
      websiteUrl: origin,
      hostname: origin.replace(/^https:\/\//, ''),
      teamDomain: settings.teamDomain,
      accessAud: settings.accessAud,
      employeeDomain: settings.employeeDomain,
      adminEmails: settings.adminEmails,
      tokenConfigured: Boolean(secrets.token),
      databaseConfigured: Boolean(secrets.databaseUrl),
      cloudflaredPath: settings.cloudflaredPath,
      cloudflaredInstalled: cloudflaredInstalled(),
      fastApiReady: controller.fastApiReady,
      accessTested: settings.accessTested,
      error: controller.error,
      logTail: controller.logTail.join('\n')
    });
  }

  async function saveSettings() {
    await writeFile(settingsPath, JSON.stringify(settings), { mode: 0o600 });
    await chmod(settingsPath, 0o600).catch(() => undefined);
  }

  async function saveSecrets() {
    const codec = secretCodec();
    await writeHostSecrets(secretsPath, secrets, codec.encrypt);
  }

  function cloudflaredCommand() {
    if (settings.cloudflaredPath && existsSync(settings.cloudflaredPath)) return settings.cloudflaredPath;
    const installed = path.join(directory, 'bin', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
    if (existsSync(installed)) return installed;
    return process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';
  }

  function cloudflaredInstalled() {
    const command = cloudflaredCommand();
    if (path.isAbsolute(command)) return existsSync(command);
    return findOnPath(command) !== null;
  }

  async function applyEnabled(enabled: boolean) {
    if (!enabled) {
      settings = { ...settings, enabled: false };
      await saveSettings();
      controller.stop();
      return;
    }
    const problem = enablementError(settings, { tokenConfigured: Boolean(secrets.token), cloudflaredInstalled: cloudflaredInstalled() });
    if (problem) throw new Error(problem);
    const origin = publicOrigin(settings.publicOrigin);
    const team = normalizeTeamDomain(settings.teamDomain);
    const aud = normalizeAud(settings.accessAud);
    const domain = normalizeEmployeeDomain(settings.employeeDomain);
    const admins = normalizeAdminEmails(settings.adminEmails);
    const databaseUrl = secrets.databaseUrl.trim() ? normalizeDatabaseUrl(secrets.databaseUrl) : localDatabaseUrl(localDatabasePassword);
    if (!origin || !team || !aud || !domain || !admins?.length || !databaseUrl || !secrets.token) throw new Error('Remote access settings are incomplete.');
    const cwd = webRoot();
    if (!existsSync(path.join(cwd, 'api', 'main.py'))) throw new Error('The website server files were not found next to the desktop app.');
    settings = { ...settings, enabled: true, publicOrigin: origin, teamDomain: team, accessAud: aud, employeeDomain: domain, adminEmails: admins.join(', ') };
    await saveSettings();
    await controller.start({
      python: pythonCommand(cwd),
      cwd,
      cloudflared: cloudflaredCommand(),
      token: secrets.token,
      localToken: randomBytes(32).toString('hex'),
      databaseUrl,
      teamDomain: team,
      accessAud: aud,
      employeeDomain: domain,
      adminEmails: admins.join(','),
      hostAdminToken,
      backupDir: path.join(directory, 'backups'),
      configDir: directory,
      serviceLog: logPath,
      databaseMode: describeDatabase(databaseUrl).mode
    });
  }

  ipcMain.handle('toolkit:remote-access', async (event, action: string, data?: Record<string, unknown>) => {
    const win = window();
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) throw new Error('Untrusted request.');
    if (action === 'save') await saveForm(data ?? {});
    else if (action === 'setToken') await setToken(data?.token);
    else if (action === 'clearToken') {
      secrets = { ...secrets, token: '' };
      await saveSecrets();
      if (settings.enabled) await applyEnabled(false);
    } else if (action === 'setDatabaseUrl') await setDatabase(data?.databaseUrl);
    else if (action === 'setEnabled') await applyEnabled(data?.enabled === true);
    else if (action === 'installCloudflared') {
      const installed = await installOfficialCloudflared(path.join(directory, 'bin'));
      settings = { ...settings, cloudflaredPath: installed };
      await saveSettings();
    } else if (action === 'chooseCloudflared') {
      const result = await dialog.showOpenDialog(win, { title: 'Choose the cloudflared executable', properties: ['openFile'] });
      if (!result.canceled && result.filePaths[0]) {
        settings = { ...settings, cloudflaredPath: result.filePaths[0] };
        await saveSettings();
      }
    } else if (action !== 'status') throw new Error('Unsupported action.');
    return snapshot();
  });

  setHostControl({
    directory,
    logPath,
    snapshot,
    controller,
    databaseUrl: () => secrets.databaseUrl,
    localDatabasePassword,
    hostVerifier: () => secrets.hostVerifier,
    python: () => pythonCommand(webRoot()),
    webRoot,
    composeFile: () => path.join(webRoot(), 'docker-compose.yml'),
    applyEnabled,
    setDatabaseUrl: async url => { await setDatabase(url); },
    setHostVerifier: async verifier => {
      secrets = { ...secrets, hostVerifier: verifier };
      await saveSecrets();
    },
    buildLaunch: (databaseUrl, extras: HostLaunchExtras) => ({
      localOnly: !settings.enabled && existsSync(path.join(directory, 'wsl-engine')),
      python: pythonCommand(webRoot()),
      cwd: webRoot(),
      cloudflared: cloudflaredCommand(),
      token: secrets.token,
      localToken: randomBytes(32).toString('hex'),
      databaseUrl,
      teamDomain: settings.teamDomain,
      accessAud: settings.accessAud,
      employeeDomain: settings.employeeDomain,
      adminEmails: settings.adminEmails,
      hostAdminToken: extras.hostAdminToken,
      backupDir: extras.backupDir,
      configDir: extras.configDir,
      serviceLog: extras.serviceLog,
      databaseMode: extras.databaseMode
    })
  });

  app.on('before-quit', () => controller.stop());
  app.on('window-all-closed', () => controller.stop());
  if (settings.enabled) {
    void applyEnabled(true).catch(async error => {
      settings = { ...settings, enabled: false };
      await saveSettings().catch(() => undefined);
      controller.stop();
      controller.phase = 'error';
      controller.error = error instanceof Error ? error.message : 'Remote access did not start.';
      publish();
    });
  }

  async function saveForm(data: Record<string, unknown>) {
    const origin = typeof data.publicOrigin === 'string' ? data.publicOrigin : settings.publicOrigin;
    const team = typeof data.teamDomain === 'string' ? data.teamDomain : settings.teamDomain;
    const aud = typeof data.accessAud === 'string' ? data.accessAud : settings.accessAud;
    const domain = typeof data.employeeDomain === 'string' ? data.employeeDomain : settings.employeeDomain;
    const admins = typeof data.adminEmails === 'string' ? data.adminEmails : settings.adminEmails;
    const next: RemoteSettings = {
      ...settings,
      publicOrigin: origin.trim() ? publicOrigin(origin) ?? '' : '',
      teamDomain: team.trim() ? normalizeTeamDomain(team) ?? '' : '',
      accessAud: aud.trim() ? normalizeAud(aud) ?? '' : '',
      employeeDomain: normalizeEmployeeDomain(domain) ?? '',
      adminEmails: normalizeAdminEmails(admins)?.join(', ') ?? '',
      accessTested: data.accessTested === true,
      enabled: false
    };
    if (origin.trim() && !next.publicOrigin) throw new Error('Enter the https address of the dedicated toolkit subdomain.');
    if (team.trim() && !next.teamDomain) throw new Error('Enter the Cloudflare Access team domain, such as schwalbe.cloudflareaccess.com.');
    if (aud.trim() && !next.accessAud) throw new Error('Enter the Cloudflare Access application audience tag.');
    if (domain.trim() && !next.employeeDomain) throw new Error('Enter the employee email domain that may use the website.');
    if (admins.trim() && !next.adminEmails) throw new Error('Enter administrator email addresses separated by commas.');
    const wasEnabled = settings.enabled;
    settings = next;
    await saveSettings();
    if (wasEnabled) controller.stop();
  }

  async function setToken(value: unknown) {
    if (typeof value !== 'string') throw new Error('Enter the tunnel token.');
    const token = normalizeTunnelToken(value);
    if (!token) throw new Error('That tunnel token is not in the expected form.');
    secrets = { ...secrets, token };
    await saveSecrets();
  }

  async function setDatabase(value: unknown) {
    if (typeof value !== 'string') throw new Error('Enter a PostgreSQL connection string, or leave it blank for the local database.');
    const databaseUrl = normalizeDatabaseUrl(value);
    if (!databaseUrl) throw new Error('The database connection string must be a PostgreSQL URL.');
    secrets = { ...secrets, databaseUrl: value.trim() ? databaseUrl : '' };
    await saveSecrets();
    if (settings.enabled) {
      settings = { ...settings, enabled: false };
      await saveSettings();
      controller.stop();
    }
  }
}

function spawnChild(command: string, args: string[], options: { cwd?: string; env: NodeJS.ProcessEnv }): SpawnedProcess {
  const child = spawn(command, args, { cwd: options.cwd, env: options.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stopped = false;
  return {
    pid: child.pid,
    stdout: child.stdout ?? child.stderr,
    stderr: child.stderr ?? child.stdout,
    on: (event, listener) => { child.on(event, listener); },
    kill: () => {
      if (stopped) return;
      stopped = true;
      terminate(child);
    }
  };
}

function terminate(child: ChildProcess) {
  if (process.platform === 'win32' && child.pid) {
    spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
    return;
  }
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 4000);
  child.once('exit', () => clearTimeout(timer));
}

async function probeHealth(localToken: string) {
  const response = await fetch(`http://127.0.0.1:${FASTAPI_PORT}/api/health`, { headers: { 'x-toolkit-local-token': localToken } });
  return response.ok;
}

async function ensureLocalDatabasePassword(directory: string, website: string) {
  const candidates = [path.join(website, '.local', 'postgres-password'), path.join(directory, 'local-db-password')];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const saved = (await readFile(file, 'utf8')).trim();
    if (/^[A-Za-z0-9]{24,128}$/.test(saved)) return saved;
  }
  const created = randomBytes(24).toString('hex');
  const writable = path.join(directory, 'local-db-password');
  await writeFile(writable, `${created}\n`, { mode: 0o600 });
  return created;
}

function webRoot() {
  const candidates = [path.join(process.resourcesPath, 'web'), path.join(__dirname, '../web')];
  return candidates.find(directory => existsSync(path.join(directory, 'api', 'main.py'))) ?? candidates[1];
}

function pythonCommand(cwd: string) {
  const managed = path.join(app.getPath('userData'), 'remote-access', 'runtime', 'Scripts', 'python.exe');
  if (existsSync(managed) && existsSync(path.join(path.dirname(managed), '../ready'))) return managed;
  const windows = path.join(cwd, '.venv', 'Scripts', 'python.exe');
  const unix = path.join(cwd, '.venv', 'bin', 'python');
  if (existsSync(windows)) return windows;
  if (existsSync(unix)) return unix;
  return process.env.PYTHON_PATH || 'python';
}

function findOnPath(name: string) {
  try {
    const locator = process.platform === 'win32' ? 'where.exe' : 'which';
    const output = execFileSync(locator, [name], { encoding: 'utf8', windowsHide: true, timeout: 3000 });
    const found = output.split(/\r?\n/).map(line => line.trim()).find(line => line && existsSync(line));
    return found ?? null;
  } catch {
    return null;
  }
}

async function readSettings(file: string): Promise<RemoteSettings> {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as Partial<RemoteSettings>;
    return {
      publicOrigin: typeof parsed.publicOrigin === 'string' ? parsed.publicOrigin : '',
      teamDomain: typeof parsed.teamDomain === 'string' ? parsed.teamDomain : '',
      accessAud: typeof parsed.accessAud === 'string' ? parsed.accessAud : '',
      employeeDomain: typeof parsed.employeeDomain === 'string' ? parsed.employeeDomain : '',
      adminEmails: typeof parsed.adminEmails === 'string' ? parsed.adminEmails : '',
      cloudflaredPath: typeof parsed.cloudflaredPath === 'string' ? parsed.cloudflaredPath : '',
      enabled: parsed.enabled === true,
      accessTested: parsed.accessTested === true
    };
  } catch {
    return { ...emptySettings };
  }
}

function secretCodec(): { encrypt: ((plain: string) => Buffer) | null; decrypt: ((bytes: Buffer) => string) | null } {
  if (!safeStorage.isEncryptionAvailable()) return { encrypt: null, decrypt: null };
  return {
    encrypt: plain => safeStorage.encryptString(plain),
    decrypt: bytes => safeStorage.decryptString(bytes)
  };
}

async function readSecrets(file: string): Promise<Secrets> {
  return readHostSecrets(file, secretCodec().decrypt);
}
