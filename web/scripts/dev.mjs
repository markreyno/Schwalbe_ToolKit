import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { containerDatabaseUrl, ensurePostgres } from './database.mjs';
import { pythonPath } from './python.mjs';

ensurePostgres();

const root = fileURLToPath(new URL('..', import.meta.url));
const hostKey = randomBytes(32).toString('hex');
const overviewKey = randomBytes(32).toString('hex');
mkdirSync(new URL('../.local/', import.meta.url), { recursive: true, mode: 0o700 });
const privateDir = join(homedir(), '.schwalbe-toolkit');
mkdirSync(privateDir, { recursive: true, mode: 0o700 });
writeFileSync(join(privateDir, 'desktop-admin-key'), hostKey, { mode: 0o600 });
writeFileSync(new URL('../.local/overview-key', import.meta.url), overviewKey, { mode: 0o600 });
const server = spawn(pythonPath(root), ['-m', 'uvicorn', 'api.main:app', '--host', '127.0.0.1', '--port', '8787'], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    TOOLKIT_WEB_ENV: 'development',
    TOOLKIT_HOST_ADMIN_TOKEN: hostKey,
    TOOLKIT_OVERVIEW_KEY: overviewKey,
    DATABASE_URL: containerDatabaseUrl()
  }
});
const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js'], {
  cwd: root,
  stdio: 'inherit',
  env: process.env
});

let closing = false;
function shutdown(code = 0) {
  if (closing) return;
  closing = true;
  server.kill();
  vite.kill();
  process.exit(code);
}

server.on('exit', code => shutdown(code ?? 0));
vite.on('exit', code => shutdown(code ?? 0));
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
