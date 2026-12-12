export type RemoteSettings = {
  publicOrigin: string;
  teamDomain: string;
  accessAud: string;
  employeeDomain: string;
  adminEmails: string;
  accessTested: boolean;
  enabled: boolean;
  cloudflaredPath: string;
};

const teamDomain = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.cloudflareaccess\.com$/;
const email = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const aud = /^[A-Za-z0-9][A-Za-z0-9-]{7,128}$/;
const tunnelToken = /^[A-Za-z0-9+/=._-]{20,4096}$/;

export function publicOrigin(value: string): string | null {
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/' || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.cloudflareaccess.com')) return null;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(':')) return null;
  if (!/^[a-z0-9.-]+$/.test(host) || !host.includes('.') || host.includes('..')) return null;
  return `https://${host}`;
}

export function normalizeTeamDomain(value: string): string | null {
  const host = value.trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/$/, '');
  return teamDomain.test(host) ? host : null;
}

export function normalizeAud(value: string): string | null {
  const trimmed = value.trim();
  return aud.test(trimmed) ? trimmed : null;
}

export function normalizeEmployeeDomain(value: string): string | null {
  const domain = value.trim().toLowerCase().replace(/^@/, '');
  if (!domain) return '';
  if (domain.length > 253 || domain.includes('..') || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return null;
  return domain;
}

export function normalizeAdminEmails(value: string): string[] | null {
  const items = value.split(/[,;\s]+/).map(item => item.trim().toLowerCase()).filter(Boolean);
  if (items.length > 50 || items.some(item => item.length > 254 || !email.test(item))) return null;
  return [...new Set(items)];
}

export function normalizeTunnelToken(value: string): string | null {
  const trimmed = value.trim();
  return tunnelToken.test(trimmed) ? trimmed : null;
}

export function normalizeDatabaseUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return 'postgresql:///schwalbe_toolkit';
  if (trimmed.length > 2000 || /[\r\n\0\s]/.test(trimmed) || !/^postgres(ql)?:\/\//.test(trimmed)) return null;
  return trimmed;
}

export function enablementError(settings: RemoteSettings, extras: { tokenConfigured: boolean; cloudflaredInstalled: boolean }): string | null {
  if (!settings.accessTested) return 'Test Cloudflare Access with an employee account and a rejected account before enabling remote access.';
  if (!publicOrigin(settings.publicOrigin)) return 'Enter the https address of the dedicated toolkit subdomain.';
  if (!normalizeTeamDomain(settings.teamDomain)) return 'Enter the Cloudflare Access team domain, such as schwalbe.cloudflareaccess.com.';
  if (!normalizeAud(settings.accessAud)) return 'Enter the Cloudflare Access application audience tag.';
  if (normalizeEmployeeDomain(settings.employeeDomain) !== settings.employeeDomain || !settings.employeeDomain) return 'Enter the employee email domain that may use the website.';
  const admins = normalizeAdminEmails(settings.adminEmails);
  if (!admins?.length) return 'Enter at least one administrator email.';
  if (!admins.every(item => item.endsWith(`@${settings.employeeDomain}`))) return 'Administrator emails must use the employee email domain.';
  if (!extras.tokenConfigured) return 'Save the named tunnel token on this computer before enabling remote access.';
  if (!extras.cloudflaredInstalled) return 'Install cloudflared on this computer before enabling remote access.';
  return null;
}

export type RemoteAccessState = {
  enabled: boolean;
  status: 'off' | 'starting' | 'connected' | 'reconnecting' | 'error';
  websiteUrl: string;
  hostname: string;
  teamDomain: string;
  accessAud: string;
  employeeDomain: string;
  adminEmails: string;
  tokenConfigured: boolean;
  databaseConfigured: boolean;
  cloudflaredPath: string;
  cloudflaredInstalled: boolean;
  fastApiReady: boolean;
  accessTested: boolean;
  error: string;
  logTail: string;
};

export function remoteAccessState(state: RemoteAccessState): RemoteAccessState {
  return {
    enabled: state.enabled,
    status: state.status,
    websiteUrl: state.websiteUrl,
    hostname: state.hostname,
    teamDomain: state.teamDomain,
    accessAud: state.accessAud,
    employeeDomain: state.employeeDomain,
    adminEmails: state.adminEmails,
    tokenConfigured: state.tokenConfigured,
    databaseConfigured: state.databaseConfigured,
    cloudflaredPath: state.cloudflaredPath,
    cloudflaredInstalled: state.cloudflaredInstalled,
    fastApiReady: state.fastApiReady,
    accessTested: state.accessTested,
    error: state.error,
    logTail: state.logTail
  };
}
