import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { containerDatabaseUrl, ensurePostgres } from './database.mjs';
import { pythonPath } from './python.mjs';

ensurePostgres();

const root = fileURLToPath(new URL('..', import.meta.url));
const result = spawnSync(pythonPath(root), ['-m', 'pytest', 'tests', '-q'], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    DATABASE_URL: process.env.DATABASE_URL?.trim() || containerDatabaseUrl
  }
});
process.exit(result.status ?? 1);
