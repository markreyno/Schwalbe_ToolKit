export type Role = "admin" | "employee";

export type InventoryUser = {
  id: string;
  username: string;
  display_name: string;
  role: Role;
  active: boolean;
};

export type Session = { apiBase: string; token: string; user: InventoryUser };

export type AreaCode = "WH1_BS" | "WH1_OS" | "WH2_BS" | "WH2_OS";

export const AREAS: { code: AreaCode; label: string; hint: string }[] = [
  { code: "WH1_BS", label: "WH1 BS", hint: "Bulk racks" },
  { code: "WH1_OS", label: "WH1 OS", hint: "Open shelves" },
  { code: "WH2_BS", label: "WH2 BS", hint: "Bulk racks" },
  { code: "WH2_OS", label: "WH2 OS", hint: "Open shelves" },
];

export type LocationRecord = {
  id: string;
  barcode: string;
  area: AreaCode;
  area_label: string;
  kind: "rack" | "shelf";
  storage: "pallet" | "loose";
  created: boolean;
  warning?: string;
  pallets: { id: string; part_number: string; description: string; quantity: number; slot_label: string }[];
  loose: { id: string; part_number: string; description: string; quantity: number }[];
};

export type Product = {
  barcodes?: { barcode: string; product_name: string; pieces: number }[];
  part_number: string;
  description: string;
  product_name: string;
  expected_qty?: number;
};

export type CountLocation = { barcode: string; area_label: string; kind: string; pallet_key: string; quantity: number; team_name: string };

export function placeLabel(row: CountLocation) {
  if (row.kind === "unfound" || !row.barcode) return "Not found";
  const place = [row.area_label, row.barcode].filter(Boolean).join(" ");
  return row.kind === "pallet" && row.pallet_key ? `${place} pallet ${row.pallet_key}` : place;
}

export type BayScanLog = {
  counter_name?: string;
  id: string;
  area: string;
  bay: string;
  code: string;
  pieces: number;
  packages: number;
  scanned_at: string;
  version: number;
  editable: boolean;
};

export type CountItem = {
  scans?: BayScanLog[];
  product_name?: string;
  barcodes?: Product["barcodes"];
  part_number: string;
  description: string;
  counted: boolean;
  actual_qty: number | null;
  expected_qty?: number;
  variance?: number | null;
  locked?: boolean;
  locked_at?: string | null;
  locked_by_name?: string | null;
  can_lock?: boolean;
  can_unlock?: boolean;
  locations: CountLocation[];
  teams: string[];
};

export type CountList = {
  folder_id?: string | null;
  folder_name?: string;
  id: string;
  name: string;
  status: string;
  hide_expected: boolean;
  show_expected?: boolean;
  part_count?: number;
  counted_count?: number;
  totals?: { parts: number; counted: number; uncounted: number; discrepancies?: number };
  items?: CountItem[];
};

export type AuditItem = { id: number; created_at: string; actor_name: string; role: string; action: string; summary: string };

export function formatWhen(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  // dateStyle cannot be combined with timeZoneName in every browser.
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}
