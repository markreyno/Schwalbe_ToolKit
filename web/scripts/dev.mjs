import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { containerDatabaseUrl, ensurePostgres } from './database.mjs';
import { pythonPath } from './python.mjs';

ensurePostgres();

const root = fileURLToPath(new URL('..', import.meta.url));
const server = spawn(pythonPath(root), ['-m', 'uvicorn', 'api.main:app', '--host', '127.0.0.1', '--port', '8787'], {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    TOOLKIT_WEB_ENV: 'development',
    DATABASE_URL: process.env.DATABASE_URL?.trim() || containerDatabaseUrl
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
