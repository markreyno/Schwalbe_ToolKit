import { FormEvent, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, Package } from 'lucide-react';
import { api } from '../../api';
import { InventoryError, loadApiBase, normalizeBase, request, saveApiBase, saveSession } from './api';
import { Banners, useAction } from './feedback';
import { CountPanel } from './CountPanel';
import { OfficePanel } from './OfficePanel';
import { ScanPanel } from './ScanPanel';
import type { InventoryUser, Session } from './types';
import type { SessionProfile } from '../../types';

type Tab = 'scan' | 'count' | 'products' | 'lists' | 'review' | 'audit' | 'people';

function displayName(email: string) {
  const local = email.split('@')[0] || email;
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ') || email;
}

async function openHubInventorySession(apiBase: string, profile: SessionProfile): Promise<Session> {
  const base = normalizeBase(apiBase);
  await request({ apiBase: base }, '/api/health');
  const result = await request<{ token: string; user: InventoryUser }>(
    { apiBase: base },
    '/api/auth/hub-session',
    {
      method: 'POST',
      json: {
        email: profile.email,
        role: profile.role,
        display_name: displayName(profile.email),
      },
    },
  );
  return { apiBase: base, token: result.token, user: result.user };
}

export function InventoryPage() {
  const hub = useQuery({ queryKey: ['session'], queryFn: () => api<SessionProfile>('/api/session'), retry: false });
  const [apiBase, setApiBase] = useState(loadApiBase);
  const [session, setSession] = useState<Session | null>(null);
  const [tab, setTab] = useState<Tab>('scan');
  const { error, notice, setNotice, busy, run } = useAction(() => {
    saveSession(null);
    setSession(null);
  });

  useEffect(() => {
    if (!hub.data) {
      saveSession(null);
      setSession(null);
      return;
    }
    let cancelled = false;
    void openHubInventorySession(apiBase, hub.data)
      .then(next => {
        if (cancelled) return;
        saveApiBase(next.apiBase);
        saveSession(next);
        setSession(next);
        setNotice('');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        saveSession(null);
        setSession(null);
        if (err instanceof InventoryError && err.status === 0) {
          setNotice('Inventory server is not reachable yet. You are still signed in with your website account.');
        } else if (err instanceof InventoryError) {
          setNotice(err.message);
        } else {
          setNotice('Could not open Inventory with your website session.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [hub.data, apiBase, setNotice]);

  function saveServerAddress(event: FormEvent) {
    event.preventDefault();
    if (!hub.data) return;
    void run(async () => {
      const next = await openHubInventorySession(apiBase, hub.data);
      saveApiBase(next.apiBase);
      setApiBase(next.apiBase);
      saveSession(next);
      setSession(next);
      setNotice('Connected with your website account.');
    });
  }

  if (hub.isPending) return <p className="status-line" role="status">Checking sign-in…</p>;
  if (!hub.data) {
    return (
      <div className="error-panel" role="alert">
        <div>
          <strong>Sign in to open Inventory Management.</strong>
          <p>Use the website sign-in. Inventory uses that same account.</p>
          <Link to="/">Return to the tool hub</Link>
        </div>
      </div>
    );
  }

  const tabs: [Tab, string][] = [
    ['scan', 'Scan'],
    ['count', 'Count'],
  ];
  if (session?.user.role === 'admin') {
    tabs.push(['products', 'Products'], ['lists', 'Lists'], ['review', 'Review'], ['audit', 'Audit'], ['people', 'People']);
  }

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
        <span className="badge green">Signed in</span>
      </header>
      <p className="subtitle">
        Racks, open stock, AP+ imports, and team counts. You are already signed in as {displayName(hub.data.email)} — no
        second inventory login.
      </p>
      <Banners error={error} notice={notice} />
      {!session && (
        <section className="inv-panel inv-connect">
          <h2>Inventory server</h2>
          <p className="inv-muted">
            Your website account is ready. Enter the inventory server address so scan and count can reach the shared
            database.
          </p>
          <form onSubmit={saveServerAddress} className="inv-scan">
            <label>
              Server address
              <input value={apiBase} onChange={event => setApiBase(event.target.value)} inputMode="url" required />
            </label>
            <button className="inv-primary" type="submit" disabled={busy}>
              Connect
            </button>
          </form>
        </section>
      )}
      {session && (
        <>
          <div className="inv-session">
            <span>
              {session.user.display_name} · {session.user.role === 'admin' ? 'Administrator' : 'Employee'}
            </span>
            <span className="inv-muted">{session.apiBase}</span>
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
          {tab === 'scan' && <ScanPanel session={session} onUnauthorized={() => setSession(null)} />}
          {tab === 'count' && <CountPanel session={session} onUnauthorized={() => setSession(null)} />}
          {session.user.role === 'admin' && tab !== 'scan' && tab !== 'count' && (
            <OfficePanel session={session} section={tab} onUnauthorized={() => setSession(null)} />
          )}
        </>
      )}
    </>
  );
}
