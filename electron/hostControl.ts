import { randomBytes } from 'node:crypto';
import type { RemoteAccessState } from './remoteAccessConfig';
import type { RemoteAccessController, RemoteAccessLaunch } from './remoteAccessManager';

export const hostAdminToken = randomBytes(32).toString('hex');

export type HostLaunchExtras = {
  hostAdminToken: string;
  backupDir: string;
  configDir: string;
  serviceLog: string;
  databaseMode: string;
};

export type HostControl = {
  directory: string;
  logPath: string;
  snapshot: () => RemoteAccessState;
  buildLaunch: (databaseUrl: string, extras: HostLaunchExtras) => RemoteAccessLaunch;
  setDatabaseUrl: (url: string) => Promise<void>;
  setHostVerifier: (verifier: string) => Promise<void>;
  applyEnabled: (enabled: boolean) => Promise<void>;
  controller: RemoteAccessController;
  databaseUrl: () => string;
  localDatabasePassword: string;
  hostVerifier: () => string;
  python: () => string;
  webRoot: () => string;
  composeFile: () => string;
};

let current: HostControl | null = null;

export function setHostControl(value: HostControl) {
  current = value;
}

export function getHostControl() {
  return current;
}
