import { PalletCountForm } from '../../../shared/PalletCountForm';
import { useEffect, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, Video, FolderOpen, Edit2, X } from 'lucide-react';
import type { PalletVisionState } from '../../../shared/protocol';
import { CollapsibleSection } from '../../components/CollapsibleSection';
import { PhoneTlsStatus } from '../../components/PhoneTlsStatus';

function processingStatusClass(status: string) {
  if (status === 'complete') return 'status-text success';
  if (status === 'failed') return 'status-text danger';
  return 'status-text muted';
}

export function PalletVisionCollectorPage() {
  const [state, setState] = useState<PalletVisionState>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState('');
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<{ heightInches: string; widthInches: string; lengthInches: string; device: string; notes: string; annotationsReviewed: boolean }>({ heightInches: '', widthInches: '', lengthInches: '', device: '', notes: '', annotationsReviewed: false });
  const [counting, setCounting] = useState(false);
  const [savedCount, setSavedCount] = useState('');
  const [importing, setImporting] = useState(false);
  const [importForm, setImportForm] = useState<{ heightInches: string; widthInches: string; lengthInches: string; notes: string; referenceId: string; videoPath: string }>({ heightInches: '', widthInches: '40', lengthInches: '48', notes: '', referenceId: '', videoPath: '' });

  async function action(action: Parameters<typeof window.toolkit.palletvision>[0], data?: Parameters<typeof window.toolkit.palletvision>[1]) {
    setBusy(true); setError('');
    try { const next = await window.toolkit.palletvision(action, data); setState(next); }
    catch (e) { setError(String(e)); } finally { setBusy(false); }
  }

  useEffect(() => { void action('status'); const timer = setInterval(() => { void window.toolkit.palletvision('status').then(setState).catch(e => setError(String(e))); }, 3000); return () => clearInterval(timer); }, []);

  const url = address && state?.addresses.includes(address) ? state.qrUrl.replace(/^https?:\/\/[^/]+/, address.replace(/\/$/, '')) : state?.qrUrl || '';
  const [qr, setQr] = useState('');
  useEffect(() => { let active = true; if (url) { import('qrcode').then(q => q.toDataURL(url)).then(value => { if (active) setQr(value); }).catch(e => setError(String(e))); } return () => { active = false; }; }, [url]);

  function startEdit(pallet: PalletVisionState['pallets'][0]) {
    setEditing(pallet.id);
    setEditForm({
      heightInches: String(pallet.heightInches),
      widthInches: String(pallet.widthInches),
      lengthInches: String(pallet.lengthInches),
      device: '',
      notes: pallet.notes || '',
      annotationsReviewed: false
    });

    fetch(`file:///${pallet.folder}/metadata.json`).catch(() => {}).then(() => {});
  }

  async function saveEdit() {
    if (!editing) return;
    const height = parseFloat(editForm.heightInches);
    const width = parseFloat(editForm.widthInches);
    const length = parseFloat(editForm.lengthInches);

    if (!height || height <= 0) { setError('Height must be a positive number.'); return; }
    if (!width || width <= 0) { setError('Width must be a positive number.'); return; }
    if (!length || length <= 0) { setError('Length must be a positive number.'); return; }
    if (!editForm.device.trim()) { setError('Device is required.'); return; }

    await action('update', {
      id: editing,
      updates: {
        heightInches: height,
        widthInches: width,
        lengthInches: length,
        device: editForm.device.trim(),
        notes: editForm.notes,
        annotationsReviewed: editForm.annotationsReviewed
      }
    });

    setEditing(null);
  }

  async function startImport() {
    setImporting(true);
    setImportForm({ heightInches: '', widthInches: '40', lengthInches: '48', notes: '', referenceId: '', videoPath: '' });
    setError('');
  }

  async function selectVideoFile() {
    try {
      const result = await window.toolkit.palletvision('selectVideo', {});
      if (result.videoPath) {
        setImportForm({ ...importForm, videoPath: result.videoPath });
      }
    } catch (e) {
      setError(String(e));
    }
  }

  async function saveImport() {
    if (!importForm.videoPath) {
      setError('Please select a video file first.');
      return;
    }

    const height = parseFloat(importForm.heightInches);
    const width = parseFloat(importForm.widthInches);
    const length = parseFloat(importForm.lengthInches);

    if (!height || height <= 0) { setError('Height must be a positive number.'); return; }
    if (!width || width <= 0) { setError('Width must be a positive number.'); return; }
    if (!length || length <= 0) { setError('Length must be a positive number.'); return; }

    await action('import', {
      videoPath: importForm.videoPath,
      heightInches: height,
      widthInches: width,
      lengthInches: length,
      notes: importForm.notes,
      referenceId: importForm.referenceId
    });

    setImporting(false);
  }

  return <>
    <Link to="/" className="back-link"><ArrowLeft size={16}/> All tools</Link>
    <header className="page-heading">
      <div>
        <p className="eyebrow">DATA COLLECTION</p>
        <h1>PalletVision Data Collector</h1>
        <p className="subtitle">Collect inventory photos and verified counts or record videos with measured dimensions.</p>
      </div>
      <Video size={34}/>
    </header>
    {error && <p role="alert" className="freight-error">{error}</p>}
    <div className="freight-layout">
      <div>
        <section className="freight-panel">
          <h2>Desktop storage</h2>
          <p>{state?.root || 'Choose a folder to store pallet data.'}</p>
          <div className="panel-actions-row">
            <button type="button" className="btn-primary" disabled={busy || counting || !state?.root}
              onClick={() => { setSavedCount(''); setCounting(true); }}>Inventory counting</button>
            <button type="button" disabled={busy} onClick={() => void action('choose')}><FolderOpen size={16}/> Choose folder</button>
            <button type="button" className="btn-primary" disabled={busy || !state?.root} onClick={() => void startImport()}><Video size={16}/> Import video file</button>
          </div>
          <p className="freight-muted">{state?.running ? 'Upload server is running on port 48732.' : 'Upload server is unavailable.'} Keep the toolkit open.</p>
          <PhoneTlsStatus tls={state?.phoneTls} />
          {(state?.phoneTls?.tlsError || !state?.phoneTls?.tlsReady) && <button type="button" disabled={busy} onClick={() => void action('retryPhoneCertificate')}>Retry certificate</button>}
          {state?.error && <p role="alert">{state.error}</p>}
          {state?.events?.length ? <div className="water-log">
            <p className="water-log-title">Activity log</p>
            <ul>
              {state.events.slice(0, 5).map((evt, i) => <li key={evt.at + String(i)}>
                {evt.type === 'upload_canceled'
                  ? `Upload canceled${evt.captureId ? ` (${evt.captureId})` : ''}`
                  : evt.type === 'process_error'
                    ? `Process error: ${evt.message}`
                    : `Upload lock released (${evt.reason})${evt.detail ? `: ${evt.detail}` : ''}`}
                {' · '}{new Date(evt.at).toLocaleTimeString()}
              </li>)}
            </ul>
          </div> : null}
        </section>
        {counting && <section className="freight-panel panel-emphasis">
          <PalletCountForm cancel={() => setCounting(false)} save={async (sample, photos) => {
            const next = await window.toolkit.palletvision('inventory', { sample, photos });
            setState(next);
            setCounting(false);
            setSavedCount('Inventory training sample saved.');
          }} />
        </section>}
        {savedCount && <p role="status">{savedCount}</p>}
        <CollapsibleSection storageKey="schwalbe-collapse-palletvision-collected" title="Collected pallets">
          {!state?.pallets.length ? <p>No pallets collected yet.</p> : <table className="tool-data-table">
            <thead>
              <tr><th>ID</th><th>Training data</th><th>Status</th><th>Frames / photos</th><th></th></tr>
            </thead>
            <tbody>
              {state.pallets.map(p => <tr key={p.id}>
                <td>{p.id}</td>
                <td>{p.inventory ? <details>
                  <summary>{p.inventory.layout === 'single' ? 'Single SKU' : 'Mixed SKUs'} · {p.inventory.totals.packages} {p.inventory.packaging} · {p.inventory.totals.pieces} pcs</summary>
                  {p.inventory.skus.map(sku => <p key={sku.part_number}>
                    <strong>{sku.part_number}</strong> · {sku.packages} × {sku.pieces_per_package} = {sku.total_pieces} pcs
                    <br />{sku.visible_labels} visible labels{sku.barcode && ' · ' + sku.barcode}
                  </p>)}
                  {p.referenceId && <p>{p.referenceId}</p>}{p.notes && <p>{p.notes}</p>}
                </details> : <>{p.heightInches}"H × {p.widthInches}"W × {p.lengthInches}"L</>}</td>
                <td><span className={processingStatusClass(p.processingStatus)}>{p.processingStatus}</span></td>
                <td>{p.inventory ? 1 + p.inventory.skus.filter(sku => sku.label_photo).length : p.framesExtracted}</td>
                <td className="row-actions">
                  <button type="button" className="btn-compact" onClick={() => void action('open', { id: p.id })}>Open</button>
                  {!p.inventory && <button type="button" className="btn-compact btn-muted" onClick={() => startEdit(p)}><Edit2 size={12}/> Edit</button>}
                </td>
              </tr>)}
            </tbody>
          </table>}
        </CollapsibleSection>

        {editing && <section className="freight-panel panel-emphasis">
          <div className="panel-form-header">
            <h2>Edit Pallet {editing}</h2>
            <button type="button" className="btn-ghost" aria-label="Close edit form" onClick={() => setEditing(null)}><X size={20}/></button>
          </div>
          <div className="panel-form-grid">
            <label>
              Height (inches) *
              <input type="number" step="0.1" min="0.1" value={editForm.heightInches} onChange={e => setEditForm({ ...editForm, heightInches: e.target.value })} required />
            </label>
            <label>
              Width (inches) *
              <input type="number" step="0.1" min="0.1" value={editForm.widthInches} onChange={e => setEditForm({ ...editForm, widthInches: e.target.value })} required />
            </label>
            <label>
              Length (inches) *
              <input type="number" step="0.1" min="0.1" value={editForm.lengthInches} onChange={e => setEditForm({ ...editForm, lengthInches: e.target.value })} required />
            </label>
          </div>
          <div className="panel-form-stack">
            <label>
              Device *
              <input type="text" placeholder="iPhone, Android, etc." value={editForm.device} onChange={e => setEditForm({ ...editForm, device: e.target.value })} required />
            </label>
          </div>
          <div className="panel-form-stack">
            <label>
              Notes
              <textarea value={editForm.notes} onChange={e => setEditForm({ ...editForm, notes: e.target.value })} placeholder="Optional notes..." />
            </label>
          </div>
          <div className="panel-form-stack">
            <label className="checkbox-inline">
              <input type="checkbox" checked={editForm.annotationsReviewed} onChange={e => setEditForm({ ...editForm, annotationsReviewed: e.target.checked })} />
              Annotations reviewed
            </label>
          </div>
          <div className="panel-form-actions">
            <button type="button" disabled={busy} onClick={() => void saveEdit()}>Save changes</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </section>}

        {importing && <section className="freight-panel panel-emphasis">
          <div className="panel-form-header">
            <h2>Import Video File</h2>
            <button type="button" className="btn-ghost" aria-label="Close import form" onClick={() => setImporting(false)}><X size={20}/></button>
          </div>
          <div className="panel-form-stack">
            <label>
              Video file *
              <div className="file-picker-row">
                <input type="text" readOnly value={importForm.videoPath ? importForm.videoPath.split(/[\\/]/).pop() : 'No file selected'} />
                <button type="button" className="btn-compact" onClick={() => void selectVideoFile()}>Browse</button>
              </div>
            </label>
          </div>
          <div className="panel-form-grid">
            <label>
              Height (inches) *
              <input type="number" step="0.1" min="0.1" value={importForm.heightInches} onChange={e => setImportForm({ ...importForm, heightInches: e.target.value })} required />
            </label>
            <label>
              Width (inches) *
              <input type="number" step="0.1" min="0.1" value={importForm.widthInches} onChange={e => setImportForm({ ...importForm, widthInches: e.target.value })} required />
            </label>
            <label>
              Length (inches) *
              <input type="number" step="0.1" min="0.1" value={importForm.lengthInches} onChange={e => setImportForm({ ...importForm, lengthInches: e.target.value })} required />
            </label>
          </div>
          <div className="panel-form-stack">
            <label>
              Reference/Barcode ID
              <input type="text" value={importForm.referenceId} onChange={e => setImportForm({ ...importForm, referenceId: e.target.value })} placeholder="Optional reference ID" />
            </label>
          </div>
          <div className="panel-form-stack">
            <label>
              Notes
              <textarea value={importForm.notes} onChange={e => setImportForm({ ...importForm, notes: e.target.value })} placeholder="Optional notes..." />
            </label>
          </div>
          <div className="panel-form-actions">
            <button type="button" disabled={busy} onClick={() => void saveImport()}>Import &amp; Process</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => setImporting(false)}>Cancel</button>
          </div>
        </section>}
      </div>
      <section className="freight-panel freight-qr">
        <h2>Phone Pairing</h2>
        <p>Scan the QR code on your phone or enter the URL manually to start collecting pallet data.</p>
        <label>Network mode<select value={state?.useTailscale ? 'tailscale' : 'local'} onChange={e => void action('setTailscale', { enabled: e.target.value === 'tailscale' })} disabled={busy}><option value="local">Local network</option><option value="tailscale">Tailscale</option></select></label>
        {state?.useTailscale && state.tailscale.error && <p role="alert" className="freight-error">{state.tailscale.error}. Using local network instead.</p>}
        {state?.useTailscale && state.tailscale.available && <p className="freight-muted">Using Tailscale: {state.tailscale.hostname || state.tailscale.address}</p>}
        {qr && <img src={qr} alt="Scan to open PalletVision on your phone"/>}
        {!state?.useTailscale && <label>Desktop network address<select value={address || state?.addresses[0] || ''} onChange={e => setAddress(e.target.value)}>{state?.addresses.map(a => <option key={a}>{a}</option>)}</select></label>}
        <input aria-label="Phone pairing link" readOnly value={url}/>
        <button type="button" disabled={!url} onClick={() => { void navigator.clipboard.writeText(url).then(() => setCopied(true)).catch(e => setError(String(e))); }}>{copied ? 'Link copied' : 'Copy link'}</button>
        <p className="freight-muted">{state?.useTailscale ? 'Install Tailscale on both PC and phone, sign in to the same tailnet, and scan the QR code or copy the link.' : 'Connect your phone to a private network (RFC1918) that can reach this desktop. Scan the QR code or copy the link. The PalletVision Data Collector does not measure dimensions automatically - workers must enter actual measured values.'}</p>
      </section>
    </div>
  </>;
}