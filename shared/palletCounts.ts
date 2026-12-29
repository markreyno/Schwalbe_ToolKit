export type SkuCount = {
  part: string;
  packages: number;
  pieces: number;
  visibleLabels: number;
  barcode: string;
  labelPhoto: boolean;
};

export type CountSample = {
  captureId: string;
  capturedAt: string;
  packaging: 'boxes' | 'bundles';
  layout: 'single' | 'mixed';
  rows: SkuCount[];
  referenceId: string;
  notes: string;
};

export type InventoryRecord = {
  packaging: CountSample['packaging']; layout: CountSample['layout']; image: string;
  skus: { part_number: string; barcode: string; packages: number; pieces_per_package: number;
    total_pieces: number; visible_labels: number; label_photo: string | null }[];
  totals: { packages: number; pieces: number };
};
export type SamplePhotos = Record<string, Uint8Array>;
export const photoLimit = 40 * 1024 * 1024;

export function validateSample(sample: CountSample) {
  if (!sample || !/^cap_[a-zA-Z0-9_-]{1,90}$/.test(sample.captureId) ||
      !Number.isFinite(Date.parse(sample.capturedAt)) ||
      !['boxes', 'bundles'].includes(sample.packaging) || !['single', 'mixed'].includes(sample.layout) ||
      typeof sample.referenceId !== 'string' || sample.referenceId.length > 100 ||
      typeof sample.notes !== 'string' || sample.notes.length > 500) throw new Error('Invalid pallet details.');
  if (!Array.isArray(sample.rows) || sample.rows.length > 100 ||
      (sample.layout === 'mixed' ? sample.rows.length < 2 : sample.rows.length !== 1))
    throw new Error('Enter one SKU for a single pallet or 2–100 different SKUs for a mixed pallet.');
  const parts = new Set<string>();
  const barcodes = new Set<string>();
  for (const row of sample.rows) {
    if (typeof row.part !== 'string' || !row.part.trim() || row.part.length > 64 ||
        typeof row.barcode !== 'string' || row.barcode.length > 80 || typeof row.labelPhoto !== 'boolean')
      throw new Error('Enter a valid part number and check the barcode.');
    const part = row.part.trim().toUpperCase();
    if (parts.has(part)) throw new Error('Combine duplicate part numbers into one SKU row.');
    parts.add(part);
    // Older offline samples may predate the required barcode field.
    if (row.barcode.trim()) {
      if (barcodes.has(row.barcode.trim())) throw new Error('Each SKU needs a different barcode.');
      barcodes.add(row.barcode.trim());
    }
    if (![row.packages, row.pieces].every(n => Number.isInteger(n) && n > 0 && n <= 1000000))
      throw new Error('Packages and pieces must be positive whole numbers.');
    if (!Number.isInteger(row.visibleLabels) || row.visibleLabels < 0 || row.visibleLabels > row.packages ||
        (sample.packaging === 'boxes' && row.visibleLabels !== row.packages))
      throw new Error('Check the visible label count for ' + row.part + '.');
  }
  return {
    packages: sample.rows.reduce((sum, row) => sum + row.packages, 0),
    pieces: sample.rows.reduce((sum, row) => sum + row.packages * row.pieces, 0)
  };
}
