import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { confirmPhrases, type PublicDatabase } from '../shared/admin.ts';

const sslModes = new Set(['disable', 'require', 'verify-ca', 'verify-full']);
const localPasswordPattern = /^[A-Za-z0-9]{24,128}$/;

export function localDatabaseUrl(password: string): string | null {
  if (!localPasswordPattern.test(password)) return null;
  return `postgresql://schwalbe:${password}@127.0.0.1:5432/schwalbe_toolkit`;
}

export function createVerifier(password: string): string {
  const salt = randomBytes(16);
  const digest = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('hex')}$${digest.toString('hex')}`;
}

export function checkVerifier(password: string, stored: string): boolean {
  try {
    const [scheme, n, r, p, salt, digest] = stored.split('$');
    if (scheme !== 'scrypt') return false;
    const calc = scryptSync(password, Buffer.from(salt, 'hex'), 32, { N: Number(n), r: Number(r), p: Number(p) });
    const expected = Buffer.from(digest, 'hex');
    return calc.length === expected.length && timingSafeEqual(calc, expected);
  } catch {
    return false;
  }
}

export function buildDatabaseUrl(input: { mode: 'local' | 'remote'; host: string; port: number; database: string; user: string; password: string; sslMode: string }): string | null {
  if (input.mode === 'local') return localDatabaseUrl(input.password);
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(input.host) || input.host.includes('..') || input.host.startsWith('.')) return null;
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) return null;
  if (!/^[A-Za-z0-9_-]{1,63}$/.test(input.database) || !/^[A-Za-z0-9._-]{1,63}$/.test(input.user)) return null;
  if (!sslModes.has(input.sslMode)) return null;
  if (!input.password || /[\r\n\0]/.test(input.password)) return null;
  const url = new URL('postgresql://localhost');
  url.hostname = input.host;
  url.port = String(input.port);
  url.username = input.user;
  url.password = input.password;
  url.pathname = `/${input.database}`;
  url.searchParams.set('sslmode', input.sslMode);
  return url.toString();
}

export function describeDatabase(url: string): PublicDatabase {
  if (!url) {
    return { mode: 'local', host: '127.0.0.1', port: 5432, name: 'schwalbe_toolkit', user: 'schwalbe', sslMode: 'disable', passwordConfigured: true };
  }
  let parsed: URL;
  try { parsed = new URL(url); } catch {
    return { mode: 'remote', host: '', port: 5432, name: '', user: '', sslMode: 'require', passwordConfigured: false };
  }
  const local = !parsed.hostname || parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  if (local) {
    return { mode: 'local', host: '127.0.0.1', port: Number(parsed.port || 5432), name: 'schwalbe_toolkit', user: 'schwalbe', sslMode: 'disable', passwordConfigured: true };
  }
  return {
    mode: 'remote',
    host: parsed.hostname,
    port: Number(parsed.port || 5432),
    name: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
    user: decodeURIComponent(parsed.username),
    sslMode: parsed.searchParams.get('sslmode') || 'require',
    passwordConfigured: Boolean(parsed.password)
  };
}

export function composeArgs(composeFile: string, action: 'start' | 'stop' | 'restart'): string[] {
  if (action === 'start') return ['compose', '-f', composeFile, 'up', '-d', '--wait'];
  if (action === 'stop') return ['compose', '-f', composeFile, 'stop'];
  return ['compose', '-f', composeFile, 'restart'];
}

export function expectedConfirm(action: string, backupId = ''): string | null {
  if (action === 'restore') return backupId || null;
  const phrases = confirmPhrases as Record<string, string>;
  return phrases[action] ?? null;
}

export function confirmMatches(action: string, confirm: unknown, backupId = ''): boolean {
  const expected = expectedConfirm(action, backupId);
  return typeof confirm === 'string' && expected !== null && confirm === expected;
}
