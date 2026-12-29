type Removal = {
  area: string; bay: string; counter_name?: string; scanned_at?: string;
  packages?: number; pieces?: number; part_number?: string; code?: string;
};
export function confirmRemoval(scan: Removal, part?: string): Promise<boolean>;
