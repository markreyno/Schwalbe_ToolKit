import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const containerDatabaseUrl = 'postgresql://schwalbe:schwalbe@127.0.0.1:5432/schwalbe_toolkit';

const root = fileURLToPath(new URL('..', import.meta.url));

export function ensurePostgres() {
  if (process.env.DATABASE_URL?.trim()) return;
  const result = spawnSync('docker', ['compose', 'up', '-d', '--wait'], {
    cwd: root,
    stdio: 'inherit'
  });
  if (result.error) {
    console.error('Docker is required to start PostgreSQL. Start Docker, or set DATABASE_URL to another server.');
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}
