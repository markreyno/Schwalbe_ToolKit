import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pythonPath } from './python.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
if (!process.env.DATABASE_URL?.trim()) {
  console.error('DATABASE_URL is required to start the API.');
  process.exit(1);
}
const port = process.env.PORT || '8787';
const host = process.env.HOST || '127.0.0.1';
const server = spawn(pythonPath(root), ['-m', 'uvicorn', 'api.main:app', '--host', host, '--port', port], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, TOOLKIT_WEB_ENV: 'production' }
});
server.on('exit', code => process.exit(code ?? 0));
process.on('SIGINT', () => server.kill('SIGINT'));
process.on('SIGTERM', () => server.kill('SIGTERM'));
