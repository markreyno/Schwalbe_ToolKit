import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { InventoryError, request, uuid } from './api';
import { ScanHistory } from './ScanHistory';
import { DataExplorer, type ExplorerColumn } from './DataExplorer';
import { AREAS, type AreaCode, type CountItem, type CountList, type LocationRecord, type Session } from './types';

type Scan = { code: string; bay: string; area: AreaCode; idempotency_key: string };
type Saved = { part_number: string; pieces: number; bay: string; quantity: number };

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
  const [checking, setChecking] = useState(false);
  const [selected, setSelected] = useState('');
  const [notice, setNotice] = useState('');
  const [failed, setFailed] = useState<Scan | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const queue = useRef<Scan[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const burst = useRef({ last: 0, length: 0, fast: true, timer: 0 });
  const waiting = useRef<string[]>([]);
  const [editing, setEditing] = useState('');
  const busy = checking || saving || !!failed || !!editing;

  useEffect(() => {
    if (editing && !list.data?.items?.some(item => item.scans?.some(scan => scan.id === editing))) setEditing('');
  }, [editing, list.data]);

  useEffect(() => {
    if (area && !checking && !failed) input.current?.focus();
  }, [area, bay, checking, failed]);

  function clearBurst() {
    window.clearTimeout(burst.current.timer);
    burst.current = { last: 0, length: 0, fast: true, timer: 0 };
  }

  useEffect(() => clearBurst, []);

  function readInput(field: HTMLInputElement) {
    const state = burst.current;
    const time = performance.now();
    window.clearTimeout(state.timer);
    if (!field.value) return clearBurst();
    // Keyboard-mode scanners may send a burst without an Enter suffix.
    // Slow or corrected manual input waits for explicit submission.
    if (state.length && (time - state.last > 65 || field.value.length !== state.length + 1)) state.fast = false;
    state.last = time;
    state.length = field.value.length;
    if (state.fast && state.length >= 2) {
      state.timer = window.setTimeout(() => {
        if (field === document.activeElement && !field.disabled) field.form?.requestSubmit();
      }, 200);
    }
  }

  function resetBay(next: AreaCode) {
    clearBurst();
    setArea(next);
    setBay('');
    setNotice('');
    setSelected('');
    if (input.current) input.current.value = '';
    input.current?.focus();
  }

  async function drain() {
    setSaving(true);
    setFailed(null);
    while (queue.current.length) {
      const scan = queue.current[0];
      try {
        const saved = await request<Saved>(session, path + '/scan', { method: 'POST', json: scan });
        setSelected(saved.part_number);
        setNotice('Added ' + saved.pieces + ' × ' + saved.part_number + ' · Bay ' + saved.bay + ' · ' + saved.quantity + ' pieces here');
      } catch (error) {
        if (!(error instanceof InventoryError) || !error.status || error.status >= 500) {
          setFailed(scan);
          setSaving(false);
          return;
        }
        setErrors(previous => [...previous, scan.code + ' · ' + error.message]);
      }
      queue.current.shift();
    }
    setSaving(false);
    void list.refetch();
  }

  async function scan(event: FormEvent) {
    event.preventDefault();
    const field = input.current;
    const code = field?.value.trim();
    clearBurst();
    if (!area || !field || !code || failed || editing) return;
    field.value = '';
    setNotice('');
    if (checking) {
      waiting.current.push(code);
      return;
    }
    if (!bay) {
      const isProduct = list.data?.items?.some(item => item.part_number.toLowerCase() === code.toLowerCase()
        || item.barcodes?.some(label => label.barcode === code));
      if (isProduct) {
        setErrors(previous => [...previous, 'That is a product on this list. Scan the bay first.']);
        return;
      }
      setChecking(true);
      try {
        const location = await request<LocationRecord>(session, '/api/locations/scan', {
          method: 'POST', json: { area, barcode: code },
        });
        if (location.area !== area) throw new Error(location.warning || 'This bay belongs to another area.');
        setBay(location.barcode);
        for (const product of waiting.current.splice(0)) {
          queue.current.push({ code: product, area, bay: location.barcode, idempotency_key: uuid() });
        }
        if (queue.current.length) void drain();
      } catch (error) {
        const skipped = waiting.current.splice(0);
        if (field.value) skipped.push(field.value);
        field.value = '';
        clearBurst();
        const message = error instanceof Error ? error.message : 'Could not register bay.';
        setErrors(previous => [...previous, message, ...(skipped.length ? ['Rescan after setting a valid bay: ' + skipped.join(', ')] : [])]);
      } finally {
        setChecking(false);
      }
      return;
    }
    queue.current.push({ code, area, bay, idempotency_key: uuid() });
    if (queue.current.length === 1) void drain();
    field.focus();
  }

  return <>
    <Link className="back-link" to="/tools/inventory"><ArrowLeft size={17} /> Count lists</Link>
    <header className="page-heading">
      <p className="eyebrow">INVENTORY MANAGEMENT</p>
      <h1>{list.data?.name || 'Count list'}</h1>
      <p className="subtitle">Select an area and scan the bay. Each product scan adds pieces to that bay until you change it.</p>
    </header>
    {list.error && <p role="alert" className="inv-banner error">{list.error.message}</p>}
    {list.data && !list.error && <section className="inv-panel">
      <h2>Warehouse area</h2>
      <div className="inv-areas">
        {AREAS.map(option => <button key={option.code} type="button" disabled={busy}
          aria-pressed={area === option.code} className={area === option.code ? 'selected' : ''}
          onClick={() => { if (area !== option.code) resetBay(option.code); else input.current?.focus(); }}>
          {option.label}<small>{option.hint}</small>
        </button>)}
      </div>
      {area && <>
        {bay && <div className="inv-session"><strong>{area.replace('_', ' ')} · Bay {bay}</strong>
          <button type="button" className="inv-secondary" disabled={busy} onClick={() => resetBay(area)}>Change bay</button>
        </div>}
        <form onSubmit={scan} autoComplete="off">
          <label>{bay || checking ? 'Part number or product barcode' : 'Bay number'}
            <input ref={input} disabled={!!failed || !!editing} autoComplete="off" maxLength={80}
              onInput={event => { if (!(event.nativeEvent as InputEvent).isComposing) readInput(event.currentTarget); }}
              onBlur={clearBurst}
              onKeyDown={event => {
                if ((event.key === 'Enter' || event.key === 'Tab') && !event.nativeEvent.isComposing) {
                  if (event.key === 'Tab' && !event.currentTarget.value) return;
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder={bay || checking ? 'Scan a product or enter a part number' : 'Scan or enter a bay number'} />
          </label>
          <p className="inv-muted">{checking ? 'Checking bay… You can keep scanning products.' : 'Scans submit automatically. For manual entry, press Enter.'}</p>
        </form>
      </>}
      {failed && <div className="inv-banner warn" role="alert">Could not confirm {failed.code}. Scanning paused.{' '}
        <button className="inv-secondary" onClick={() => void drain()}>Retry scan</button>
      </div>}
      {errors.length > 0 && <div className="inv-banner error" role="alert">
        {errors.map((error, index) => <p key={index}>{error}</p>)}
        <button className="inv-secondary" onClick={() => { setErrors([]); input.current?.focus(); }}>Dismiss</button>
      </div>}
      <div role="status">{saving ? 'Saving scans…' : notice && <p className="inv-banner ok">{notice}</p>}</div>
      <DataExplorer rows={list.data.items || []} columns={list.data.show_expected ? columns : columns.filter(column => column.id !== 'expected')}
        rowDetail={row => row.scans?.length ? (
          <ScanHistory item={row} session={session} path={path} editing={editing} disabled={busy} clearEditing={setEditing}
            onEdit={id => {
              setEditing(id);
              setNotice('');
              if (!id) requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
            }}
            refresh={async () => { await list.refetch(); }} />
        ) : null}
        rowId={row => row.part_number} selectedId={selected} showDetail={false} detailTitle={row => row.part_number}
        onSelect={row => { setSelected(row.part_number); input.current?.focus(); }}
        searchPlaceholder="Filter by part, product name, description or barcode"
        searchText={row => [row.part_number, row.product_name, row.description, ...row.barcodes?.map(b => b.barcode) || []].join(' ')} />
    </section>}
  </>;
}
