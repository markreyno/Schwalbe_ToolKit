import { useEffect, useState } from 'react';
import { Power } from 'lucide-react';
import type { StartupOptions, StartupView } from '../../../shared/startup';

const choices: [keyof StartupOptions, string, string][] = [
  ['login', 'Start ToolKit when I sign in to Windows', 'Applies to this Windows account only.'],
  ['tray', 'Minimize to the system tray on close', 'Hosting stays active. Right-click the tray icon to quit.'],
  ['postgres', 'Start PostgreSQL', 'Start the local WSL engine and database container first.'],
  ['website', 'Start the website', 'Serve the browser hub on port 8787.'],
  ['inventory', 'Start Inventory Management', 'Run the inventory service on port 8080.'],
  ['tunnel', 'Reconnect Cloudflare Tunnel', 'Resume previously enabled Remote access with its website and reconnect after interruptions.'],
  ['recover', 'Restart failed services', 'Check managed services every 30 seconds. Manually stopped services stay off.']
];

export function AutomaticStartup() {
  const [view, setView] = useState<StartupView>();
  const [draft, setDraft] = useState<StartupOptions>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let active = true;
    const read = () => window.toolkit.startup().then(result => {
      if (active) { setView(result); setDraft(current => current ?? result.options); }
    }).catch(() => { if (active) setError('Could not read startup settings.'); });
    void read();
    const timer = setInterval(read, 15000);
    return () => { active = false; clearInterval(timer); };
  }, []);
  const changed = choices.some(([key]) => draft?.[key] !== view?.options[key]);
  return <section className="water-panel">
    <div className="water-panel-heading"><h2><Power size={18}/> Automatic startup</h2><span>This computer</span></div>
    <p className="remote-note">Choose which services start when ToolKit opens. Complete Server setup once on the host computer.</p>
    {view && draft && <form onSubmit={async event => {
      event.preventDefault();
      setSaving(true);
      setError('');
      try {
        const result = await window.toolkit.startup(draft);
        setView(result);
        setDraft(result.options);
        setSaved(true);
      } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save startup settings.'); }
      finally { setSaving(false); }
    }}>
      <div className="startup-options">
        {choices.map(([key, label, hint]) => {
          const unavailable = key === 'login' && !view.loginSupported;
          return <label className="remote-check" key={key}>
            <input type="checkbox" disabled={unavailable || saving} checked={draft[key]} onChange={event => {
              setDraft({ ...draft, [key]: event.target.checked });
              setSaved(false);
            }}/>
            <span><strong>{label}</strong><small>{unavailable ? 'Available in the installed Windows app.' : hint}</small></span>
          </label>;
        })}
      </div>
      {view.message && <p role="alert" className="freight-error">{view.message}</p>}
      <div className="remote-actions">
        <button className="water-primary" disabled={!changed || saving}>{saving ? 'Saving…' : 'Save startup settings'}</button>
        {saved && <span className="remote-note" role="status">Saved. Service startup choices apply next time ToolKit opens.</span>}
      </div>
    </form>}
    {error && <p role="alert" className="freight-error">{error}</p>}
  </section>;
}
