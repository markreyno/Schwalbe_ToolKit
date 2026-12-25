import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { InventoryError, request, uuid } from './api';
import { ScanHistory } from './ScanHistory';
import { DataExplorer, type ExplorerColumn } from './DataExplorer';
import { AREAS, formatWhen, type AreaCode, type CountItem, type CountList, type Session } from './types';

type Scan = { code: string; area: AreaCode; idempotency_key: string };
type Saved = { switched: true; bay: string } | { switched?: false; part_number: string; pieces: number; bay: string; quantity: number };

const columns: ExplorerColumn<CountItem>[] = [
  { id: 'part', label: 'Part', sortValue: row => row.part_number,
    render: row => <strong className="inv-explorer__name">{row.part_number}</strong> },
  { id: 'name', label: 'Product name', sortValue: row => row.product_name || '',
    render: row => row.product_name || '—' },
  { id: 'description', label: 'Description', sortValue: row => row.description,
    render: row => <>{row.description}{row.barcodes?.map(label =>
      <div key={label.barcode}>{label.barcode} · {label.pieces} pcs</div>)}</> },
  { id: 'expected', label: 'Expected', sortValue: row => row.expected_qty ?? 0,
    render: row => row.expected_qty ?? '—' },
  { id: 'counted', label: 'Counted', sortValue: row => row.actual_qty ?? 0,
    render: row => <strong>{row.actual_qty ?? 0}{row.expected_qty != null && '/' + row.expected_qty}</strong> },
];

export function BayCountPage({ listId, session }: { listId: string; session: Session }) {
  const path = '/api/count-lists/' + encodeURIComponent(listId);
  const list = useQuery({
    queryKey: ['inventory', session.user.id, 'list', listId],
    queryFn: () => request<CountList>(session, path),
    refetchInterval: 15000, retry: false, gcTime: 0,
  });
  const [area, setArea] = useState<AreaCode | null>(null);
  const [bay, setBay] = useState('');
  const activeBay = useRef('');
  const [selected, setSelected] = useState('');
  const [notice, setNotice] = useState('');
  const [failed, setFailed] = useState<Scan | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const queue = useRef<Scan[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const manual = useRef(false);
  const timer = useRef(0);
  const [editing, setEditing] = useState('');
  const [locking, setLocking] = useState('');
  const busy = saving || !!failed || !!editing || !!locking;

  useEffect(() => {
    if (editing && !list.data?.items?.some(item => item.scans?.some(scan => scan.id === editing))) setEditing('');
  }, [editing, list.data]);

  function cancelTimer() {
    window.clearTimeout(timer.current);
  }

  // A keyboard scanner can start anywhere on the list, even after sorting or paging.
  // An explicitly focused text field belongs to the person typing in it.
  useEffect(() => {
    function capture(event: KeyboardEvent) {
      const field = input.current;
      if (!area || !field || field.disabled || event.defaultPrevented || event.isComposing ||
          event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1 || event.key === ' ') return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="dialog"]')) return;
      event.preventDefault();
      field.focus({ preventScroll: true });
      manual.current = false;
      field.value = event.key;
      readInput(field);
    }
    document.addEventListener('keydown', capture);
    return () => {
      document.removeEventListener('keydown', capture);
      cancelTimer();
    };
  }, [area]);

  function readInput(field: HTMLInputElement) {
    cancelTimer();
    if (manual.current || !field.value.trim()) return;
    timer.current = window.setTimeout(() => {
      if (field === document.activeElement && !field.disabled) field.form?.requestSubmit();
    }, 250);
  }

  function resetBay(next: AreaCode) {
    cancelTimer();
    activeBay.current = '';
    manual.current = false;
    setArea(next);
    setBay('');
    setNotice('');
    setSelected('');
    if (input.current) input.current.value = '';
    input.current?.blur();
  }

  async function drain() {
    setSaving(true);
    setFailed(null);
    while (queue.current.length) {
      const scan = queue.current[0];
      try {
        // Resolve the bay at dequeue time so rapid scans follow the preceding switch.
        const saved = await request<Saved>(session, path + '/scan', {
          method: 'POST', json: { ...scan, mode: 'auto', bay: activeBay.current },
        });
        if (saved.switched) {
          activeBay.current = saved.bay;
          setBay(saved.bay);
          setSelected('');
          setNotice('Bay ' + saved.bay + ' is active. Scan a product or another bay.');
          queue.current.shift();
          continue;
        }
        setSelected(saved.part_number);
        setNotice('Added ' + saved.pieces + ' × ' + saved.part_number + ' · Bay ' + saved.bay + ' · ' + saved.quantity + ' pieces here');
      } catch (error) {
        if (!(error instanceof InventoryError) || !error.status || error.status >= 500) {
          setFailed(scan);
          setSaving(false);
          return;
        }
        // An unrecognized bay must never send subsequent scans to the old location.
        const skipped = queue.current.splice(1).map(item => item.code);
        activeBay.current = '';
        setBay('');
        setErrors(previous => [...previous, scan.code + ' · ' + error.message,
          ...(skipped.length ? ['Not saved. Rescan: ' + skipped.join(', ')] : [])]);
      }
      queue.current.shift();
    }
    setSaving(false);
    void list.refetch();
  }

  async function changeLock(part: string, unlock: boolean) {
    if (busy) return;
    setLocking(part);
    setNotice('');
    try {
      await request(session, path + (unlock ? '/unlock' : '/lock'), { method: 'POST', json: { part_number: part } });
      setNotice(unlock ? part + ' unlocked. Counts and AP+ quantities can change again.' : part + ' locked. Later AP+ imports will keep this matched quantity.');
    } catch (error) {
      setErrors(previous => [...previous, error instanceof Error ? error.message : 'Could not update the lock.']);
    } finally {
      await list.refetch();
      setLocking('');
    }
  }

  const lockColumn: ExplorerColumn<CountItem> = {
    id: 'lock', label: 'Lock', sortValue: row => Number(row.locked || false),
    render: row => (
      <div className="inv-row-actions">
        {row.locked && <span><span className="inv-status inv-status--approved">Locked</span>
          {row.locked_at && <small><br />Matched {formatWhen(row.locked_at)}</small>}
        </span>}
        {(row.locked ? row.can_unlock : row.can_lock) ? (
          <button className="inv-secondary" type="button" disabled={busy || list.isFetching}
            aria-label={(row.locked ? 'Unlock ' : 'Lock ') + row.part_number}
            onKeyDown={event => event.stopPropagation()}
            onClick={event => { event.stopPropagation(); void changeLock(row.part_number, !!row.locked); }}>
            {locking === row.part_number ? 'Saving…' : row.locked ? 'Unlock SKU' : 'Lock SKU'}
          </button>
        ) : !row.locked && '—'}
      </div>
    ),
  };

  function scan(event: FormEvent) {
    event.preventDefault();
    const field = input.current;
    const code = field?.value.trim();
    cancelTimer();
    if (!area || !field || !code || failed || editing || locking) return;
    field.value = '';
    setNotice('');
    queue.current.push({ code, area, idempotency_key: uuid() });
    if (queue.current.length === 1) void drain();
    field.blur();
  }

  return <>
    <Link className="back-link" to="/tools/inventory"><ArrowLeft size={17} /> Count lists</Link>
    <header className="page-heading">
      <p className="eyebrow">INVENTORY MANAGEMENT</p>
      <h1>{list.data?.name || 'Count list'}</h1>
      <p className="subtitle">Select an area and scan the bay. Scan another bay to switch locations automatically.</p>
    </header>
    {list.error && <p role="alert" className="inv-banner error">{list.error.message}</p>}
    {list.data && !list.error && <section className="inv-panel">
      <h2>Warehouse area</h2>
      <div className="inv-areas">
        {AREAS.map(option => <button key={option.code} type="button" disabled={busy}
          aria-pressed={area === option.code} className={area === option.code ? 'selected' : ''}
          onClick={() => { if (area !== option.code) resetBay(option.code); else input.current?.blur(); }}>
          {option.label}<small>{option.hint}</small>
        </button>)}
      </div>
      {area && <>
        {bay && <div className="inv-session"><strong>{area.replace('_', ' ')} · Bay {bay}</strong></div>}
        <form onSubmit={scan} autoComplete="off">
          <label>Bay, part number or barcode
            <input ref={input} disabled={!!failed || !!editing || !!locking} autoComplete="off" maxLength={80}
              placeholder="Scan anywhere on this page or type here and press Enter"
              onFocus={() => { manual.current = true; }}
              onPointerDown={() => { cancelTimer(); manual.current = true; }}
              onBlur={() => { cancelTimer(); manual.current = false; }}
              onInput={event => { if (!(event.nativeEvent as InputEvent).isComposing) readInput(event.currentTarget); }}
              onKeyDown={event => {
                if (event.key === 'Tab' && event.currentTarget.value && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }} />
          </label>
          <p className="inv-muted">Scan a bay first, then products. Scan another bay number to switch.</p>
        </form>
      </>}
      {failed && <div className="inv-banner warn" role="alert">Could not confirm {failed.code}. Scanning paused.{' '}
        <button className="inv-secondary" onClick={() => void drain()}>Retry scan</button>
      </div>}
      {errors.length > 0 && <div className="inv-banner error" role="alert">
        {errors.map((error, index) => <p key={index}>{error}</p>)}
        <button className="inv-secondary" onClick={() => setErrors([])}>Dismiss</button>
      </div>}
      <div role="status">{saving ? 'Saving scans…' : notice && <p className="inv-banner ok">{notice}</p>}</div>
      {list.data.show_expected && <p className="inv-muted">When the full count matches Expected, choose Lock SKU to preserve the match through later AP+ imports. You can unlock your own parts while this list is open.</p>}
      <DataExplorer rows={list.data.items || []} columns={list.data.show_expected ? [...columns, lockColumn] : columns.filter(column => column.id !== 'expected')}
        rowDetail={row => row.scans?.length ? (
          <ScanHistory item={row} session={session} path={path} editing={editing} disabled={busy} clearEditing={setEditing}
            onEdit={id => {
              setEditing(id);
              setNotice('');
            }}
            refresh={async () => { await list.refetch(); }} />
        ) : null}
        rowId={row => row.part_number} selectedId={selected} showDetail={false} detailTitle={row => row.part_number}
        onSelect={row => setSelected(row.part_number)}
        searchPlaceholder=""
        searchText={row => [row.part_number, row.product_name, row.description, ...row.barcodes?.map(b => b.barcode) || []].join(' ')} />
    </section>}
  </>;
}
