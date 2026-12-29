import { useEffect, useState, type FormEvent } from 'react';
import { confirmRemoval } from '../../../../electron/connectPwa/inventory.confirm.js';
import { request } from './api';
import type { BayScanLog, CountItem, Session } from './types';

type Props = {
  item: CountItem;
  session: Session;
  path: string;
  editing: string;
  disabled: boolean;
  onEdit: (id: string) => void;
  clearEditing: (id: string) => void;
  refresh: () => Promise<void>;
};

export function ScanHistory({ item, session, path, editing, disabled, onEdit, clearEditing, refresh }: Props) {
  const [draft, setDraft] = useState('');
  const [version, setVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const scans = item.scans || [];

  const editingHere = scans.some(scan => scan.id === editing);
  useEffect(() => {
    if (editingHere) return () => clearEditing('');
  }, [editingHere, clearEditing]);

  async function remove(scan: BayScanLog) {
    if (disabled || saving || !(await confirmRemoval(scan, item.part_number))) return;
    setSaving(true);
    setError('');
    try {
      await request(session, path + '/scans/' + scan.id, {
        method: 'PATCH', json: { action: 'remove', version: scan.version },
      });
      await refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not remove this scan.');
    } finally {
      setSaving(false);
    }
  }

  async function save(event: FormEvent, scan: BayScanLog) {
    event.preventDefault();
    if (saving || editing !== scan.id) return;
    setSaving(true);
    setError('');
    try {
      await request(session, path + '/scans/' + scan.id, {
        method: 'PATCH', json: { packages: Number(draft), version },
      });
      await refresh();
      onEdit('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save this scan.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="inv-scan-history" aria-label={'Scans for ' + item.part_number}>
      <strong>{scans.length} {scans.length === 1 ? 'scan' : 'scans'} · {item.actual_qty} {item.actual_qty === 1 ? 'piece' : 'pieces'} counted</strong>
      {!editingHere && error && <p className="inv-banner error" role="alert">{error}</p>}
      <ol reversed>
        {scans.slice().reverse().map(scan => {
          const active = editing === scan.id;
          const packages = active ? Number(draft) : scan.packages;
          const unit = scan.pieces === 1 ? 'Singles' : 'Boxes';
          return (
            <li key={scan.id}>
              <form onSubmit={event => save(event, scan)}>
                <span><strong>Bay {scan.bay}</strong> · {scan.area}
                  <small>{new Date(scan.scanned_at).toLocaleTimeString()} {scan.code && ' · ' + scan.code}</small>
                </span>
                <span className="inv-scan-math">
                  {active ? <label>{unit}
                    <input type="number" min={1} max={Math.floor(1000000 / scan.pieces)} required
                      step={1} inputMode="numeric" autoFocus value={draft} disabled={saving}
                      onFocus={event => event.target.select()} onChange={event => setDraft(event.target.value)} />
                  </label> : <span>{unit} · {scan.packages}</span>}
                  <span>× {scan.pieces} = <strong>{Number.isSafeInteger(packages) && packages > 0 ? packages * scan.pieces : '—'} pcs</strong></span>
                </span>
                <span className="inv-actions">
                  {active ? <>
                    <button key="save" type="submit" className="inv-primary" disabled={saving || item.locked}>Save</button>
                    <button type="button" className="inv-secondary" disabled={saving} onClick={() => onEdit('')}>Cancel</button>
                  </> : scan.editable && !item.locked && (
                    <>
                    <button type="button" className="inv-secondary" title="Remove scan"
                      aria-label={`Remove scan of ${item.part_number} at ${scan.area} bay ${scan.bay}`}
                      disabled={disabled || saving} onClick={() => void remove(scan)}>−</button>
                    <button key="edit" type="button" className="inv-secondary" disabled={disabled || saving} onClick={event => {
                      event.preventDefault();
                      setVersion(scan.version);
                      setDraft(String(scan.packages));
                      setError('');
                      onEdit(scan.id);
                    }}>Edit</button>
                    </>
                  )}
                </span>
              </form>
              {active && error && <p className="inv-banner error" role="alert">{error}</p>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
