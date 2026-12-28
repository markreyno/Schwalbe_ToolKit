import { useState } from 'react';
import { CheckCircle2, Circle, Server, Terminal } from 'lucide-react';
import { nextSetupStep, type SetupState } from '../../../shared/serverSetup';

const steps = {
  wsl: ['Install Ubuntu in WSL 2', 'Create a dedicated Schwalbe-ToolKit Ubuntu 24.04 environment. Windows may require administrator approval and a restart. Return here after restarting.'],
  engine: ['Install Docker Engine', 'Install Docker Engine, CLI and Compose inside the dedicated WSL distribution. Docker Desktop is not required.'],
  runtime: ['Prepare Python services', 'Install dependencies into a private environment for the website and inventory. Windows Python 3.12 and internet access are required.'],
  start: ['Start local server', 'Start PostgreSQL 16 on port 5432, apply migrations and verify the website and inventory services. Use this step again after restarting ToolKit.']
} as const;

export function ServerSetup({ refresh }: { refresh: () => void }) {
  const [state, setState] = useState<SetupState>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const step = state && nextSetupStep(state);
  const action = step && step !== 'ready' && step !== 'external' ? step : null;
  async function perform(task: Parameters<typeof window.toolkit.serverSetup>[0]) {
    setBusy(task);
    setError('');
    try {
      const result = await window.toolkit.serverSetup(task);
      if (result) setState(result);
      if (task === 'start' || task === 'check') refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to complete setup.');
    } finally { setBusy(''); }
  }
  return <section className="water-panel">
    <div className="water-panel-heading"><h2><Server size={18}/> Server setup</h2><span>Windows host</span></div>
    <p className="remote-note">Run this wizard on the host computer only. PostgreSQL runs in a Docker container. The wizard uses Docker Engine inside WSL 2. PowerShell opens in the application folder as your Windows user.</p>
    <div className="remote-actions">
      <button disabled={!!busy} aria-expanded={open} onClick={() => {
        setOpen(!open);
        if (!open) void perform('check');
      }}>{open ? 'Close wizard' : 'Server setup wizard'}</button>
      <button disabled={!!busy} onClick={() => void perform('terminal')}><Terminal size={16}/> Open PowerShell terminal</button>
    </div>
    {open && state && <>
      <p className="remote-note">App folder · {state.folder}</p>
      <ul className="setup-checks">
        {([['wsl', 'Ubuntu in WSL 2'], ['engine', 'Engine, CLI & Compose'], ['runtime', 'Python environment'],
           ['database', 'PostgreSQL'], ['website', 'Website'], ['inventory', 'Inventory']] as const).map(([key, name]) =>
          <li key={key}>{state[key] ? <CheckCircle2 size={16} aria-label="Ready"/> : <Circle size={16} aria-label="Pending"/>}{name}</li>)}
      </ul>
      {step === 'external' && <p className="remote-note">A custom database is configured. This wizard leaves it unchanged. Manage the connection under Database.</p>}
      {step === 'ready' && <p className="remote-note" role="status">Server ready. The website is running at http://127.0.0.1:8787 and inventory is on port 8080. Keep ToolKit open while counting.</p>}
      {action && <><strong>Step {Object.keys(steps).indexOf(action) + 1} of 4 · {steps[action][0]}</strong>
        <p className="remote-note">{steps[action][1]}</p>
        {action === 'start' && !state.managed && <label className="remote-check">
          <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/>
          Use the separate WSL volume. Existing Docker Desktop data is not copied. I have backed up any existing database.
        </label>}</>}
      <div className="remote-actions">
        {action && <button className="water-primary" disabled={!!busy || (action === 'start' && !state.managed && !confirmed)}
          onClick={() => void perform(action)}>{steps[action][0]}</button>}
        <button disabled={!!busy} onClick={() => void perform('check')}>Check again</button>
      </div>
    </>}
    {busy && <p role="status" className="remote-note">{busy === 'check' ? 'Checking server…' : busy === 'terminal' ? 'Opening PowerShell…' : 'Working on this step. Installation may take several minutes…'}</p>}
    {error && <p role="alert" className="freight-error">{error}</p>}
  </section>;
}
