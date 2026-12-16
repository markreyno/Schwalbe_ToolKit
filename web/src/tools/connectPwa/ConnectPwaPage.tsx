import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Smartphone } from 'lucide-react';
import { api } from '../../api';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { PhoneTlsStatus } from '../../components/PhoneTlsStatus';
import { isPrivateIP } from './networkAllowlist';
import type { ConnectPwaAction, ConnectPwaActionData, ConnectPwaState } from './types';

export function ConnectPwaPage() {
  const [state, setState] = useState<ConnectPwaState>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState('');
  const [manualIp, setManualIp] = useState('');
  const [copied, setCopied] = useState(false);

  async function action(nextAction: ConnectPwaAction, data?: ConnectPwaActionData) {
    setBusy(true); setError('');
    try {
      const next = nextAction === 'status'
        ? await api<ConnectPwaState>('/api/connect-pwa')
        : await api<ConnectPwaState>('/api/connect-pwa', { method: 'POST', body: JSON.stringify({ action: nextAction, data }) });
      setState(next);
      if (nextAction === 'setManualAddress') setManualIp(next.manualAddress || '');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void action('status');
    const timer = setInterval(() => {
      void api<ConnectPwaState>('/api/connect-pwa').then(setState).catch(e => setError(e instanceof Error ? e.message : String(e)));
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  const url = address && state?.addresses.includes(address) ? state.qrUrl.replace(/^https?:\/\/[^/]+/, address.replace(/\/$/, '')) : state?.qrUrl || '';
  const [qr, setQr] = useState('');
  useEffect(() => {
    let active = true;
    if (url) {
      import('qrcode').then(q => q.toDataURL(url)).then(value => { if (active) setQr(value); }).catch(e => setError(String(e)));
    } else {
      setQr('');
    }
    return () => { active = false; };
  }, [url]);

  function applyManual() {
    const ip = manualIp.trim();
    if (ip && !isPrivateIP(ip)) { setError('Enter a private LAN or Tailscale IP address.'); return; }
    void action('setManualAddress', { address: ip });
  }

  const tls = state?.phoneTls;
  const desktopReady = state?.desktopAvailable !== false;

  return <>
    <Link to="/" className="back-link"><ArrowLeft size={16}/> All tools</Link>
    <header className="page-heading">
      <div>
        <p className="eyebrow">PHONE ACCESS</p>
        <h1>Connect PWA</h1>
        <p className="subtitle">Scan once to open a phone hub with links to Freight Pictures and PalletVision.</p>
      </div>
      <Smartphone size={34}/>
    </header>
    {error && <p role="alert" className="freight-error">{error}</p>}
    <div className="freight-layout">
      <div>
        <CollapsibleSection storageKey="schwalbe-collapse-connect-phone-hub" title="Phone hub server" defaultOpen>
          <p className="freight-muted">{state?.running ? `Hub server is running on port ${state.port}.` : 'Hub server is unavailable until HTTPS is ready.'} Keep the toolkit open.</p>
          <PhoneTlsStatus tls={tls} />
          {desktopReady && (!tls?.tlsReady || tls?.tlsError) && (
            <button type="button" disabled={busy} onClick={() => void action('retryPhoneCertificate')}>Retry certificate</button>
          )}
          {state?.error && <p role="alert">{state.error}</p>}
          {tls?.tlsReady && (
            <p className="freight-muted">All phone links use HTTPS. Service worker, installable PWA (<code>/install</code>), and Picker Water push require a trusted certificate on the phone.</p>
          )}
        </CollapsibleSection>
        <CollapsibleSection storageKey="schwalbe-collapse-connect-reachability" title="Reachability">
          <p className="freight-muted">Freight Pictures (48731): {state?.reachability.freight ? 'responding' : 'not responding'}</p>
          <p className="freight-muted">PalletVision (48732): {state?.reachability.palletvision ? 'responding' : 'not responding'}</p>
        </CollapsibleSection>
        <CollapsibleSection storageKey="schwalbe-collapse-connect-devices" title="Connected devices">
          {!state?.devices.length ? <p className="freight-muted">No phones have opened the hub yet.</p> : (
            <ul className="connect-device-list">
              {state.devices.map(device => (
                <li key={device.id}>
                  <strong>{device.ip}</strong>
                  <span>{new Date(device.lastSeen).toLocaleString()}</span>
                  <span className="freight-muted">{device.userAgent}</span>
                </li>
              ))}
            </ul>
          )}
        </CollapsibleSection>
      </div>
      <section className="freight-panel freight-qr">
        <h2>Scan to open phone hub</h2>
        <label>Network mode
          <select value={state?.useTailscale ? 'tailscale' : 'local'} onChange={e => void action('setTailscale', { enabled: e.target.value === 'tailscale' })} disabled={busy || !desktopReady}>
            <option value="local">Local network</option>
            <option value="tailscale">Tailscale</option>
          </select>
        </label>
        {state?.useTailscale && state.tailscale.error && <p role="alert" className="freight-error">{state.tailscale.error}</p>}
        {state?.useTailscale && state.tailscale.available && <p className="freight-muted">Using Tailscale: {state.tailscale.hostname || state.tailscale.address}</p>}
        {qr && <img src={qr} alt="Scan to open Connect PWA on your phone"/>}
        {!state?.useTailscale && <>
          <label>Desktop network address
            <select value={address || state?.addresses[0] || ''} onChange={e => setAddress(e.target.value)} disabled={!desktopReady}>
              {state?.addresses.map(a => <option key={a}>{a}</option>)}
            </select>
          </label>
          <label>Manual IP fallback
            <input aria-label="Manual private IP" value={manualIp} onChange={e => setManualIp(e.target.value)} placeholder="e.g. 192.168.1.50" disabled={!desktopReady}/>
          </label>
          <button type="button" disabled={busy || !desktopReady} onClick={() => applyManual()}>Apply manual address</button>
        </>}
        <input aria-label="Phone hub link" readOnly value={url}/>
        <button disabled={!url} onClick={() => { void navigator.clipboard.writeText(url).then(() => setCopied(true)).catch(e => setError(String(e))); }}>{copied ? 'Link copied' : 'Copy link'}</button>
        <p className="freight-muted">
          Hub links use HTTPS on port {state?.port}.
          The QR opens the <strong>install</strong> page (<code>/install</code>); the warehouse hub stays free of install prompts.
        </p>
      </section>
    </div>
  </>;
}
