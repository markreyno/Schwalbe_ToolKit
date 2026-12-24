import { useMemo, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, Package } from 'lucide-react';
import { api } from '../../api';
import { OfficePanel } from './OfficePanel';
import type { InventoryUser, Session } from './types';
type OfficeTab = 'products' | 'lists' | 'review' | 'audit';

const OFFICE_TABS: [OfficeTab, string][] = [
  ['products', 'Products'],
  ['lists', 'Lists'],
  ['review', 'Review'],
  ['audit', 'Audit'],
];


export function InventoryPage() {
  const [tab, setTab] = useState<OfficeTab>('products');
  useEffect(() => {
    localStorage.removeItem('schwalbe.inventory.session');
    localStorage.removeItem('schwalbe.inventory.apiBase');
  }, []);
  const { data, error, refetch } = useQuery({
    queryKey: ['inventory', 'me'],
    queryFn: () => api<InventoryUser>('/api/inventory/api/auth/me'),
    retry: false,
    gcTime: 0,
  });
  const session = useMemo<Session | null>(() => data
    ? { apiBase: '/api/inventory', token: '', user: data }
    : null, [data]);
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
      </header>
      <p className="subtitle">Manage products, build count lists and review inventory with your employee account.</p>
      {error ? <p className="freight-error" role="alert">{error.message}</p>
        : !session ? <p>Opening inventory…</p>
        : session.user.role === 'admin' ? (
            <>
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
              <OfficePanel session={session} section={tab} onUnauthorized={() => void refetch()} />
            </>
          ) : (
            <p className="inv-muted">Inventory management requires an administrator account.</p>
          )}
    </>
  );
}
