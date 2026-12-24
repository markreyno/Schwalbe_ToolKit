import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Activity, Archive, ArrowUpRight, Camera, Database, Film, ListOrdered, Network, Pin, QrCode, RefreshCw, Search } from 'lucide-react';
import type { OverviewStats } from './overviewStats';
import './Overview.css';

type Shortcut = { id: string; name: string; description: string; category: string; icon: ReactNode };
type Props = {
  tools: Shortcut[];
  owner: string;
  load: () => Promise<OverviewStats>;
  link: (id: string, content: ReactNode, className: string) => ReactNode;
  children: ReactNode;
};

function Meter({ name, value, unit = '%', max = 100 }: { name: string; value?: number | null; unit?: string; max?: number }) {
  return <div className="pulse-meter">
    <span title={unit === " ms" ? "API latency" : name === "Disk" ? "Disk usage" : "CPU load"}>{name}</span>
    {value == null ? <span className="pulse-empty" /> : <meter aria-label={name} value={Math.min(value, max)} max={max} />}
    <strong>{value == null ? '—' : value + unit}</strong>
  </div>;
}

export function Overview({ tools, owner, load, link, children }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const key = 'toolkit.pins.' + owner;
  const [pins, setPins] = useState<string[]>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem(key) || 'null');
      if (Array.isArray(stored) && stored.every(id => typeof id === 'string')) return stored;
    } catch { /* Storage may be blocked. */ }
    const defaults = ['freight-pictures', 'pallet-label-printer', 'inventory', 'library', 'connect-pwa'];
    return defaults.filter(id => tools.some(tool => tool.id === id)).slice(0, 3);
  });
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState('');
  const [stats, setStats] = useState<OverviewStats>();
  const [checked, setChecked] = useState<Date>();
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey &&
          !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) {
        event.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const update = async () => {
      setBusy(true);
      const next = await load().catch(() => ({ host: null, database: null, latency: null }));
      if (disposed) return;
      setStats(next);
      setChecked(new Date());
      setBusy(false);
      timer = setTimeout(update, 30000);
    };
    void update();
    return () => { disposed = true; clearTimeout(timer); };
  }, [load, refresh]);
  const host = stats?.host;
  const db = stats?.database;
  const missing = stats ? 'Unavailable' : 'Checking…';
  const needle = query.trim().toLowerCase();
  const matches = tools.filter(t => [t.name, t.description, t.category].join(' ').toLowerCase().includes(needle));
  const pinned = pins.flatMap(id => tools.filter(t => t.id === id));
  function toggle(id: string) {
    const next = pins.includes(id) ? pins.filter(pin => pin !== id) : [...pins, id];
    setPins(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep in memory. */ }
  }
  const rows = (items: Shortcut[]) => items.map(t => <div key={t.id} className="pulse-row">
    {link(t.id, <><span className="pulse-icon">{t.icon}</span>{t.name}<ArrowUpRight size={15} /></>, 'pulse-link')}
    {(editing || needle) && <button type="button" aria-label={'Pin ' + t.name} aria-pressed={pins.includes(t.id)}
      className="pulse-pin" onClick={() => toggle(t.id)}><Pin size={16} /></button>}
  </div>);
  const entries = [
    { icon: Archive, title: !db?.backup ? 'Last backup' : db.backupFailed ? 'Backup failed' : 'Backup completed', value: db ? (db.backup ? new Date(db.backup).toLocaleString() : 'None recorded') : missing },
    { icon: ListOrdered, title: 'Query queue', value: db ? (db.waiting ? db.waiting + ' waiting on locks' : 'Idle') : missing },
    { icon: Network, title: 'API connection pool', value: db ? db.used + ' / ' + db.capacity + ' in use' : missing },
  ];
  return <div className="pulse">
    <div className="pulse-top">
      {children}
      <div className="pulse-controls">
        {tools.some(t => t.id === 'connect-pwa') && link('connect-pwa', <><QrCode size={20} />Pair Phone (QR)</>, 'pulse-pair')}
        <label className="pulse-search">
          <Search size={17} />
          <input ref={input} placeholder="Search tools…" aria-label="Search tools" value={query}
            onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setQuery(''); }} />
          <kbd>/</kbd>
        </label>
      </div>
    </div>
    {needle && <section className="freight-panel pulse-panel">
      <div className="pulse-title"><h2>{matches.length ? 'Search results' : 'No tools found'}</h2>
        <button onClick={() => { setQuery(''); input.current?.focus(); }}>Clear search</button></div>
      {rows(matches)}
    </section>}
    <div className="pulse-metrics">
      {[
        { title: 'Freight pictures', icon: Camera, count: host?.photos, caption: 'Uploaded today' },
        { title: 'PalletVision frames', icon: Film, count: host?.frames, caption: 'Extracted today' },
      ].map(card => <section className="freight-panel pulse-card" key={card.title}>
        <h2><card.icon size={17} />{card.title}</h2>
        <strong>{card.count?.toLocaleString() ?? '—'}</strong>
        <span>{card.count == null ? missing : card.caption}</span>
      </section>)}
      <section className="freight-panel pulse-card">
        <h2><Database size={17} />PostgreSQL</h2>
        <strong>{db ? 'Online' : '—'}</strong>
        <span>{db ? db.primary ? 'Primary database' : 'Read replica' : missing}</span>
      </section>
      <section className="freight-panel pulse-card">
        <h2><Activity size={17} />System health</h2>
        <Meter name="Disk" value={host?.disk} />
        <Meter name="CPU" value={host?.cpu} />
        <Meter name="API" unit=" ms" max={1000} value={stats?.latency} />
      </section>
    </div>
    <div className="pulse-detail">
      <section className="freight-panel pulse-panel">
        <div className="pulse-title"><h2>Quick access</h2><button onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Edit pins'}</button></div>
        {rows(editing ? tools : pinned)}
        {!editing && !pinned.length && <p>Choose Edit pins to add shortcuts.</p>}
      </section>
      <section className="freight-panel pulse-panel">
        <div className="pulse-title"><h2>Database activity</h2>
          {checked && <small className="pulse-checked">Checked {checked.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</small>}
          <button disabled={busy} aria-label="Refresh overview" onClick={() => setRefresh(n => n + 1)}><RefreshCw size={15} /></button>
        </div>
        {entries.map(entry => <div className="pulse-row" key={entry.title}><entry.icon size={17} />{entry.title}<strong>{entry.value}</strong></div>)}
      </section>
    </div>
  </div>;
}
