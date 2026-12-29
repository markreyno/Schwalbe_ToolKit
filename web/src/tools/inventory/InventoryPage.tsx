import { useMemo, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Package } from 'lucide-react';
import { api } from '../../api';
import { BayCountPage } from './BayCountPage';
import { OfficePanel } from './OfficePanel';
import { request } from './api';
import type { CountList, InventoryUser, Session } from './types';
type OfficeTab = 'products' | 'lists' | 'review' | 'audit';

const OFFICE_TABS: [OfficeTab, string][] = [
  ['products', 'Products'],
  ['lists', 'Lists'],
  ['review', 'Review'],
  ['audit', 'Audit'],
];


export function InventoryPage() {
  const [params, setParams] = useSearchParams();
  const listId = params.get("list");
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
  const denied = error && 'status' in error && [401, 403].includes(Number(error.status));
  if (!denied && session?.user.role === 'employee' && listId) {
    return <BayCountPage key={session.user.id + ':' + listId} listId={listId} session={session} />;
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
      </header>
      <p className="subtitle">{session?.user.role === 'admin'
        ? 'Manage products, build count lists and review inventory.'
        : 'View open count lists and check progress by SKU.'}</p>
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
            <EmployeeLists employeeId={session.user.id} open={list => setParams({ list })} />
          )}
    </>
  );
}

function EmployeeLists({ employeeId, open }: { employeeId: string; open: (id: string) => void }) {
  const lists = useQuery({
    queryKey: ['inventory', employeeId, 'available'],
    queryFn: () => request<CountList[]>({ apiBase: '/api/inventory' }, '/api/count-lists?scope=available'),
    refetchInterval: 15000,
    retry: false,
    gcTime: 0,
  });
  const groups = new Map<string, CountList[]>();
  for (const list of lists.data || []) {
    const folder = list.folder_name || 'Unfiled';
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder)!.push(list);
  }
  return (
    <section className="inv-panel">
      <div className="inv-panel__head">
        <h2>Count lists</h2>
        <button className="inv-secondary" disabled={lists.isFetching}
          onClick={() => { void lists.refetch(); }}>Refresh</button>
      </div>
      {lists.error ? <p role="alert">{lists.error.message}</p>
        : !lists.data ? <p>Loading count lists…</p>
        : !lists.data.length ? <p className="inv-muted">No lists are open for counting. Ask an administrator to select “Open for counting” in Inventory Management → Lists.</p>
        : (
          Array.from(groups, ([folder, rows]) => <section key={folder}>
          <h3>{folder}</h3>
          <div className="inv-cards">
            {rows.map(list => (
              <button key={list.id} type="button"
                onClick={() => open(list.id)}>
                {list.name}
                <small>{list.counted_count} of {list.part_count} SKUs counted</small>
              </button>
            ))}
          </div>
          </section>)
        )}
    </section>
  );
}
