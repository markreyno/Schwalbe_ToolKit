import { barcodeColumns } from './ProductBarcodes';
import { useState } from 'react';
import { Folder, FolderPlus } from 'lucide-react';

export type CountFolder = { id: string; name: string };
export type MasterPart = {
  barcodes: { barcode: string; pieces: number }[];
  part_number: string; product_name: string; description: string;
  expected_qty: number; actual_qty: number; counted: number;
  sources: { id: string; name: string; folder: string; status: string; expected_qty: number; actual_qty: number | null }[];
};

export function FolderBar({ folders, value, busy, select, create }: {
  folders: CountFolder[]; value: string; busy: boolean;
  select: (id: string) => void; create: (name: string) => Promise<boolean>;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  return <div className="inv-folders">
    <div className="inv-actions">
      <label><span><Folder size={18} aria-hidden /> Folder</span>
        <select value={value} disabled={busy} onChange={e => select(e.target.value)}>
          <option value="all">All folders</option>
          <option value="unfiled">Unfiled</option>
          {folders.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
        </select>
      </label>
      <button className="inv-secondary" type="button" aria-expanded={adding}
        onClick={() => setAdding(!adding)}><FolderPlus size={18} aria-hidden /> New folder</button>
    </div>
    {adding && <form className="inv-actions" onSubmit={async event => {
      event.preventDefault();
      if (await create(name.trim())) { setName(''); setAdding(false); }
    }}>
      <label>Folder name<input required autoFocus maxLength={80} placeholder="2026 count or March"
        value={name} onChange={e => setName(e.target.value)} /></label>
      <button type="submit" className="inv-primary" disabled={busy || !name.trim()}>Create folder</button>
    </form>}
  </div>;
}

export const masterColumns = [
  { id: 'part', label: 'Part', sortValue: (row: MasterPart) => row.part_number,
    render: (row: MasterPart) => <strong>{row.part_number}</strong> },
  { id: 'product', label: 'Product name', sortValue: (row: MasterPart) => row.product_name,
    render: (row: MasterPart) => <>{row.product_name}<div className="inv-muted">{row.description}</div></> },
  ...barcodeColumns<MasterPart>(),
  { id: 'lists', label: 'Lists counted', sortValue: (row: MasterPart) => row.counted / row.sources.length,
    render: (row: MasterPart) => row.counted + ' / ' + row.sources.length },
  { id: 'expected', label: 'Expected', sortValue: (row: MasterPart) => row.expected_qty,
    render: (row: MasterPart) => row.expected_qty },
  { id: 'actual', label: 'Counted', sortValue: (row: MasterPart) => row.actual_qty,
    render: (row: MasterPart) => row.counted ? row.actual_qty : '—' },
  { id: 'variance', label: 'Variance', sortValue: (row: MasterPart) => row.actual_qty - row.expected_qty,
    render: (row: MasterPart) => row.counted === row.sources.length ? row.actual_qty - row.expected_qty : 'Pending' },
];

export function SourceLists({ row }: { row: MasterPart }) {
  return <div className="inv-table-wrap"><table>
    <thead><tr><th>Folder</th><th>List</th><th>Status</th><th>Expected</th><th>Counted</th></tr></thead>
    <tbody>{row.sources.map(list => <tr key={list.id}>
      <td>{list.folder}</td><td>{list.name}</td><td>{list.status}</td>
      <td>{list.expected_qty}</td><td>{list.actual_qty ?? 'Not counted'}</td>
    </tr>)}</tbody>
  </table></div>;
}
