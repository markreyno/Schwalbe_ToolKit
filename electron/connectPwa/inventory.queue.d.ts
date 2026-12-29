export type Scan = {
  area: string; code: string; bay: string; idempotency_key: string;
  mode: 'auto' | 'bay' | 'product'; part_number?: string; pieces?: number;
};
type Item = { part_number: string; locked?: boolean; barcodes?: { barcode: string; pieces: number }[] };
type Row = { scan: Scan; error?: string; order: number };
export type QueueState = { rows: Row[]; running: boolean; waiting: string; fault: string };
export function describe(scan: Scan): string;
export function prepareScan(items: Item[], area: string, bay: string, code: string, key: string): Scan;
export function openQueue<T>(counter: string, list: string, send: (scan: Scan) => Promise<T>,
  changed: (state: QueueState) => void, saved: (result: T, scan: Scan) => void, refresh: () => void):
  { add(scan: Scan): void; retry(): Promise<void>; dismiss(row: Row): Promise<void>; stop(): void };
