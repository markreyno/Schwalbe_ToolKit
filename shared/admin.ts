export const adminPermissions = [
  'services.control',
  'services.logs',
  'database.configure',
  'database.backup',
  'database.restore',
  'database.monitor',
  'remote.control',
  'employees.manage',
  'sessions.manage',
  'audit.read'
] as const;

export type AdminPermission = (typeof adminPermissions)[number];

export const confirmPhrases = {
  start: 'START',
  stop: 'STOP',
  restart: 'RESTART',
  create: 'CREATE',
  save: 'SAVE',
  revoke: 'REVOKE',
  restoreAccess: 'RESTORE',
  migrate: 'MIGRATE',
  backup: 'BACKUP',
  enable: 'ENABLE',
  disable: 'DISABLE',
  bootstrap: 'CREATE ADMIN'
} as const;

export type AdminServiceName = 'postgres' | 'fastapi' | 'tunnel';
export type AdminServiceAction = 'start' | 'stop' | 'restart';

export type PublicDatabase = {
  mode: 'local' | 'remote';
  host: string;
  port: number;
  name: string;
  user: string;
  sslMode: string;
  passwordConfigured: boolean;
};

export type AdminEmployee = {
  id: number;
  email: string;
  displayName: string;
  role: 'admin' | 'employee';
  permissions: string[];
  revoked: boolean;
  createdAt: string;
};

export type AdminSession = {
  id: number;
  email: string;
  source: 'access' | 'password';
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  clientIp: string;
};

export type AuditEvent = {
  id: number;
  actorEmail: string;
  action: string;
  target: string;
  detail: Record<string, unknown>;
  createdAt: string;
};

export type BackupRecord = {
  id: string;
  createdAt: string;
  bytes: number;
  sha256: string;
  verified: boolean;
};

export type BackupSchedule = {
  enabled: boolean;
  hour: number;
  minute: number;
  retentionCount: number;
};

export type ServiceSnapshot = {
  name: AdminServiceName;
  status: 'stopped' | 'starting' | 'running' | 'error';
  detail: string;
};

export type AdminView = {
  signedIn: boolean;
  email: string;
  role: string;
  permissions: string[];
  needsBootstrap: boolean;
  services: ServiceSnapshot[];
  database: PublicDatabase;
  remoteEnabled: boolean;
  remoteStatus: string;
  storage: { databaseBytes: number; tables: { name: string; bytes: number }[] } | null;
  backups: BackupRecord[];
  schedule: BackupSchedule;
  employees: AdminEmployee[];
  sessions: AdminSession[];
  audit: AuditEvent[];
  logTail: string;
};
