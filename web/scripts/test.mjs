import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { pythonPath } from './python.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const result = spawnSync(pythonPath(root), ['-m', 'pytest', 'tests', '-q'], {
  cwd: root,
  stdio: 'inherit',
  env: process.env
});
process.exit(result.status ?? 1);
