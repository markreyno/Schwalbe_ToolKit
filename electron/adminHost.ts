import { app, BrowserWindow, ipcMain } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AdminView, ServiceSnapshot } from '../shared/admin';
import { FASTAPI_PORT, redactSecrets } from './remoteAccessManager';
import { buildDatabaseUrl, checkVerifier, composeArgs, confirmMatches, createVerifier, describeDatabase, expectedConfirm, localDatabaseUrl } from './adminControl';
import { getHostControl, hostAdminToken } from './hostControl';

type Session = { token: string; email: string; role: string; permissions: string[]; expiresAt: number };
type ServiceName = 'postgres' | 'fastapi' | 'tunnel';
type ServiceAction = 'start' | 'stop' | 'restart';

const emptyView = (): AdminView => ({
  signedIn: false,
  email: '',
  role: '',
  permissions: [],
  needsBootstrap: false,
  services: [],
  database: describeDatabase(''),
  remoteEnabled: false,
  remoteStatus: 'off',
  storage: null,
  backups: [],
  schedule: { enabled: false, hour: 2, minute: 0, retentionCount: 14 },
  employees: [],
  sessions: [],
  audit: [],
  logTail: ''
});

export function registerAdmin(window: () => BrowserWindow | null) {
  const hostToken = hostAdminToken;
  let session: Session | null = null;
  let logLines: string[] = [];
  const timer = setInterval(() => { void poll().catch(error => note(error instanceof Error ? error.message : 'Administration poll failed.')); }, 2000);
  app.on('before-quit', () => clearInterval(timer));

  function note(line: string) {
    const control = getHostControl();
    const secrets = [control?.databaseUrl() ?? '', control?.hostVerifier() ?? ''].filter(item => item.length >= 8);
    const clean = redactSecrets(line, secrets).slice(0, 300);
    logLines = [...logLines, clean].slice(-40);
    const logPath = control?.logPath;
    if (logPath) void appendFile(logPath, `${new Date().toISOString()} ${clean}\n`).catch(() => undefined);
  }

  function extras() {
    const control = getHostControl();
    const directory = control?.directory ?? '';
    return {
      hostAdminToken: hostToken,
      backupDir: path.join(directory, 'backups'),
      configDir: directory,
      serviceLog: control?.logPath ?? '',
      databaseMode: describeDatabase(control?.databaseUrl() || fallbackLocalUrl(control)).mode
    };
  }

  async function callApi(pathname: string, init?: { method?: string; body?: unknown; session?: boolean }) {
    const headers: Record<string, string> = { accept: 'application/json', 'x-toolkit-host-admin': hostToken };
    if (init?.session !== false && session && session.expiresAt > Date.now()) headers['x-toolkit-admin-session'] = session.token;
    if (init?.body !== undefined) headers['content-type'] = 'application/json';
    const response = await fetch(`http://127.0.0.1:${FASTAPI_PORT}${pathname}`, {
      method: init?.method ?? 'GET',
      headers,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined
    });
    const text = await response.text();
    let body: unknown = null;
    if (text) {
      try { body = JSON.parse(text); } catch { body = { error: 'The administration service returned an unexpected response.' }; }
    }
    return { ok: response.ok, status: response.status, body, cookie: response.headers.get('set-cookie') ?? '' };
  }

  function rememberSession(cookie: string, body: unknown) {
    const match = /toolkit_admin_session=([^;]+)/.exec(cookie);
    const profile = body as { email?: string; role?: string; permissions?: string[] };
    if (!match || !profile.email || !profile.role || !profile.permissions) throw new Error('The administrator sign-in did not start a session.');
    session = { token: decodeURIComponent(match[1]), email: profile.email, role: profile.role, permissions: profile.permissions, expiresAt: Date.now() + 8 * 60 * 60 * 1000 };
  }

  function signedIn() {
    return Boolean(session && session.expiresAt > Date.now());
  }

  async function view(): Promise<AdminView> {
    const control = getHostControl();
    const next = emptyView();
    next.services = await serviceSnapshots();
    next.database = describeDatabase(control?.databaseUrl() || '');
    next.remoteEnabled = control?.snapshot().enabled ?? false;
    next.remoteStatus = control?.snapshot().status ?? 'off';
    next.logTail = signedIn() ? [...logLines, control?.snapshot().logTail ?? ''].filter(Boolean).join('\n') : '';
    if (!control?.controller.fastApiReady) return next;
    try {
      const bootstrap = await callApi('/api/admin/bootstrap', { session: false });
      if (bootstrap.ok && bootstrap.body && typeof bootstrap.body === 'object') next.needsBootstrap = Boolean((bootstrap.body as { needsBootstrap?: boolean }).needsBootstrap);
    } catch { /* The website server is still opening its database connection. */ }
    if (!signedIn()) return next;
    next.signedIn = true;
    next.email = session?.email ?? '';
    next.role = session?.role ?? '';
    next.permissions = session?.permissions ?? [];
    const [storage, backups, employees, sessions, audit] = await Promise.all([
      callApi('/api/admin/storage').catch(() => null),
      callApi('/api/admin/backups').catch(() => null),
      callApi('/api/admin/employees').catch(() => null),
      callApi('/api/admin/sessions').catch(() => null),
      callApi('/api/admin/audit').catch(() => null)
    ]);
    if (storage?.ok) next.storage = storage.body as AdminView['storage'];
    if (backups?.ok && backups.body && typeof backups.body === 'object') {
      const record = backups.body as { backups?: AdminView['backups']; schedule?: AdminView['schedule'] };
      next.backups = record.backups ?? [];
      if (record.schedule) next.schedule = record.schedule;
    }
    if (employees?.ok && Array.isArray(employees.body)) next.employees = employees.body as AdminView['employees'];
    if (sessions?.ok && Array.isArray(sessions.body)) next.sessions = sessions.body as AdminView['sessions'];
    if (audit?.ok && Array.isArray(audit.body)) next.audit = audit.body as AdminView['audit'];
    return next;
  }

  async function serviceSnapshots(): Promise<ServiceSnapshot[]> {
    const control = getHostControl();
    const postgres = await postgresStatus(control?.composeFile() ?? '');
    const apiUp = Boolean(control?.controller.fastApiReady);
    const tunnel = control?.snapshot().status ?? 'off';
    return [
      postgres,
      { name: 'fastapi', status: apiUp ? 'running' : control?.controller.phase === 'starting' ? 'starting' : 'stopped', detail: apiUp ? `Listening on 127.0.0.1:${FASTAPI_PORT}` : 'Website server stopped' },
      { name: 'tunnel', status: tunnel === 'connected' ? 'running' : tunnel === 'starting' || tunnel === 'reconnecting' ? 'starting' : tunnel === 'error' ? 'error' : 'stopped', detail: control?.snapshot().error || (tunnel === 'connected' ? 'Remote website connected' : 'Remote website off') }
    ];
  }

  async function execute(service: ServiceName, action: ServiceAction) {
    const control = getHostControl();
    if (!control) throw new Error('Administration is not ready.');
    if (service === 'postgres') {
      const localUrl = fallbackLocalUrl(control);
      await runProcess('docker', composeArgs(control.composeFile(), action), [control.databaseUrl() || localUrl, control.localDatabasePassword], {
        ...process.env,
        POSTGRES_PASSWORD: control.localDatabasePassword
      });
      note(`PostgreSQL ${action} finished.`);
      return;
    }
    const databaseUrl = control.databaseUrl().trim() || fallbackLocalUrl(control);
    await mkdir(path.join(control.directory, 'backups'), { recursive: true, mode: 0o700 }).catch(() => undefined);
    if (service === 'fastapi') {
      if (action === 'stop' || (action === 'restart' && control.snapshot().enabled)) {
        await control.applyEnabled(false);
      }
      if (action === 'start' || action === 'restart') {
        if (control.snapshot().enabled) await control.applyEnabled(true);
        else {
          await control.controller.startApi(control.buildLaunch(databaseUrl, extras()));
          if (!control.controller.fastApiReady) throw new Error(control.controller.error || 'The website server did not start.');
        }
      }
      note(`Website server ${action} finished.`);
      return;
    }
    if (action === 'stop') await control.applyEnabled(false);
    else await control.applyEnabled(true);
    note(`Cloudflare Tunnel ${action} finished.`);
  }

  async function enqueueOrRun(service: ServiceName, action: ServiceAction, confirm: unknown, password = '') {
    if (!confirmMatches(action, confirm)) throw new Error(`Type ${action === 'start' ? 'START' : action === 'stop' ? 'STOP' : 'RESTART'} to confirm this action.`);
    const control = getHostControl();
    if (control?.controller.fastApiReady && signedIn()) {
      const permission = service === 'tunnel' ? 'remote.control' : 'services.control';
      if (!session?.permissions?.includes(permission)) throw new Error('This action requires an administrator.');
      const queued = await callApi(`/api/admin/services/${service}/${action}`, { method: 'POST', body: { confirm } });
      if (!queued.ok) throw new Error(messageFrom(queued.body));
      await poll();
      return;
    }
    if (action !== 'start' || (service !== 'postgres' && service !== 'fastapi')) throw new Error('Start the website server and sign in before changing services.');
    const verifier = control?.hostVerifier() ?? '';
    if (verifier && !checkVerifier(password, verifier)) throw new Error('Enter the administrator password to start a service while the website server is stopped.');
    if (!verifier && password) throw new Error('Create the administrator account after the website server is running.');
    await execute(service, action);
    await auditLocal(`${session?.email || 'host'} service.${action} ${service}`);
  }

  async function poll() {
    const control = getHostControl();
    if (!control?.controller.fastApiReady) return;
    await applyPendingDatabase();
    const claimed = await callApi('/api/admin/host/commands/claim', { method: 'POST', body: {}, session: false });
    const command = claimed.ok && claimed.body && typeof claimed.body === 'object' ? (claimed.body as { command?: { id: number; service: ServiceName; action: ServiceAction } | null }).command : null;
    if (command) {
      try {
        await execute(command.service, command.action);
        await callApi(`/api/admin/host/commands/${command.id}/complete`, { method: 'POST', body: { status: 'succeeded' }, session: false });
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'The service command failed.';
        await callApi(`/api/admin/host/commands/${command.id}/complete`, { method: 'POST', body: { status: 'failed', detail }, session: false }).catch(() => undefined);
      }
    }
    const services = await serviceSnapshots();
    await callApi('/api/admin/host/status', { method: 'POST', body: { services }, session: false }).catch(() => undefined);
  }

  async function applyPendingDatabase() {
    const control = getHostControl();
    if (!control) return;
    const pending = path.join(control.directory, 'database-pending.json');
    const secret = path.join(control.directory, 'database-pending.secret');
    if (!existsSync(pending) || !existsSync(secret)) return;
    const url = (await readFile(secret, 'utf8')).trim();
    if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('The pending database connection was not a PostgreSQL URL.');
    const wasServing = control.snapshot().enabled || control.controller.fastApiReady;
    await control.setDatabaseUrl(url);
    await rm(secret, { force: true });
    await rm(pending, { force: true });
    note(`Database connection updated to ${describeDatabase(url).mode} hosting.`);
    const launchUrl = control.databaseUrl().trim() || fallbackLocalUrl(control);
    if (wasServing) await control.controller.startApi(control.buildLaunch(launchUrl, extras()));
  }

  async function saveDatabase(data: Record<string, unknown>) {
    if (!signedIn()) throw new Error('Sign in as an administrator.');
    if (!confirmMatches('migrate', data.confirm)) throw new Error('Type MIGRATE to confirm this action.');
    const control = getHostControl();
    if (!control) throw new Error('Administration is not ready.');
    const mode = data.mode === 'remote' ? 'remote' : 'local';
    const password = mode === 'local' ? control.localDatabasePassword : String(data.password ?? '');
    const url = buildDatabaseUrl({
      mode,
      host: String(data.host ?? ''),
      port: Number(data.port ?? 5432),
      database: String(data.database ?? ''),
      user: String(data.user ?? ''),
      password,
      sslMode: String(data.sslMode ?? (mode === 'local' ? 'disable' : 'require'))
    });
    if (!url) throw new Error('The database connection settings are incomplete.');
    const accepted = await testConnection(control.python(), control.webRoot(), url);
    if (!accepted) throw new Error('The database did not accept that connection.');
    const described = describeDatabase(url);
    if (control.controller.fastApiReady) {
      const audited = await callApi('/api/admin/database', {
        method: 'POST',
        body: { mode, host: described.host, port: described.port, database: described.name, user: described.user, password, sslMode: described.sslMode, confirm: 'MIGRATE' }
      });
      if (!audited.ok) throw new Error(messageFrom(audited.body));
    } else {
      await mkdir(control.directory, { recursive: true, mode: 0o700 });
      await writeFile(path.join(control.directory, 'database-pending.json'), JSON.stringify(described), { mode: 0o600 });
      await writeFile(path.join(control.directory, 'database-pending.secret'), url, { mode: 0o600 });
    }
    await applyPendingDatabase();
    await auditLocal(`${session?.email} database.migrate mode=${described.mode} host=${described.host} database=${described.name}`);
  }

  ipcMain.handle('toolkit:admin', async (event, action: string, data?: Record<string, unknown>) => {
    const win = window();
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) throw new Error('Untrusted request.');
    const form = data ?? {};
    if (action === 'bootstrap' || action === 'login') {
      const pathName = action === 'bootstrap' ? '/api/admin/bootstrap' : '/api/admin/login';
      const result = await callApi(pathName, { method: 'POST', body: form, session: false });
      if (!result.ok) throw new Error(messageFrom(result.body));
      rememberSession(result.cookie, result.body);
      if (typeof form.password === 'string') {
        const control = getHostControl();
        await control?.setHostVerifier(createVerifier(form.password));
      }
    } else if (action === 'logout') {
      if (getHostControl()?.controller.fastApiReady && signedIn()) await callApi('/api/admin/logout', { method: 'POST', body: {} }).catch(() => undefined);
      session = null;
    } else if (action === 'service') {
      await enqueueOrRun(serviceName(form.service), serviceAction(form.serviceAction), form.confirm, typeof form.password === 'string' ? form.password : '');
    } else if (action === 'saveDatabase') await saveDatabase(form);
    else if (action === 'testDatabase') await testDatabase(form);
    else if (action === 'backup') await authorizedPost('/api/admin/backups', 'backup', form.confirm, { confirm: form.confirm });
    else if (action === 'restore') await authorizedPost(`/api/admin/backups/${String(form.id)}/restore`, 'restore', form.confirm, { confirm: form.confirm }, String(form.id ?? ''));
    else if (action === 'schedule') await authorizedPost('/api/admin/backups/schedule', 'save', form.confirm, form, '', 'PUT');
    else if (action === 'saveEmployee') await saveEmployee(form);
    else if (action === 'revokeEmployee') await authorizedPost(`/api/admin/employees/${Number(form.id)}/revoke`, 'revoke', form.confirm, { confirm: form.confirm });
    else if (action === 'reinstateEmployee') await authorizedPost(`/api/admin/employees/${Number(form.id)}/reinstate`, 'restoreAccess', form.confirm, { confirm: form.confirm });
    else if (action === 'revokeSession') await authorizedPost(`/api/admin/sessions/${Number(form.id)}/revoke`, 'revoke', form.confirm, { confirm: form.confirm });
    else if (action !== 'status') throw new Error('Unsupported action.');
    return view();
  });

  async function authorizedPost(pathname: string, phrase: string, confirm: unknown, body: unknown, backupId = '', method = 'POST') {
    if (!signedIn()) throw new Error('Sign in as an administrator.');
    const expected = expectedConfirm(phrase, backupId);
    if (!expected || !confirmMatches(phrase, confirm, backupId)) throw new Error(`Type ${expected ?? 'the confirmation'} to confirm this action.`);
    const control = getHostControl();
    if (!control?.controller.fastApiReady) throw new Error('Start the website server before continuing.');
    const result = await callApi(pathname, { method, body });
    if (!result.ok) throw new Error(messageFrom(result.body));
  }

  async function saveEmployee(form: Record<string, unknown>) {
    const creating = form.id === undefined || form.id === null || form.id === '';
    await authorizedPost(creating ? '/api/admin/employees' : `/api/admin/employees/${Number(form.id)}`, creating ? 'create' : 'save', form.confirm, {
      email: form.email,
      displayName: form.displayName,
      role: form.role,
      permissions: form.permissions,
      password: form.password || undefined,
      confirm: form.confirm
    }, '', creating ? 'POST' : 'PATCH');
  }

  async function testDatabase(form: Record<string, unknown>) {
    if (!signedIn()) throw new Error('Sign in as an administrator.');
    const control = getHostControl();
    if (!control) throw new Error('Administration is not ready.');
    const mode = form.mode === 'remote' ? 'remote' : 'local';
    const url = form.current === true ? (control.databaseUrl().trim() || fallbackLocalUrl(control)) : buildDatabaseUrl({
      mode,
      host: String(form.host ?? ''),
      port: Number(form.port ?? 5432),
      database: String(form.database ?? ''),
      user: String(form.user ?? ''),
      password: String(form.password ?? ''),
      sslMode: String(form.sslMode ?? 'require')
    });
    if (!url) throw new Error('The database connection settings are incomplete.');
    const accepted = await testConnection(control.python(), control.webRoot(), url);
    if (!accepted) throw new Error('The database did not accept that connection.');
    if (control.controller.fastApiReady) {
      await callApi('/api/admin/database/test', { method: 'POST', body: form.current === true ? {} : { mode, host: form.host, port: form.port, database: form.database, user: form.user, password: form.password, sslMode: form.sslMode } }).catch(() => undefined);
    }
  }

  async function auditLocal(line: string) {
    const control = getHostControl();
    if (!control) return;
    const clean = redactSecrets(line, [control.databaseUrl(), control.hostVerifier()]);
    await appendFile(path.join(control.directory, 'audit-local.log'), `${new Date().toISOString()} ${clean}\n`).catch(() => undefined);
    note(clean);
  }
}

function serviceName(value: unknown): ServiceName {
  if (value === 'postgres' || value === 'fastapi' || value === 'tunnel') return value;
  throw new Error('That service is not available.');
}

function serviceAction(value: unknown): ServiceAction {
  if (value === 'start' || value === 'stop' || value === 'restart') return value;
  throw new Error('That service action is not available.');
}

function messageFrom(body: unknown) {
  if (body && typeof body === 'object' && 'error' in body && typeof body.error === 'string') return body.error;
  return 'The administration service could not complete that request.';
}

async function postgresStatus(composeFile: string): Promise<ServiceSnapshot> {
  if (!composeFile) return { name: 'postgres', status: 'stopped', detail: 'Docker Compose file was not found.' };
  try {
    const output = await capture('docker', ['compose', '-f', composeFile, 'ps', '--status', 'running', '--services']);
    const running = output.split(/\r?\n/).includes('postgres');
    return { name: 'postgres', status: running ? 'running' : 'stopped', detail: running ? 'Local PostgreSQL container is running.' : 'Local PostgreSQL container is stopped.' };
  } catch {
    return { name: 'postgres', status: 'error', detail: 'Docker was not available to check the local database.' };
  }
}

function capture(command: string, args: string[]) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout?.on('data', chunk => { output += String(chunk); });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve(output) : reject(new Error('command failed')));
  });
}

function fallbackLocalUrl(control: { localDatabasePassword: string } | null | undefined) {
  return localDatabaseUrl(control?.localDatabasePassword ?? '') ?? '';
}

function runProcess(command: string, args: string[], secrets: string[], env: NodeJS.ProcessEnv = process.env) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const note = (chunk: unknown) => redactSecrets(String(chunk), secrets);
    child.stdout?.on('data', note);
    child.stderr?.on('data', note);
    child.on('error', () => reject(new Error('The service command could not be started.')));
    child.on('exit', code => code === 0 ? resolve() : reject(new Error('The service command failed.')));
  });
}

function testConnection(python: string, cwd: string, databaseUrl: string) {
  const script = 'import os, psycopg\npsycopg.connect(os.environ["DATABASE_URL"], connect_timeout=5).execute("select 1")\n';
  return new Promise<boolean>(resolve => {
    const child = spawn(python, ['-c', script], {
      cwd,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      windowsHide: true,
      stdio: 'ignore'
    });
    child.on('error', () => resolve(false));
    child.on('exit', code => resolve(code === 0));
  });
}
