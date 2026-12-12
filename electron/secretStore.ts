import { chmod, readFile, writeFile } from 'node:fs/promises';

export type HostSecrets = {
  token: string;
  databaseUrl: string;
  hostVerifier: string;
};

const emptySecrets = (): HostSecrets => ({ token: '', databaseUrl: '', hostVerifier: '' });

export function seal(value: string, encrypt: ((plain: string) => Buffer) | null): string {
  if (!value) return '';
  if (encrypt) return `safe:${encrypt(value).toString('base64')}`;
  return `locked:${Buffer.from(value, 'utf8').toString('base64')}`;
}

export function unseal(value: string, decrypt: ((bytes: Buffer) => string) | null): string {
  if (!value) return '';
  if (value.startsWith('safe:')) {
    if (!decrypt) throw new Error('Saved secrets cannot be unlocked on this computer.');
    return decrypt(Buffer.from(value.slice(5), 'base64'));
  }
  if (value.startsWith('locked:')) return Buffer.from(value.slice(7), 'base64').toString('utf8');
  return value;
}

export async function readHostSecrets(file: string, decrypt: ((bytes: Buffer) => string) | null): Promise<HostSecrets> {
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    return emptySecrets();
  }
  const parsed = JSON.parse(raw) as Partial<Record<keyof HostSecrets, unknown>>;
  return {
    token: unseal(typeof parsed.token === 'string' ? parsed.token : '', decrypt),
    databaseUrl: unseal(typeof parsed.databaseUrl === 'string' ? parsed.databaseUrl : '', decrypt),
    hostVerifier: unseal(typeof parsed.hostVerifier === 'string' ? parsed.hostVerifier : '', decrypt)
  };
}

export async function writeHostSecrets(file: string, secrets: HostSecrets, encrypt: ((plain: string) => Buffer) | null) {
  const body = JSON.stringify({
    token: seal(secrets.token, encrypt),
    databaseUrl: seal(secrets.databaseUrl, encrypt),
    hostVerifier: seal(secrets.hostVerifier, encrypt)
  });
  await writeFile(file, body, { mode: 0o600 });
  await chmod(file, 0o600).catch(() => undefined);
}
