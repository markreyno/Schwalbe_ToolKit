import { confirmRemoval } from '../electron/connectPwa/inventory.confirm.js';

export type AdminScan = {
  id: string;
  version: number;
  counter_name?: string;
  area: string;
  bay: string;
  scanned_at: string;
  packages: number;
  pieces: number;
};

type Props = {
  scans?: AdminScan[];
  part: string;
  locked?: boolean;
  approved: boolean;
  busy: boolean;
  onRemove: (scan: AdminScan) => void;
};

export function AdminScanHistory({ scans, part, locked, approved, busy, onRemove }: Props) {
  if (!scans?.length) return null;
  return (
    <details className="inv-admin-scans">
      <summary>{scans.length} {scans.length === 1 ? 'scan' : 'scans'}</summary>
      {locked && !approved && <small>Unlock this part to remove scans.</small>}
      {scans.slice().reverse().map(scan => {
        const where = scan.area + ' · Bay ' + scan.bay;
        const time = new Date(scan.scanned_at).toLocaleString();
        return (
          <div key={scan.id}>
            <span>
              <strong>{scan.counter_name}</strong>
              <small>{where}</small>
              <small>{time}</small>
              {scan.packages} × {scan.pieces} = {scan.packages * scan.pieces} pcs
            </span>
            {!approved && !locked && (
              <button type="button" className="inv-secondary" disabled={busy} title="Remove scan"
                aria-label={'Remove scan of ' + part + ' by ' + scan.counter_name + ' at ' + where}
                onClick={async () => {
                  if (await confirmRemoval(scan, part)) onRemove(scan);
                }}>−</button>
            )}
          </div>
        );
      })}
    </details>
  );
}
