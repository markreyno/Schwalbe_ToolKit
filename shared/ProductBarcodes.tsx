type Label = { barcode: string; pieces: number };
type Product = { part_number: string; product_name?: string; barcodes?: Label[] };

export function barcodeColumns<T extends Product>() {
  return [false, true].map(packaged => {
    const matches = (label: Label) => (label.pieces > 1) === packaged;
    return {
      id: packaged ? 'package_barcode' : 'single_barcode',
      label: packaged ? 'Packaged-unit barcode' : 'Single-unit barcode',
      sortValue: (row: T) => row.barcodes?.find(matches)?.barcode || '',
      render: (row: T) => {
        const codes = row.barcodes?.filter(matches);
        return codes?.length ? <div className="inv-barcodes">
          {codes.map(label => <div key={label.barcode}>
            {label.barcode}{packaged && <small className="inv-muted"> · {label.pieces} pcs</small>}
          </div>)}
        </div> : <span className="inv-muted">—</span>;
      },
    };
  });
}

const columns = barcodeColumns<Product>();

export function BarcodeHeaders() {
  return <>{columns.map(column => <th key={column.id}>{column.label}</th>)}</>;
}

export function BarcodeCells({ product }: { product: Product }) {
  return <>{columns.map(column => <td key={column.id}>{column.render(product)}</td>)}</>;
}

type Draft = { original?: Label; packaged: boolean; code: string; size: string };

export function barcodeDrafts(product: Product | null): Draft[] {
  if (!product) return [];
  return [false, true].flatMap(packaged => {
    const matching = product.barcodes?.filter(label => (label.pieces > 1) === packaged) || [];
    if (!matching.length) return [{ packaged, code: '', size: '' } as Draft];
    return matching.map(original => ({ original, packaged, code: original.barcode, size: String(original.pieces) }));
  });
}

export function barcodeChanges(rows: Draft[]) {
  return rows.flatMap(({ original, code, packaged, size }) => {
    const barcode = code.trim();
    const pieces = packaged ? Number(size) : 1;
    if (!original && !barcode && !size) return [];
    if (barcode === original?.barcode && pieces === original.pieces) return [];
    return [{ original: original?.barcode, original_pieces: original?.pieces, barcode, pieces }];
  });
}

export function BarcodeFields({ rows, change }: { rows: Draft[]; change: (rows: Draft[]) => void }) {
  function update(index: number, patch: Partial<Draft>) {
    change(rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  }
  return <>
    {rows.map((row, i) => <div key={i} className="inv-barcode-row">
      <label>{row.packaged ? 'Packaged-unit barcode' : 'Single-unit barcode'}
        <input type="text" value={row.code} autoComplete="off" spellCheck={false}
          placeholder="Scan or type the barcode" required={!!row.original || !!row.size}
          pattern=".*\S.*" onFocus={event => event.target.select()}
          onChange={event => update(i, { code: event.target.value })}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault();
              const fields = Array.from(event.currentTarget.form!.querySelectorAll('input'));
              fields[fields.indexOf(event.currentTarget) + 1]?.focus();
            }
          }} />
      </label>
      {row.packaged && <label>Pieces per package
        <input type="number" min={2} max={10000000} step={1} inputMode="numeric"
          value={row.size} required={!!row.code.trim()} onChange={event => update(i, { size: event.target.value })} />
      </label>}
    </div>)}
  </>;
}
