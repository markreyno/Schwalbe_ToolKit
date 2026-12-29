export type HostStats = {
  photos: number | null;
  frames: number | null;
  cpu: number | null;
  disk: number | null;
};

export type DatabaseStats = {
  primary: boolean;
  waiting: number;
  used: number;
  capacity: number;
  backupFailed: boolean;
  backup: string | null;
};

export type OverviewStats = {
  host: HostStats | null;
  database: DatabaseStats | null;
  latency: number | null;
};
