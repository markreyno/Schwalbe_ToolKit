import { FormEvent, useEffect, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, Package } from 'lucide-react';
import { loadApiBase, loadSession, normalizeBase, request, saveApiBase, saveSession } from './api';
import { Banners, useAction } from './feedback';
import { CountPanel } from './CountPanel';
import { OfficePanel } from './OfficePanel';
import { ScanPanel } from './ScanPanel';
import type { InventoryUser, Role, Session } from './types';

type FloorTab = 'scan' | 'count';
type OfficeTab = 'products' | 'lists' | 'review' | 'audit' | 'people';
type Tab = FloorTab | OfficeTab;

const OFFICE_TABS: [OfficeTab, string][] = [
  ['products', 'Products'],
  ['lists', 'Lists'],
  ['review', 'Review'],
  ['audit', 'Audit'],
  ['people', 'People'],
];

const FLOOR_TABS: [FloorTab, string][] = [
  ['scan', 'Scan'],
  ['count', 'Count'],
];

function inventoryTabs(role: Role): [Tab, string][] {
  return role === 'admin' ? OFFICE_TABS : FLOOR_TABS;
}

function defaultTab(role: Role): Tab {
  return role === 'admin' ? 'products' : 'scan';
}

export function InventoryPage() {
  const [apiBase, setApiBase] = useState(loadApiBase);
  const [session, setSession] = useState<Session | null>(loadSession);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [tab, setTab] = useState<Tab>(() => defaultTab(loadSession()?.user.role ?? 'employee'));
  const { error, notice, setNotice, busy, run } = useAction(() => {
    saveSession(null);
    setSession(null);
  });

  useEffect(() => {
    const saved = loadSession();
    if (!saved) return;
    void request<InventoryUser>(saved, '/api/auth/me')
      .then(user => {
        const next = { ...saved, user };
        setSession(next);
        setTab(defaultTab(user.role));
      })
      .catch(() => {
        saveSession(null);
        setSession(null);
      });
  }, []);

  function connect(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const base = normalizeBase(apiBase);
      await request({ apiBase: base }, '/api/health');
      saveApiBase(base);
      setApiBase(base);
      setNotice('Connected to the inventory server.');
    });
  }

  function login(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const base = normalizeBase(apiBase);
      const result = await request<{ token: string; user: InventoryUser }>(
        { apiBase: base },
        '/api/auth/login',
        { method: 'POST', json: { username, password } },
      );
      const next = { apiBase: base, token: result.token, user: result.user };
      saveApiBase(base);
      saveSession(next);
      setSession(next);
      setPassword('');
      setTab(defaultTab(result.user.role));
      setNotice(`Signed in as ${result.user.display_name}.`);
    });
  }

  function signOut() {
    saveSession(null);
    setSession(null);
    setNotice('');
  }

  const isAdmin = session?.user.role === 'admin';
  const tabs = session ? inventoryTabs(session.user.role) : [];

  return (
    <>
      <Link className="back-link" to="/">
        <ArrowLeft size={17} /> All tools
      </Link>
      <header className="counter-heading">
        <div className="tool-icon">
          <Package size={29} />
        </div>
        <div>
          <p className="eyebrow">SHIPPING & WAREHOUSE</p>
          <h1>Inventory Management</h1>
        </div>
        <span className="badge green">Shared database</span>
      </header>
      <p className="subtitle">
        {isAdmin
          ? 'Import AP+ stock, manage products and count lists, and review team work — same administrator tools as the website.'
          : 'Scan locations and enter team counts. The desktop tool and website stay in step on the shared database.'}
      </p>
      <Banners error={error} notice={notice} />
      {!session && (
        <section className="inv-panel inv-connect">
          <h2>Connect</h2>
          <p className="inv-muted">
            Enter the address of the inventory server. The website hub uses that same address.
          </p>
          <form onSubmit={connect} className="inv-scan">
            <label>
              Server address
              <input value={apiBase} onChange={event => setApiBase(event.target.value)} inputMode="url" required />
            </label>
            <button className="inv-secondary" type="submit" disabled={busy}>
              Test connection
            </button>
          </form>
          <form onSubmit={login}>
            <label>
              Username
              <input value={username} onChange={event => setUsername(event.target.value)} autoComplete="username" required />
            </label>
            <label>
              Password
              <input
                value={password}
                onChange={event => setPassword(event.target.value)}
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
            <button className="inv-primary" type="submit" disabled={busy}>
              Sign in
            </button>
          </form>
        </section>
      )}
      {session && (
        <>
          <div className="inv-session">
            <span>
              {session.user.display_name} · {isAdmin ? 'Administrator' : 'Employee'}
            </span>
            <span className="inv-muted">{session.apiBase}</span>
            <button type="button" className="inv-link" onClick={signOut}>
              Sign out
            </button>
          </div>
          <div className="inv-tabs" role="tablist" aria-label="Inventory sections">
            {tabs.map(([id, label]) => (
              <button
                type="button"
                key={id}
                role="tab"
                aria-selected={tab === id}
                className={tab === id ? 'selected' : ''}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
          {!isAdmin && tab === 'scan' && <ScanPanel session={session} onUnauthorized={signOut} />}
          {!isAdmin && tab === 'count' && <CountPanel session={session} onUnauthorized={signOut} />}
          {isAdmin && (OFFICE_TABS.map(([id]) => id) as OfficeTab[]).includes(tab as OfficeTab) && (
            <OfficePanel session={session} section={tab as OfficeTab} onUnauthorized={signOut} />
          )}
        </>
      )}
    </>
  );
}
