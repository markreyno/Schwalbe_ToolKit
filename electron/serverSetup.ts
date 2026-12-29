import { app, ipcMain, type BrowserWindow } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { composeArgs, localDatabaseUrl } from './adminControl';
import { docker, hasEngine, hasLinux, installEngine, installLinux, marker, powershell, releaseLinux, run } from './dockerHost';
import { getHostControl, type HostControl } from './hostControl';
import { nextSetupStep, type SetupState } from '../shared/serverSetup';

const folder = () => app.isPackaged ? path.dirname(app.getPath('exe')) : app.getAppPath();
const source = () => app.isPackaged ? path.join(process.resourcesPath, 'server') : path.join(folder(), 'python');
const runtime = (host: HostControl) => path.join(host.directory, 'runtime');
const interpreter = (host: HostControl) => path.join(runtime(host), 'Scripts', 'python.exe');

async function terminal() {
  // Start-Process gives the interactive session its own console and real stdin.
  await run(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference='Stop'; Start-Process -FilePath $PSHOME\\powershell.exe -WorkingDirectory $env:TOOLKIT_APP_DIR -ArgumentList '-NoLogo -NoProfile -NoExit'"],
    'Could not open Windows PowerShell.', 15000, '', { ...process.env, TOOLKIT_APP_DIR: folder() });
}

async function installRuntime(host: HostControl) {
  const message = 'Install Python 3.12 for Windows with the Python launcher or add python.exe to PATH. Reopen ToolKit and try again.';
  const check = ['-c', 'import sys;sys.exit(sys.version_info < (3,11))'];
  const launcher = await run('py.exe', ['-3.12', ...check], message).then(() => true, () => false);
  if (!launcher) await run('python.exe', check, message);
  await run(launcher ? 'py.exe' : 'python.exe', [...(launcher ? ['-3.12'] : []), '-m', 'venv', runtime(host)], message, 120000);
  await run(interpreter(host), ['-m', 'pip', 'install', '--no-input', '-r', path.join(host.webRoot(), 'requirements.txt'),
    '-r', path.join(source(), 'requirements.txt')], 'Python dependency installation failed. Check network access to PyPI.', 1200000);
  await run(interpreter(host), ['-c', 'import fastapi,uvicorn,psycopg,psycopg_pool,jwt,sqlalchemy,openpyxl,multipart,httpx'],
    'The Python environment is incomplete.');
  await writeFile(path.join(runtime(host), 'ready'), '1');
}

function occupied(port: number) {
  return new Promise<boolean>(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port });
    function done(value: boolean) { socket.destroy(); resolve(value); }
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.setTimeout(2000, () => done(true));
  });
}

// Windows taskkill returns before the listener has necessarily released its port.
export async function waitForFreePort(port: number) {
  for (let i = 0; i < 50; i++) {
    if (!await occupied(port)) return;
    await delay(100);
  }
  throw new Error('Port ' + port + ' is still in use. Stop the other website process and try again.');
}

let inventory: ChildProcess | undefined;
let requested = false;
export function inventoryExited() { return requested && !inventory; }
export function stopInventory() {
  requested = false;
  if (inventory?.pid) {
    // Windows venv launchers may have a separate interpreter child.
    const child = spawn('taskkill.exe', ['/pid', String(inventory.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
    child.on('error', () => {});
  }
  inventory = undefined;
}

async function healthy() {
  if (!inventory) return false;
  try {
    const res = await fetch('http://127.0.0.1:8080/api/health', { redirect: 'error', signal: AbortSignal.timeout(2000) });
    const data = await res.json() as { ok?: boolean; database?: string };
    return res.ok && data.ok === true && data.database === 'postgresql' && !!inventory;
  } catch { return false; }
}

export async function startInventory(host: HostControl, url: string) {
  if (await healthy()) return;
  if (inventory || await occupied(8080)) throw new Error('Port 8080 is busy. Stop the existing inventory service first.');
  const child = spawn(interpreter(host), [path.join(source(), 'run_inventory.py')], {
    cwd: source(), windowsHide: true, stdio: 'ignore',
    env: { ...process.env, DATABASE_URL: url, INVENTORY_HOST: '127.0.0.1', INVENTORY_PORT: '8080',
      INVENTORY_DEV: '0', INVENTORY_SECRET: randomBytes(32).toString('hex') }
  });
  inventory = child;
  const clear = () => { if (inventory === child) inventory = undefined; };
  child.once('error', clear);
  child.once('exit', clear);
  for (let i = 0; i < 120 && inventory === child; i++) {
    await delay(500);
    if (await healthy()) { requested = true; return; }
  }
  if (inventory === child) stopInventory();
  throw new Error('Inventory failed its database health check on port 8080. Check the Python environment and PostgreSQL.');
}

async function inspect(host: HostControl): Promise<SetupState> {
  const url = localDatabaseUrl(host.localDatabasePassword);
  const wsl = await hasLinux();
  const engine = wsl && await hasEngine();
  const managed = existsSync(marker(host));
  const running = engine && managed && await docker(host, ['compose', '-f', host.composeFile(), 'ps', '--status', 'running', '--services'])
    .then(output => output.trim().split(/\s+/).includes('postgres'), () => false);
  const ready = existsSync(path.join(runtime(host), 'ready')) && existsSync(interpreter(host)) &&
    await run(interpreter(host), ['-c', 'import fastapi,uvicorn,psycopg,psycopg_pool,jwt,sqlalchemy,openpyxl,multipart,httpx'],
      'Check Python.').then(() => true, () => false);
  const database = running && ready && !!url && await run(interpreter(host),
    ['-c', 'import os,psycopg; psycopg.connect(os.environ["DATABASE_URL"],connect_timeout=3).execute("SELECT 1")'],
    'Database check failed.', 7000, '', { ...process.env, DATABASE_URL: url }).then(() => true, () => false);
  return { folder: folder(), wsl, engine, runtime: ready, managed, database,
    website: host.controller.fastApiReady, inventory: await healthy(),
    customDatabase: !!host.databaseUrl() && host.databaseUrl() !== url };
}

export function registerSetup(window: () => BrowserWindow | null, startWebsite: () => Promise<void>, onDatabaseStarted: () => void) {
  let busy = false;
  app.on('before-quit', () => { stopInventory(); releaseLinux(); });
  ipcMain.handle('toolkit:server-setup', async (event, action: unknown) => {
    const win = window();
    const host = getHostControl();
    if (!win || !host || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame)
      throw new Error('Desktop administration is required.');
    if (process.platform !== 'win32') throw new Error('Server setup requires Windows.');
    if (action === 'terminal') return terminal();
    if (busy) throw new Error('Setup is already running. Check again when it finishes.');
    busy = true;
    try {
      const state = await inspect(host);
      if (action === 'check') return state;
      if (action !== nextSetupStep(state)) throw new Error('Server state changed. Check again before continuing.');
      if (action === 'wsl') await installLinux();
      else if (action === 'engine') await installEngine();
      else if (action === 'runtime') await installRuntime(host);
      else if (action === 'start') {
        const url = localDatabaseUrl(host.localDatabasePassword);
        if (!url || host.snapshot().enabled) throw new Error('Disable remote access and check the local database configuration first.');
        if (!state.database && (state.website || await occupied(5432)))
          throw new Error('An existing database or website is running. Back up your data and stop those services before setup.');
        if (!state.website && await occupied(8787)) throw new Error('Stop the other website using port 8787 first.');
        if (!state.inventory && await occupied(8080)) throw new Error('Stop the other inventory service using port 8080 first.');
        if (!existsSync(path.join(host.webRoot(), 'dist', 'index.html'))) throw new Error('Website build missing. Run npm --prefix web run build or reinstall ToolKit.');
        await docker(host, composeArgs(host.composeFile(), 'start'), true);
        await writeFile(marker(host), '1');
        onDatabaseStarted();
        if (!(await inspect(host)).database) throw new Error('Check the PostgreSQL password and WSL localhost forwarding on port 5432.');
        if (!state.website) await startWebsite();
        await startInventory(host, url);
      } else throw new Error('Unknown setup action.');
      return inspect(host);
    } finally { busy = false; }
  });
}
