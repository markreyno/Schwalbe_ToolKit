import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../api';
import type { AccessIdentity } from '../types';

const permissions = ['services.control', 'services.logs', 'database.configure', 'database.backup', 'database.restore', 'database.monitor', 'remote.control', 'employees.manage', 'sessions.manage', 'audit.read'];

type Profile = { email: string; role: string; permissions: string[] };
type Employee = { id: number; email: string; displayName: string; role: 'admin' | 'employee'; permissions: string[]; revoked: boolean };
type Session = { id: number; email: string; source: string; clientIp: string };
type Audit = { id: number; createdAt: string; actorEmail: string; action: string; target: string };
type Backup = { id: string; bytes: number; verified: boolean };
type Service = { name: string; status: string; detail: string };

export function AdminPage() {
  const queryClient = useQueryClient();
  const profile = useQuery({ queryKey: ['admin-me'], queryFn: () => api<Profile>('/api/admin/me'), retry: false });
  const identity = useQuery({ queryKey: ['access'], queryFn: () => api<AccessIdentity>('/api/access/me'), retry: false });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [prompt, setPrompt] = useState<{ phrase: string; message: string; run: (confirm: string) => Promise<void> } | null>(null);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await task();
      await queryClient.invalidateQueries({ predicate: query => String(query.queryKey[0]).startsWith('admin') });
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'Administration could not complete that request.');
    } finally {
      setBusy(false);
    }
  }

  function ask(phrase: string, message: string, task: (confirm: string) => Promise<void>) {
    setPrompt({ phrase, message, run: async confirm => { setPrompt(null); await run(() => task(confirm)); } });
  }

  if (profile.isPending) return <p>Checking administrator access…</p>;
  if (!profile.isSuccess || !profile.data) {
    const knownEmployee = identity.data?.authenticated && identity.data.role !== 'admin';
    if (knownEmployee || (profile.error instanceof ApiError && profile.error.status === 403)) {
      return <section className="admin-panel"><h1>Administration</h1><p>This section is for administrators. Your account does not have an administration permission.</p></section>;
    }
    return <section className="admin-panel">
      <h1>Administration</h1>
      <p>Sign in with an administrator account. Employees without an assigned administration permission cannot open this section.</p>
      {error && <p className="error-panel" role="alert">{error}</p>}
      <form onSubmit={event => { event.preventDefault(); void run(() => api('/api/admin/login', { method: 'POST', body: JSON.stringify({ email, password }) })); }}>
        <label>Email<input value={email} onChange={event => setEmail(event.target.value)} autoComplete="username" /></label>
        <label>Password<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" /></label>
        <button type="submit" disabled={busy}>Sign in</button>
      </form>
      {prompt && <Confirm prompt={prompt} onCancel={() => setPrompt(null)} />}
    </section>;
  }

  const allowed = (permission: string) => profile.data?.permissions.includes(permission) ?? false;
  return <section className="admin-panel">
    <header className="page-heading"><div><p className="eyebrow">ADMINISTRATORS ONLY</p><h1>Administration</h1><p>Signed in as {profile.data.email}. Database passwords and the tunnel token are not shown here.</p></div></header>
    {error && <p className="error-panel" role="alert">{error}</p>}
    {prompt && <Confirm prompt={prompt} onCancel={() => setPrompt(null)} />}
    <Services allowed={allowed} ask={ask} busy={busy} />
    {allowed('database.monitor') && <DatabasePanel allowed={allowed} ask={ask} busy={busy} />}
    {allowed('database.backup') && <BackupPanel allowed={allowed} ask={ask} busy={busy} />}
    {allowed('employees.manage') && <EmployeePanel ask={ask} busy={busy} />}
    {allowed('sessions.manage') && <SessionPanel ask={ask} />}
    {allowed('audit.read') && <AuditPanel />}
    {allowed('services.logs') && <LogPanel />}
    <button type="button" onClick={() => void run(async () => { await api('/api/admin/logout', { method: 'POST' }); await queryClient.resetQueries({ queryKey: ['admin-me'] }); })}>Sign out</button>
  </section>;
}

function Services({ allowed, ask, busy }: { allowed: (permission: string) => boolean; ask: Ask; busy: boolean }) {
  const board = useQuery({ queryKey: ['admin-services'], queryFn: () => api<{ services: Service[] }>('/api/admin/services'), enabled: allowed('services.control') || allowed('remote.control') || allowed('services.logs'), retry: false });
  if (!board.data) return null;
  const services = ['postgres', 'fastapi', 'tunnel'].map(name => board.data?.services.find(service => service.name === name) ?? { name, status: 'not reported', detail: 'The host computer has not reported this service yet.' });
  return <div className="admin-block"><h2>Services</h2>{services.map(service => <article key={service.name}><strong>{service.name}</strong> <span>{service.status}</span><p>{service.detail}</p>{(service.name === 'tunnel' ? allowed('remote.control') : allowed('services.control')) && <div className="admin-actions">{(['start', 'stop', 'restart'] as const).map(action => <button key={action} type="button" disabled={busy} onClick={() => ask(action === 'start' ? 'START' : action === 'stop' ? 'STOP' : 'RESTART', `${action} ${service.name}.`, async confirm => { await api(`/api/admin/services/${service.name}/${action}`, { method: 'POST', body: JSON.stringify({ confirm }) }); })}>{action}</button>)}</div>}</article>)}</div>;
}

function DatabasePanel({ allowed, ask, busy }: { allowed: (permission: string) => boolean; ask: Ask; busy: boolean }) {
  const current = useQuery({ queryKey: ['admin-database'], queryFn: () => api<{ mode: string; host: string; port: number; name: string; user: string; sslMode: string; passwordConfigured: boolean }>('/api/admin/database'), retry: false });
  const storage = useQuery({ queryKey: ['admin-storage'], queryFn: () => api<{ databaseBytes: number; tables: { name: string; bytes: number }[] }>('/api/admin/storage'), retry: false });
  const [mode, setMode] = useState<'local' | 'remote'>('local');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('5432');
  const [database, setDatabase] = useState('schwalbe_toolkit');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [sslMode, setSslMode] = useState('require');
  const [notice, setNotice] = useState('');
  async function probe(body: Record<string, unknown>) {
    setNotice('');
    try {
      const result = await api<{ ok: boolean; message: string }>('/api/admin/database/test', { method: 'POST', body: JSON.stringify(body) });
      setNotice(result.message);
    } catch (reason) {
      setNotice(reason instanceof ApiError ? reason.message : 'The database connection test failed.');
    }
  }
  return <div className="admin-block"><h2>Database</h2>{current.data && <p>{current.data.mode} · {current.data.host} · {current.data.name} · password {current.data.passwordConfigured ? 'stored' : 'not stored'}</p>}{storage.data && <p>Storage {storage.data.databaseBytes} bytes across {storage.data.tables.length} tables.</p>}{notice && <p role="status">{notice}</p>}{allowed('database.configure') && <form onSubmit={event => { event.preventDefault(); ask('MIGRATE', 'Save the database connection. The password is stored on the host computer and is not shown again.', async confirm => { await api('/api/admin/database', { method: 'POST', body: JSON.stringify({ mode, host, port: Number(port), database, user, password, sslMode, confirm }) }); setPassword(''); }); }}><label>Hosting<select value={mode} onChange={event => setMode(event.target.value === 'remote' ? 'remote' : 'local')}><option value="local">Local Docker</option><option value="remote">Dedicated server</option></select></label>{mode === 'remote' && <><label>Server<input value={host} onChange={event => setHost(event.target.value)} /></label><label>Port<input value={port} onChange={event => setPort(event.target.value)} /></label><label>Database<input value={database} onChange={event => setDatabase(event.target.value)} /></label><label>User<input value={user} onChange={event => setUser(event.target.value)} /></label><label>Password<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" /></label><label>TLS<select value={sslMode} onChange={event => setSslMode(event.target.value)}><option value="require">Require</option><option value="verify-full">Verify full</option><option value="disable">Disable</option></select></label></>}<button type="button" disabled={busy} onClick={() => void probe(mode === 'local' ? {} : { mode, host, port: Number(port), database, user, password, sslMode })}>Test connection</button><button type="submit" disabled={busy}>Save connection</button></form>}<button type="button" disabled={busy} onClick={() => void probe({})}>Test current connection</button></div>;
}

function BackupPanel({ allowed, ask, busy }: { allowed: (permission: string) => boolean; ask: Ask; busy: boolean }) {
  const data = useQuery({ queryKey: ['admin-backups'], queryFn: () => api<{ backups: Backup[]; schedule: { enabled: boolean; hour: number; minute: number; retentionCount: number } }>('/api/admin/backups'), retry: false });
  const [enabled, setEnabled] = useState(false);
  const [hour, setHour] = useState(2);
  const [minute, setMinute] = useState(0);
  const [retentionCount, setRetentionCount] = useState(14);
  return <div className="admin-block"><h2>Backups</h2><button type="button" disabled={busy} onClick={() => ask('BACKUP', 'Create a backup now.', async confirm => { await api('/api/admin/backups', { method: 'POST', body: JSON.stringify({ confirm }) }); })}>Create backup</button><form onSubmit={event => { event.preventDefault(); ask('SAVE', 'Save the backup schedule.', async confirm => { await api('/api/admin/backups/schedule', { method: 'PUT', body: JSON.stringify({ enabled, hour, minute, retentionCount, confirm }) }); }); }}><label><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} /> Daily backup</label><label>Hour<input type="number" min={0} max={23} value={hour} onChange={event => setHour(Number(event.target.value))} /></label><label>Minute<input type="number" min={0} max={59} value={minute} onChange={event => setMinute(Number(event.target.value))} /></label><label>Copies<input type="number" min={1} max={90} value={retentionCount} onChange={event => setRetentionCount(Number(event.target.value))} /></label><button type="submit" disabled={busy}>Save schedule</button></form><ul>{data.data?.backups.map(backup => <li key={backup.id}>{backup.id} · {backup.bytes} bytes · {backup.verified ? 'verified' : 'not verified'}{allowed('database.restore') && <button type="button" disabled={!backup.verified || busy} onClick={() => ask(backup.id, `Restore ${backup.id}.`, async confirm => { await api(`/api/admin/backups/${backup.id}/restore`, { method: 'POST', body: JSON.stringify({ confirm }) }); })}>Restore</button>}</li>)}</ul>{data.data && <p>Schedule {data.data.schedule.enabled ? 'on' : 'off'} at {data.data.schedule.hour}:{String(data.data.schedule.minute).padStart(2, '0')}.</p>}</div>;
}

function EmployeePanel({ ask, busy }: { ask: Ask; busy: boolean }) {
  const data = useQuery({ queryKey: ['admin-employees'], queryFn: () => api<Employee[]>('/api/admin/employees'), retry: false });
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<'admin' | 'employee'>('employee');
  const [chosen, setChosen] = useState<string[]>([]);
  const [password, setPassword] = useState('');
  return <div className="admin-block"><h2>Employees</h2><form onSubmit={event => { event.preventDefault(); ask('CREATE', 'Create this employee.', async confirm => { await api('/api/admin/employees', { method: 'POST', body: JSON.stringify({ email, displayName, role, permissions: role === 'admin' ? [] : chosen, password: password || undefined, confirm }) }); setPassword(''); }); }}><label>Email<input value={email} onChange={event => setEmail(event.target.value)} /></label><label>Name<input value={displayName} onChange={event => setDisplayName(event.target.value)} /></label><label>Role<select value={role} onChange={event => setRole(event.target.value === 'admin' ? 'admin' : 'employee')}><option value="employee">Employee</option><option value="admin">Administrator</option></select></label>{role === 'employee' && permissions.map(permission => <label key={permission}><input type="checkbox" checked={chosen.includes(permission)} onChange={event => setChosen(current => event.target.checked ? [...current, permission] : current.filter(item => item !== permission))} /> {permission}</label>)}<label>Password<input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" /></label><button type="submit" disabled={busy}>Create employee</button></form><ul>{data.data?.map(employee => <li key={employee.id}>{employee.displayName} · {employee.email} · {employee.role}{employee.revoked ? ' · revoked' : ''}{employee.revoked ? <button type="button" onClick={() => ask('RESTORE', `Restore ${employee.email}.`, async confirm => { await api(`/api/admin/employees/${employee.id}/reinstate`, { method: 'POST', body: JSON.stringify({ confirm }) }); })}>Restore access</button> : <button type="button" onClick={() => ask('REVOKE', `Revoke ${employee.email}.`, async confirm => { await api(`/api/admin/employees/${employee.id}/revoke`, { method: 'POST', body: JSON.stringify({ confirm }) }); })}>Revoke</button>}</li>)}</ul></div>;
}

function SessionPanel({ ask }: { ask: Ask }) {
  const data = useQuery({ queryKey: ['admin-sessions'], queryFn: () => api<Session[]>('/api/admin/sessions'), retry: false });
  return <div className="admin-block"><h2>Active sessions</h2><ul>{data.data?.map(item => <li key={item.id}>{item.email} · {item.source} · {item.clientIp || 'local'}<button type="button" onClick={() => ask('REVOKE', `Revoke the session for ${item.email}.`, async confirm => { await api(`/api/admin/sessions/${item.id}/revoke`, { method: 'POST', body: JSON.stringify({ confirm }) }); })}>Revoke</button></li>)}</ul></div>;
}

function AuditPanel() {
  const data = useQuery({ queryKey: ['admin-audit'], queryFn: () => api<Audit[]>('/api/admin/audit'), retry: false });
  return <div className="admin-block"><h2>Audit log</h2><ul>{data.data?.map(event => <li key={event.id}>{event.createdAt} · {event.actorEmail} · {event.action} · {event.target}</li>)}</ul></div>;
}

function LogPanel() {
  const data = useQuery({ queryKey: ['admin-logs'], queryFn: () => api<{ logTail: string }>('/api/admin/logs'), retry: false });
  return <div className="admin-block"><h2>Service logs</h2><pre>{data.data?.logTail || 'No log lines yet.'}</pre></div>;
}

type Ask = (phrase: string, message: string, task: (confirm: string) => Promise<void>) => void;

function Confirm({ prompt, onCancel }: { prompt: { phrase: string; message: string; run: (confirm: string) => Promise<void> }; onCancel: () => void }) {
  const [typed, setTyped] = useState('');
  return <form className="admin-confirm" role="dialog" aria-modal="true" onSubmit={event => { event.preventDefault(); if (typed === prompt.phrase) void prompt.run(typed); }}>
    <h2>Confirm this action</h2>
    <p>{prompt.message}</p>
    <label>Type {prompt.phrase}<input value={typed} onChange={event => setTyped(event.target.value)} autoFocus /></label>
    <button type="button" onClick={onCancel}>Cancel</button>
    <button type="submit" disabled={typed !== prompt.phrase}>Continue</button>
  </form>;
}
