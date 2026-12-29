import { useEffect, useRef, useState, type FormEvent } from 'react';
import { photoLimit, validateSample, type CountSample, type SamplePhotos } from './palletCounts';
import './palletCount.css';

function Photo({ name, title, mobile, required = false }: {
  name: string; title: string; mobile: boolean; required?: boolean;
}) {
  const [url, setUrl] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  function choose(camera: boolean) {
    const field = picker.current!;
    if (camera) field.setAttribute('capture', 'environment');
    else field.removeAttribute('capture');
    field.click();
  }
  return <div className="pv-photo">
    <strong>{title}</strong>
    <input ref={picker} type="file" name={name} aria-label={title} accept="image/jpeg,image/png" hidden
      onChange={event => {
        const file = event.target.files?.[0];
        setUrl(file ? URL.createObjectURL(file) : '');
      }} />
    {url && <img src={url} alt={title + ' preview'} />}
    <div className="pv-pair">
      {mobile && <button type="button" className="secondary inv-secondary"
        onClick={() => choose(true)}>{url ? 'Retake photo' : 'Take photo'}</button>}
      <button type="button" className="secondary inv-secondary"
        onClick={() => choose(false)}>{url ? 'Change photo' : 'Choose photo'}</button>
      {url && !required && <button type="button" className="secondary inv-secondary"
        onClick={() => { picker.current!.value = ''; setUrl(''); }}>Remove photo</button>}
    </div>
  </div>;
}

export function PalletCountForm({ save, cancel, mobile = false }: {
  save: (sample: CountSample, photos: SamplePhotos) => Promise<void>;
  cancel: () => void; mobile?: boolean;
}) {
  const [packaging, setPackaging] = useState<CountSample['packaging']>('boxes');
  const [mixed, setMixed] = useState(false);
  const [ids, setIds] = useState([1, 2]);
  const nextId = useRef(3);
  const [counts, setCounts] = useState<Record<number, { packages?: number; pieces?: number }>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = mixed ? ids : ids.slice(0, 1);
  const total = active.reduce((n, id) => n + (counts[id]?.packages || 0), 0);
  const pieces = active.reduce((n, id) => n + (counts[id]?.packages || 0) * (counts[id]?.pieces || 0), 0);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const text = (key: string) => String(data.get(key) ?? '').trim();
    setBusy(true);
    setError('');
    try {
      const files = new Map<string, File>([['pallet', data.get('pallet') as File]]);
      if (!files.get('pallet')?.size) throw new Error('Add a full pallet photo before saving.');
      const sample: CountSample = {
        captureId: 'cap_' + Date.now() + '_' + Math.random().toString(36).slice(2, 12),
        capturedAt: new Date().toISOString(), packaging, layout: mixed ? 'mixed' : 'single',
        referenceId: text('reference'), notes: text('notes'),
        rows: active.map((id, index) => {
          const label = data.get('photo' + id) as File;
          if (label?.size) files.set('label-' + (index + 1), label);
          const packages = Number(text('packages' + id));
          return { part: text('part' + id), barcode: text('barcode' + id), packages,
            pieces: Number(text('pieces' + id)), labelPhoto: !!label?.size,
            visibleLabels: packaging === 'boxes' ? packages : Number(text('visible' + id)) };
        })
      };
      if (sample.rows.some(row => !row.barcode)) throw new Error('Scan a barcode for every product.');
      validateSample(sample);
      if ([...files.values()].reduce((n, file) => n + file.size, 0) > photoLimit)
        throw new Error('Choose photos totaling 40 MB or less.');
      const photos: SamplePhotos = {};
      for (const [key, file] of files) {
        if (!['image/jpeg', 'image/png'].includes(file.type)) throw new Error('Choose JPEG or PNG photos.');
        const image = await createImageBitmap(file).catch(() => null);
        if (!image) throw new Error('Could not read ' + file.name + '. Choose another photo.');
        image.close();
        photos[key] = new Uint8Array(await file.arrayBuffer());
      }
      await save(sample, photos);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to save this pallet.');
    } finally { setBusy(false); }
  }

  return <form className="pv-count" onSubmit={submit}>
    <h2>Inventory counting</h2>
    <p>Training data only. Photograph the entire pallet with every package visible. Enter verified counts below.</p>
    <fieldset disabled={busy} onChange={e => {
      const verified = e.currentTarget.querySelector<HTMLInputElement>('.pv-verified input');
      if (verified && !e.target.matches('input[type=checkbox]')) verified.checked = false;
      setError('');
    }}>
      <Photo mobile={mobile} title="Full pallet photo" name="pallet" required />
      <small>JPEG or PNG · 40 MB total including label photos</small>
      <div className="pv-pair">
        <label>Packaging<select value={packaging} onChange={e => setPackaging(e.target.value as CountSample['packaging'])}>
          <option value="boxes">Boxes</option><option value="bundles">Bundles</option>
        </select></label>
        <label>Contents<select value={mixed ? 'mixed' : 'single'} onChange={e => setMixed(e.target.value === 'mixed')}>
          <option value="single">Single SKU</option><option value="mixed">Mixed SKUs</option>
        </select></label>
      </div>
      <p>{packaging === 'boxes' ? 'Make sure every box label faces the camera.' : 'Count all bundles, including those with labels facing away.'}</p>
      {ids.map((id, i) => <fieldset key={id} hidden={!mixed && i > 0} disabled={!mixed && i > 0} className="pv-sku">
        <legend>SKU {i + 1}</legend>
        <label>Part number<input name={'part' + id} maxLength={64} required /></label>
        <label>Barcode<input name={'barcode' + id} autoComplete="off" required pattern=".*\S.*"
          placeholder="Scan or enter the side barcode" onKeyDown={event => {
            if (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey)) {
              event.preventDefault();
              event.currentTarget.form?.querySelector<HTMLInputElement>(`[name="packages${id}"]`)?.focus();
            }
          }} /></label>
        <div className="pv-pair">
          {(['packages', 'pieces'] as const).map(key => <label key={key}>
            {key === 'packages' ? (packaging === 'boxes' ? 'Boxes' : 'Bundles') : (packaging === 'boxes' ? 'Pieces per box' : 'Pieces per bundle')}
            <input type="number" inputMode="numeric" required min="1" max="1000000" name={key + id}
              onChange={e => setCounts({ ...counts, [id]: { ...counts[id], [key]: Number(e.target.value) } })} />
          </label>)}
        </div>
        {packaging === 'bundles' && <label>Visible labels in pallet photo
          <input name={'visible' + id} type="number" inputMode="numeric" required min="0" max={counts[id]?.packages} />
        </label>}
        <Photo mobile={mobile} name={'photo' + id} title="Label close-up (optional)" />
        <strong>{(counts[id]?.packages || 0) * (counts[id]?.pieces || 0)} pieces</strong>
        {mixed && ids.length > 2 && <button type="button" className="secondary inv-secondary" onClick={() => setIds(ids.filter(k => k !== id))}>Remove SKU {i + 1}</button>}
      </fieldset>)}
      {mixed && ids.length < 100 && <button type="button" className="secondary inv-secondary" onClick={() => setIds([...ids, nextId.current++])}>Add SKU</button>}
      <label>Reference ID (optional)<input name="reference" maxLength={100} /></label>
      <label>Notes (optional)<textarea name="notes" maxLength={500} /></label>
      <output>{total} {packaging} · {pieces} pieces</output>
      <label className="pv-verified"><input type="checkbox" required /> I verified the part numbers and counts.</label>
      {error && <p role="alert">{error}</p>}
      <div className="pv-pair">
        <button type="button" className="secondary inv-secondary" onClick={cancel}>Cancel</button>
        <button type="submit" className="inv-primary">{busy ? 'Saving…' : mobile ? 'Save & upload' : 'Save pallet'}</button>
      </div>
    </fieldset>
  </form>;
}
