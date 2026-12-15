import { FormEvent, useEffect, useMemo, useState } from 'react';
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

function hubUser(profile: SessionProfile): InventoryUser {
  return {
    id: profile.email,
    username: profile.email,
    display_name: displayName(profile.email),
    role: profile.role,
    active: true,
  };
}

function safeBase(value: string) {
  try {
    return normalizeBase(value || loadApiBase());
  } catch {
    return loadApiBase();
  }
}

export function InventoryPage() {
  const hub = useQuery({ queryKey: ['session'], queryFn: () => api<SessionProfile>('/api/session'), retry: false });
  const [apiBase, setApiBase] = useState(loadApiBase);
  const [serverReady, setServerReady] = useState(false);
  const [tab, setTab] = useState<Tab>('scan');
  const { error, notice, setNotice, busy, run } = useAction(() => {
    setServerReady(false);
  });

  const session = useMemo<Session | null>(() => {
    if (!hub.data) return null;
    return {
      apiBase: safeBase(apiBase),
      // Website hub session is the inventory identity — no second username/password.
      token: `hub:${hub.data.email}`,
      user: hubUser(hub.data),
    };
  }, [hub.data, apiBase]);

  useEffect(() => {
    if (!session) {
      saveSession(null);
      return;
    }
    saveApiBase(session.apiBase);
    saveSession(session);
  }, [session]);

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    void request<{ ok?: boolean }>({ apiBase: session.apiBase }, '/api/health')
      .then(() => {
        if (!cancelled) {
          setServerReady(true);
          setNotice('');
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setServerReady(false);
          if (err instanceof InventoryError && err.status === 0) {
            setNotice('Inventory server is not reachable yet. You are still signed in with your website account.');
          }
        }
      });
    return () => {
      cancelled = true;
    };
  }, [session?.apiBase, setNotice]);

  function saveServerAddress(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const base = normalizeBase(apiBase);
      await request({ apiBase: base }, '/api/health');
      saveApiBase(base);
      setApiBase(base);
      setServerReady(true);
      setNotice('Connected to the inventory server.');
    });
  }

  if (hub.isPending) return <p className="status-line" role="status">Checking sign-in…</p>;
  if (!hub.data || !session) {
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

  const tabs: [Tab, string][] = [['scan', 'Scan'], ['count', 'Count']];
  if (session.user.role === 'admin') tabs.push(['products', 'Products'], ['lists', 'Lists'], ['review', 'Review'], ['audit', 'Audit'], ['people', 'People']);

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
        Racks, open stock, AP+ imports, and team counts. You are already signed in as {session.user.display_name} — no second inventory login.
      </p>
      <Banners error={error} notice={notice} />
      {!serverReady && (
        <section className="inv-panel inv-connect">
          <h2>Inventory server</h2>
          <p className="inv-muted">
            Your website account is ready. Enter the inventory server address so scan and count can reach the shared database.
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
      <div className="inv-session">
        <span>
          {session.user.display_name} · {session.user.role === 'admin' ? 'Administrator' : 'Employee'}
        </span>
        <span className="inv-muted">{session.apiBase}</span>
      </div>
      {serverReady && (
        <>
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
          {tab === 'scan' && <ScanPanel session={session} onUnauthorized={() => setServerReady(false)} />}
          {tab === 'count' && <CountPanel session={session} onUnauthorized={() => setServerReady(false)} />}
          {session.user.role === 'admin' && tab !== 'scan' && tab !== 'count' && (
            <OfficePanel session={session} section={tab} onUnauthorized={() => setServerReady(false)} />
          )}
        </>
      )}
    </>
  );
}
