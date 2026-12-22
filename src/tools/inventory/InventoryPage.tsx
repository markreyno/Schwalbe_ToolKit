import { useEffect, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, Package } from 'lucide-react';

import { OfficePanel } from './OfficePanel';
import type { Session } from './types';

type OfficeTab = 'products' | 'lists' | 'review' | 'audit' | 'people';

const OFFICE_TABS: [OfficeTab, string][] = [
  ['products', 'Products'],
  ['lists', 'Lists'],
  ['review', 'Review'],
  ['audit', 'Audit'],
  ['people', 'People'],
];

export function InventoryPage() {
  const [session, setSession] = useState<Session | null>(null);
  const [opening, setOpening] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<OfficeTab>('products');

  useEffect(() => {
    let cancelled = false;
    void window.toolkit.inventorySession().catch(() => null).then(next => {
      if (cancelled) return;
      setSession(next?.user.role === 'admin' ? next : null);
      setOpening(false);
    });
    return () => { cancelled = true; };
  }, [attempt]);

  function retryDesktop() {
    setSession(null);
    setOpening(true);
    setAttempt(value => value + 1);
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
        <span className="badge green">Shared database</span>
      </header>
      <p className="subtitle">
        Import AP+ stock, manage products and count lists, and review inventory.
      </p>
      {opening && <p role="status">Opening inventory…</p>}
      {!opening && !session && (
        <section className="inv-panel inv-connect">
          <h2>Desktop inventory is unavailable</h2>
          <p className="inv-muted">Check that the inventory service is running on this computer, then try again.</p>
          <button type="button" className="inv-primary" onClick={retryDesktop}>Retry</button>
        </section>
      )}
      {!opening && session && (
        <>
          <div className="inv-session">
            <span>{session.user.display_name}</span>
            <span className="inv-muted">{session.apiBase}</span>
          </div>
          <div className="inv-tabs" role="tablist" aria-label="Inventory sections">
            {OFFICE_TABS.map(([id, label]) => (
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
          <OfficePanel session={session} section={tab} onUnauthorized={retryDesktop} />
        </>
      )}
    </>
  );
}
