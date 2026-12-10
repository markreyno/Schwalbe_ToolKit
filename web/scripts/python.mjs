import { existsSync } from 'node:fs';
import path from 'node:path';

export function pythonPath(root) {
  const candidates = [
    process.env.PYTHON_PATH,
    path.join(root, '.venv', 'bin', 'python'),
    path.join(root, '.venv', 'Scripts', 'python.exe')
  ].filter(Boolean);
  return candidates.find(candidate => existsSync(candidate)) || (process.platform === 'win32' ? 'python' : 'python3');
}
