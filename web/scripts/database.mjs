import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const secretDir = fileURLToPath(new URL('../.local/', import.meta.url));
const secretFile = fileURLToPath(new URL('../.local/postgres-password', import.meta.url));

export function localDatabasePassword() {
  const fromEnv = process.env.POSTGRES_PASSWORD?.trim() ?? '';
  if (/^[A-Za-z0-9]{24,128}$/.test(fromEnv)) return fromEnv;
  mkdirSync(secretDir, { recursive: true, mode: 0o700 });
  if (existsSync(secretFile)) {
    const saved = readFileSync(secretFile, 'utf8').trim();
    if (/^[A-Za-z0-9]{24,128}$/.test(saved)) return saved;
  }
  const created = randomBytes(24).toString('hex');
  writeFileSync(secretFile, `${created}\n`, { mode: 0o600 });
  return created;
}

export function containerDatabaseUrl() {
  const configured = process.env.DATABASE_URL?.trim();
  if (configured) return configured;
  return `postgresql://schwalbe:${localDatabasePassword()}@127.0.0.1:5432/schwalbe_toolkit`;
}

export function ensurePostgres() {
  if (process.env.DATABASE_URL?.trim()) return;
  const result = spawnSync('docker', ['compose', 'up', '-d', '--wait'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, POSTGRES_PASSWORD: localDatabasePassword() }
  });
  if (result.error) {
    console.error('Docker is required to start PostgreSQL. Start Docker, or set DATABASE_URL to another server.');
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}
