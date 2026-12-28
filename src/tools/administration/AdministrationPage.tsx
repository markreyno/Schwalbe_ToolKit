import { useEffect, useRef, useState } from 'react';
import { AutomaticStartup } from './AutomaticStartup';
import { ServerSetup } from './ServerSetup';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, Database, Shield } from 'lucide-react';
import { adminPermissions, type AdminView } from '../../../shared/admin';

const empty: AdminView = {
  signedIn: false, email: '', role: '', permissions: [], needsBootstrap: false, services: [],
  database: { mode: 'local', host: '127.0.0.1', port: 5432, name: 'schwalbe_toolkit', user: 'schwalbe', sslMode: 'disable', passwordConfigured: true },
  remoteEnabled: false, remoteStatus: 'off', storage: null, backups: [],
  schedule: { enabled: false, hour: 2, minute: 0, retentionCount: 14 },
  employees: [], sessions: [], audit: [], logTail: ''
};

type Prompt = { action: string; message: string; phrase: string; run: (confirm: string) => Promise<void> };

export function AdministrationPage() {
  const [view, setView] = useState<AdminView>(empty);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [mode, setMode] = useState<'local' | 'remote'>('local');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('5432');
  const [database, setDatabase] = useState('schwalbe_toolkit');
  const [user, setUser] = useState('');
  const [dbPassword, setDbPassword] = useState('');
  const [sslMode, setSslMode] = useState('require');
  const [employeeEmail, setEmployeeEmail] = useState('');
  const [employeeName, setEmployeeName] = useState('');
  const [selectedRole, setEmployeeRole] = useState<'admin' | 'employee'>('employee');
  const employeeRole = view.needsBootstrap ? 'admin' : selectedRole;
  const [employeePassword, setEmployeePassword] = useState('');
  const [employeePermissions, setEmployeePermissions] = useState<string[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [schedule, setSchedule] = useState(empty.schedule);

  const revision = useRef(0);
  const initialized = useRef(false);
  useEffect(() => {
    if (busy) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const version = revision.current;
      try {
        const next = await window.toolkit.admin('status');
        if (active && version === revision.current) {
          if (next.signedIn && !initialized.current) show(next);
          else setView(next);
        }
      } catch (reason) { if (active) fail(reason); }
      finally { if (active) timer = setTimeout(refresh, 5000); }
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [busy]);

  function show(next: AdminView) {
    initialized.current = next.signedIn;
    setView(next);
    setSchedule(next.schedule);
    if (next.database.mode === 'remote') {
      setMode('remote');
      setHost(next.database.host);
      setPort(String(next.database.port));
      setDatabase(next.database.name);
      setUser(next.database.user);
      setSslMode(next.database.sslMode);
    }
  }

  function fail(reason: unknown) {
    setError(reason instanceof Error ? reason.message : 'Administration could not complete that request.');
  }

  async function run(task: () => Promise<AdminView>) {
    revision.current++;
    setBusy(true);
    setError('');
    try { show(await task()); }
    catch (reason) { fail(reason); }
    finally { setBusy(false); }
  }

  function ask(action: string, phrase: string, message: string, task: (confirm: string) => Promise<AdminView>) {
    setPrompt({
      action, phrase, message, run: async confirm => {
        setPrompt(null);
        await run(() => task(confirm));
      }
    });
  }

  function clearEmployee() {
    setEditing(null);
    setEmployeeEmail('');
    setEmployeeName('');
    setEmployeePassword('');
    setEmployeeRole('employee');
    setEmployeePermissions([]);
  }
  function started(name: string) {
    return view.services.some(service => service.name === name && ['running', 'starting'].includes(service.status));
  }
  const allowed = (permission: string) => view.permissions.includes(permission);

  return <div className="remote-access">
    <Link to="/" className="back-link"><ArrowLeft size={16}/> All tools</Link>
    <header className="page-heading">
      <div>
        <p className="eyebrow">ADMINISTRATORS ONLY</p>
        <h1>Administration</h1>
        <p className="subtitle">Configure the database, website server, and Cloudflare Tunnel. Standard employees do not see credentials or this section on the website.</p>
      </div>
      <div className={`remote-status ${view.signedIn ? 'connected' : ''}`}><Shield size={16} /> {view.signedIn ? 'Desktop administrator' : 'Connecting to services'}</div>
    </header>
    {error && <div className="error-panel" role="alert">{error}</div>}
    {prompt && <ConfirmDialog prompt={prompt} busy={busy} onCancel={() => setPrompt(null)} />}
    <AutomaticStartup />
    <ServerSetup refresh={() => void run(() => window.toolkit.admin('status'))} />
    {!view.signedIn && <section className="water-panel">
      <h2>Website service</h2>
      <p className="remote-note">Start the database and website service to manage employees and backups on this computer.</p>
      <div className="remote-actions">
        <button type="button" disabled={busy || started('postgres')} onClick={() => ask('start-postgres', 'START', 'Start the local PostgreSQL container.', confirm => window.toolkit.admin('service', { service: 'postgres', serviceAction: 'start', confirm }))}>Start database</button>
        <button type="button" disabled={busy || started('fastapi')} onClick={() => ask('start-api', 'START', 'Start the website server on this computer.', confirm => window.toolkit.admin('service', { service: 'fastapi', serviceAction: 'start', confirm }))}>Start website server</button>
      </div>
    </section>}
    <section className="water-panel">
      <div className="water-panel-heading"><h2><Database size={18} /> Services</h2><span>{view.remoteStatus}</span></div>
      <div className="admin-services">
        {view.services.map(service => <article key={service.name}>
          <strong>{service.name === 'fastapi' ? 'Website server' : service.name === 'postgres' ? 'PostgreSQL' : 'Cloudflare Tunnel'}</strong>
          <span>{service.status}</span>
          <p>{service.detail}</p>
          {view.signedIn && <div className="remote-actions">
            {(['start', 'stop', 'restart'] as const).map(action => <button key={action} type="button" disabled={busy || service.status === 'starting' || (action === 'start' && service.status === 'running') || (action !== 'start' && service.status === 'stopped') || !allowed(service.name === 'tunnel' ? 'remote.control' : 'services.control')} onClick={() => ask(`${service.name}-${action}`, action === 'start' ? 'START' : action === 'stop' ? 'STOP' : 'RESTART', `${action} ${service.name}.`, confirm => window.toolkit.admin('service', { service: service.name, serviceAction: action, confirm }))}>{action}</button>)}
          </div>}
        </article>)}
      </div>
      {view.signedIn && allowed('remote.control') && <p className="remote-note">Turning the tunnel off uses the saved Cloudflare settings and stops remote website access. Turning it on still requires the tested Access setup on the Remote access page.</p>}
    </section>
      {(!view.signedIn || allowed('employees.manage')) && <section className="water-panel">
        <h2>Employees</h2>
        {!view.signedIn && <p className="remote-note">Account creation will be available when the website connects. Start the website server above.</p>}
        {view.needsBootstrap && <p className="remote-note">Create an administrator with a password of at least 12 characters for your first browser sign-in.</p>}<p>One account gives access to the website and Inventory. Administrators can manage products and lists.</p>
        <form className="water-form" onSubmit={event => {
          event.preventDefault();
          if (busy || !view.signedIn) return;
          const confirm = editing === null ? 'CREATE' : 'SAVE';
          ask('employee', confirm, editing === null ? (employeeRole === 'admin' ? 'Create this administrator account.' : 'Create this employee account.') : 'Save this account.', async typed => {
            const result = await window.toolkit.admin('saveEmployee', {
              id: editing ?? undefined, email: employeeEmail, displayName: employeeName, role: employeeRole,
              permissions: employeeRole === 'admin' ? [] : employeePermissions, password: employeePassword, confirm: typed
            });
            clearEmployee();
            return result;
          });
        }}>
          <label>Email<input value={employeeEmail} onChange={event => setEmployeeEmail(event.target.value)} /></label>
          <label>Name<input value={employeeName} onChange={event => setEmployeeName(event.target.value)} /></label>
          <label>Role<select disabled={view.needsBootstrap} value={employeeRole} onChange={event => setEmployeeRole(event.target.value === 'admin' ? 'admin' : 'employee')}><option value="employee">Employee</option><option value="admin">Administrator</option></select></label>
          {employeeRole === 'employee' && <fieldset className="admin-permissions"><legend>Permissions</legend>{adminPermissions.map(permission => <label key={permission}><input type="checkbox" checked={employeePermissions.includes(permission)} onChange={event => setEmployeePermissions(current => event.target.checked ? [...current, permission] : current.filter(item => item !== permission))} /> {permission}</label>)}</fieldset>}
          <label>Password<input type="password" required={view.needsBootstrap} minLength={12} value={employeePassword} onChange={event => setEmployeePassword(event.target.value)} placeholder={view.needsBootstrap ? 'At least 12 characters' : editing === null ? 'Optional for Access sign-in' : 'Leave blank to keep the current password'} autoComplete="new-password" /></label>
          <button className="water-primary" type="submit" disabled={busy || !view.signedIn}>{editing === null ? employeeRole === 'admin' ? 'Create administrator' : 'Create employee' : 'Save employee'}</button>
          {editing !== null && <button type="button" onClick={clearEmployee}>Cancel edit</button>}
        </form>
        <ul className="admin-list">{view.employees.map(employee => <li key={employee.id}><span>{employee.displayName} · {employee.email} · {employee.role}{employee.revoked ? ' · revoked' : ''}</span><span className="remote-actions"><button type="button" onClick={() => { setEditing(employee.id); setEmployeeEmail(employee.email); setEmployeeName(employee.displayName); setEmployeeRole(employee.role); setEmployeePermissions(employee.permissions); setEmployeePassword(''); }}>Edit</button>{employee.revoked ? <button type="button" onClick={() => ask('reinstate', 'RESTORE', `Restore access for ${employee.email}.`, confirm => window.toolkit.admin('reinstateEmployee', { id: employee.id, confirm }))}>Restore access</button> : <button type="button" onClick={() => ask('revoke-employee', 'REVOKE', `Revoke access for ${employee.email}.`, confirm => window.toolkit.admin('revokeEmployee', { id: employee.id, confirm }))}>Revoke</button>}</span></li>)}</ul>
      </section>}
    {view.signedIn && <div className="water-stack">
      {allowed('database.configure') && <section className="water-panel">
        <h2>Database hosting</h2>
        <p className="remote-note">Local hosting uses the PostgreSQL Docker container. Remote hosting is for a later move to a dedicated server. The password is write-only.</p>
        <form className="water-form" onSubmit={event => { event.preventDefault(); ask('migrate', 'MIGRATE', 'Replace the database connection used by the website server.', confirm => window.toolkit.admin('saveDatabase', { mode, host, port: Number(port), database, user, password: dbPassword, sslMode, confirm })); }}>
          <label>Hosting<select value={mode} onChange={event => setMode(event.target.value === 'remote' ? 'remote' : 'local')}><option value="local">Local Docker container</option><option value="remote">Dedicated server</option></select></label>
          {mode === 'remote' && <>
            <label>Server<input value={host} onChange={event => setHost(event.target.value)} /></label>
            <label>Port<input value={port} onChange={event => setPort(event.target.value)} /></label>
            <label>Database<input value={database} onChange={event => setDatabase(event.target.value)} /></label>
            <label>User<input value={user} onChange={event => setUser(event.target.value)} /></label>
            <label>Password<input type="password" value={dbPassword} onChange={event => setDbPassword(event.target.value)} autoComplete="new-password" /></label>
            <label>TLS<select value={sslMode} onChange={event => setSslMode(event.target.value)}><option value="require">Require</option><option value="verify-full">Verify full</option><option value="verify-ca">Verify CA</option><option value="disable">Disable</option></select></label>
          </>}
          <div className="remote-actions">
            <button type="button" disabled={busy} onClick={() => void run(() => window.toolkit.admin('testDatabase', mode === 'local' ? { current: true } : { mode, host, port: Number(port), database, user, password: dbPassword, sslMode }))}>Test connection</button>
            <button className="water-primary" type="submit" disabled={busy}>Save connection</button>
          </div>
        </form>
        <p className="remote-note">{view.database.passwordConfigured ? 'A password is stored for this connection and is not shown.' : 'No remote password is stored.'} Current host: {view.database.host || 'local'} · {view.database.name}</p>
      </section>}
      {allowed('database.monitor') && <section className="water-panel">
        <h2>Storage</h2>
        {view.storage ? <p className="remote-note">Database size {formatBytes(view.storage.databaseBytes)}.</p> : <p className="remote-note">Storage appears after the website server can reach PostgreSQL.</p>}
        {view.storage && <ul className="admin-list">{view.storage.tables.map(table => <li key={table.name}><span>{table.name}</span><span>{formatBytes(table.bytes)}</span></li>)}</ul>}
      </section>}
      {allowed('database.backup') && <section className="water-panel">
        <h2>Backups</h2>
        <div className="remote-actions">
          <button className="water-primary" type="button" disabled={busy} onClick={() => ask('backup', 'BACKUP', 'Create a backup of the current database.', confirm => window.toolkit.admin('backup', { confirm }))}>Create backup</button>
        </div>
        <form className="water-form" onSubmit={event => { event.preventDefault(); ask('schedule', 'SAVE', 'Save the automatic backup schedule.', confirm => window.toolkit.admin('schedule', { ...schedule, confirm })); }}>
          <label className="remote-check"><input type="checkbox" checked={schedule.enabled} onChange={event => setSchedule({ ...schedule, enabled: event.target.checked })} /> Run a daily backup</label>
          <label>Hour<input type="number" min={0} max={23} value={schedule.hour} onChange={event => setSchedule({ ...schedule, hour: Number(event.target.value) })} /></label>
          <label>Minute<input type="number" min={0} max={59} value={schedule.minute} onChange={event => setSchedule({ ...schedule, minute: Number(event.target.value) })} /></label>
          <label>Copies to keep<input type="number" min={1} max={90} value={schedule.retentionCount} onChange={event => setSchedule({ ...schedule, retentionCount: Number(event.target.value) })} /></label>
          <button type="submit" disabled={busy}>Save schedule</button>
        </form>
        <ul className="admin-list">{view.backups.map(backup => <li key={backup.id}><span>{backup.id} · {formatBytes(backup.bytes)} · {backup.verified ? 'verified' : 'not verified'}</span>{allowed('database.restore') && <button type="button" disabled={busy || !backup.verified} onClick={() => ask('restore', backup.id, `Restore ${backup.id}. This replaces current database records.`, confirm => window.toolkit.admin('restore', { id: backup.id, confirm }))}>Restore</button>}</li>)}</ul>
      </section>}
      {allowed('sessions.manage') && <section className="water-panel">
        <h2>Active sessions</h2>
        <ul className="admin-list">{view.sessions.map(item => <li key={item.id}><span>{item.email} · {item.source} · {item.clientIp || 'local'}</span><button type="button" onClick={() => ask('revoke-session', 'REVOKE', `Revoke the session for ${item.email}.`, confirm => window.toolkit.admin('revokeSession', { id: item.id, confirm }))}>Revoke</button></li>)}</ul>
      </section>}
      {allowed('audit.read') && <section className="water-panel">
        <h2>Audit log</h2>
        <ul className="admin-list">{view.audit.map(event => <li key={event.id}><span>{event.createdAt} · {event.actorEmail} · {event.action} · {event.target}</span></li>)}</ul>
      </section>}
      {allowed('services.logs') && <section className="water-panel">
        <h2>Service logs</h2>
        <pre className="remote-log">{view.logTail || 'No log lines yet.'}</pre>
      </section>}
    </div>}
  </div>;
}

function ConfirmDialog({ prompt, busy, onCancel }: { prompt: Prompt; busy: boolean; onCancel: () => void }) {
  const [typed, setTyped] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector('input')?.focus();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} className="admin-confirm" aria-labelledby="admin-confirm-title" onCancel={onCancel}>
  <form onSubmit={event => { event.preventDefault(); if (typed === prompt.phrase) void prompt.run(typed); }}>
    <h2 id="admin-confirm-title">Confirm this action</h2>
    <p>{prompt.message}</p>
    <label>Type {prompt.phrase} to continue<input value={typed} onChange={event => setTyped(event.target.value)} autoFocus /></label>
    <div className="remote-actions">
      <button type="button" onClick={onCancel}>Cancel</button>
      <button className="water-primary" type="submit" disabled={busy || typed !== prompt.phrase}>Continue</button>
    </div>
  </form></dialog>;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
