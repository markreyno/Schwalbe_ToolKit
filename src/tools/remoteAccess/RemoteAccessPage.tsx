import { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, Globe, Power } from 'lucide-react';
import type { RemoteAccessState } from '../../../electron/remoteAccessConfig';

const empty: RemoteAccessState = {
  enabled: false,
  status: 'off',
  websiteUrl: '',
  hostname: '',
  teamDomain: '',
  accessAud: '',
  employeeDomain: '',
  adminEmails: '',
  tokenConfigured: false,
  databaseConfigured: false,
  cloudflaredPath: '',
  cloudflaredInstalled: false,
  fastApiReady: false,
  accessTested: false,
  error: '',
  logTail: ''
};

const statusLabel: Record<RemoteAccessState['status'], string> = {
  off: 'Off',
  starting: 'Starting',
  connected: 'Connected',
  reconnecting: 'Reconnecting',
  error: 'Needs attention'
};

export function RemoteAccessPage() {
  const [state, setState] = useState<RemoteAccessState>(empty);
  const [origin, setOrigin] = useState('');
  const [team, setTeam] = useState('');
  const [aud, setAud] = useState('');
  const [domain, setDomain] = useState('');
  const [admins, setAdmins] = useState('');
  const [tested, setTested] = useState(false);
  const [token, setToken] = useState('');
  const [databaseUrl, setDatabaseUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const loaded = useRef(false);

  function show(next: RemoteAccessState) {
    setState(next);
    if (loaded.current) return;
    loaded.current = true;
    setOrigin(next.websiteUrl);
    setTeam(next.teamDomain);
    setAud(next.accessAud);
    setDomain(next.employeeDomain);
    setAdmins(next.adminEmails);
    setTested(next.accessTested);
  }

  useEffect(() => {
    if (!window.toolkit?.remoteAccess) return undefined;
    void window.toolkit.remoteAccess('status').then(show).catch(fail);
    return window.toolkit.onRemoteAccessState(show);
  }, []);

  function fail(reason: unknown) {
    setError(reason instanceof Error ? reason.message : 'Remote access could not be updated.');
  }

  async function run(task: () => Promise<RemoteAccessState>) {
    setBusy(true);
    setError('');
    try { setState(await task()); }
    catch (reason) { fail(reason); }
    finally { setBusy(false); }
  }

  const form = { publicOrigin: origin, teamDomain: team, accessAud: aud, employeeDomain: domain, adminEmails: admins, accessTested: tested };

  return <div className="remote-access">
    <Link to="/" className="back-link"><ArrowLeft size={16}/> All tools</Link>
    <header className="page-heading">
      <div>
        <p className="eyebrow">HOST COMPUTER ONLY</p>
        <h1>Remote access</h1>
        <p className="subtitle">Employees open the website in a normal browser. They do not install Cloudflare or Tailscale.</p>
      </div>
      <div className={`remote-status ${state.status}`}><i /> {statusLabel[state.status]}</div>
    </header>
    {(error || state.error) && <div className="error-panel" role="alert">{error || state.error}</div>}
    <div className="water-stack">
      <section className="water-panel">
        <div className="water-panel-heading"><h2><Globe size={18} /> Website</h2><span>{state.fastApiReady ? 'Website server ready' : 'Website server stopped'}</span></div>
        <p className="remote-url">{state.websiteUrl || 'The public address appears here after you save a subdomain.'}</p>
        <p className="remote-note">The tunnel stays off until Cloudflare Access has been tested. This computer keeps the tunnel token outside the app source and never sends it to the website.</p>
      </section>
      <section className="water-panel">
        <h2>Cloudflare tunnel</h2>
        <ol className="remote-steps">
          <li>In the Cloudflare dashboard, create a named tunnel called schwalbe-toolkit and paste its token below.</li>
          <li>Publish one hostname, the dedicated toolkit subdomain, to HTTP http://127.0.0.1:8787. Do not add a private network route.</li>
          <li>Create a self-hosted Access application for that same hostname and allow only employee accounts.</li>
          <li>Sign in as an employee, confirm an outside account is rejected, then enable remote access.</li>
        </ol>
        <form className="water-form" onSubmit={event => { event.preventDefault(); void run(() => window.toolkit.remoteAccess('save', form)); }}>
          <label>Website address<input value={origin} onChange={event => setOrigin(event.target.value)} placeholder="https://toolkit.example.com" autoComplete="off" /></label>
          <label>Access team domain<input value={team} onChange={event => setTeam(event.target.value)} placeholder="schwalbe.cloudflareaccess.com" autoComplete="off" /></label>
          <label>Access audience tag<input value={aud} onChange={event => setAud(event.target.value)} autoComplete="off" /></label>
          <label>Employee email domain<input value={domain} onChange={event => setDomain(event.target.value)} placeholder="example.com" autoComplete="off" /></label>
          <label>Administrator emails<input value={admins} onChange={event => setAdmins(event.target.value)} placeholder="lead@example.com" autoComplete="off" /></label>
          <label className="remote-check"><input type="checkbox" checked={tested} onChange={event => setTested(event.target.checked)} /> Cloudflare Access has been tested with an employee account and a rejected account.</label>
          <button className="water-primary" type="submit" disabled={busy}>Save settings</button>
        </form>
      </section>
      <section className="water-panel">
        <h2>This computer</h2>
        <p className="remote-note">{state.tokenConfigured ? 'A tunnel token is saved in this computer’s app data.' : 'No tunnel token is saved.'} {state.cloudflaredInstalled ? 'cloudflared is available.' : 'cloudflared is not installed yet.'} {state.databaseConfigured ? 'A database connection is saved here and is not shown.' : 'The local toolkit database will be used.'}</p>
        <form className="water-form" onSubmit={event => { event.preventDefault(); void run(async () => { const next = await window.toolkit.remoteAccess('setToken', { token }); setToken(''); return next; }); }}>
          <label>Tunnel token<input type="password" value={token} onChange={event => setToken(event.target.value)} placeholder="Paste the token from Cloudflare" autoComplete="off" /></label>
          <button className="water-primary" type="submit" disabled={busy || token.length === 0}>Save token</button>
        </form>
        <form className="water-form" onSubmit={event => { event.preventDefault(); void run(async () => { const next = await window.toolkit.remoteAccess('setDatabaseUrl', { databaseUrl }); setDatabaseUrl(''); return next; }); }}>
          <label>Database connection<input type="password" value={databaseUrl} onChange={event => setDatabaseUrl(event.target.value)} placeholder="Leave blank for the local database" autoComplete="off" /></label>
          <button className="water-primary" type="submit" disabled={busy}>Save database</button>
        </form>
        <div className="remote-actions">
          <button type="button" onClick={() => void run(() => window.toolkit.remoteAccess('installCloudflared'))} disabled={busy}>Install cloudflared</button>
          <button type="button" onClick={() => void run(() => window.toolkit.remoteAccess('chooseCloudflared'))} disabled={busy}>Choose cloudflared</button>
          <button type="button" onClick={() => void run(() => window.toolkit.remoteAccess('clearToken'))} disabled={busy || !state.tokenConfigured}>Remove token</button>
        </div>
        <div className="remote-actions">
          <button className="water-primary" type="button" disabled={busy || state.enabled} onClick={() => void run(async () => { await window.toolkit.remoteAccess('save', form); return window.toolkit.remoteAccess('setEnabled', { enabled: true }); })}><Power size={16} /> Enable remote access</button>
          <button type="button" disabled={busy || !state.enabled} onClick={() => void run(() => window.toolkit.remoteAccess('setEnabled', { enabled: false }))}>Turn off</button>
        </div>
        {state.cloudflaredPath && <p className="remote-note">cloudflared: {state.cloudflaredPath}</p>}
        {state.logTail && <pre className="remote-log">{state.logTail}</pre>}
      </section>
    </div>
  </div>;
}
