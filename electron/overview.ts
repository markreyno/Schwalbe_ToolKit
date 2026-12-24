import { app, ipcMain, type BrowserWindow } from 'electron';
import { promises as fs } from 'node:fs';
import { cpus } from 'node:os';
import path from 'node:path';
import { getHostControl, hostAdminToken } from './hostControl';
import type { HostStats, OverviewStats } from '../shared/overviewStats';

type Totals = { day: string; photos: number; frames: number };
const file = () => path.join(app.getPath('userData'), 'overview-today.json');
export const localDay = () => new Date().toDateString();
let pending = Promise.resolve();

async function totals(day: string): Promise<Totals> {
  try {
    const saved = JSON.parse(await fs.readFile(file(), 'utf8'));
    if (saved.day === day) return saved;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return { day, photos: 0, frames: 0 };
}

export function recordActivity(key: 'photos' | 'frames', amount: number, day = localDay()) {
  pending = pending.then(async () => {
    if (day !== localDay()) return;
    const next = await totals(day);
    next[key] = Math.max(0, next[key] + amount);
    await fs.writeFile(file() + '.tmp', JSON.stringify(next));
    await fs.rename(file() + '.tmp', file());
  }).catch(() => console.warn('Could not update daily overview totals.'));
  return pending;
}

function cpuTimes() {
  return cpus().reduce((sum, { times }) => ({
    idle: sum.idle + times.idle,
    total: sum.total + Object.values(times).reduce((n, value) => n + value, 0),
  }), { idle: 0, total: 0 });
}
let previous = cpuTimes();
let sampled = Date.now();
let cpu: number | null = null;

export async function hostStats(): Promise<HostStats> {
  if (Date.now() - sampled >= 1000) {
    const next = cpuTimes();
    const elapsed = next.total - previous.total;
    cpu = elapsed > 0 ? Math.round(100 * (1 - (next.idle - previous.idle) / elapsed)) : null;
    previous = next;
    sampled = Date.now();
  }
  await pending;
  const counts = await totals(localDay()).catch(() => null);
  const volume = await fs.statfs(app.getPath('userData')).catch(() => null);
  return {
    photos: counts?.photos ?? null, frames: counts?.frames ?? null, cpu,
    disk: volume?.blocks ? Math.round(100 * (1 - volume.bfree / volume.blocks)) : null,
  };
}

export function registerOverview(window: () => BrowserWindow | null) {
  ipcMain.handle('toolkit:overview', async (event): Promise<OverviewStats> => {
    const win = window();
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) throw new Error('Untrusted request.');
    const host = await hostStats();
    try {
      const headers: Record<string, string> = {};
      if (getHostControl()?.controller.fastApiReady) headers['x-toolkit-host-admin'] = hostAdminToken;
      else if (!app.isPackaged) headers['x-overview-key'] = (await fs.readFile(path.join(app.getAppPath(), 'web/.local/overview-key'), 'utf8')).trim();
      else return { host, database: null, latency: null };
      const start = performance.now();
      const response = await fetch('http://127.0.0.1:8787/api/admin/overview', {
        headers, redirect: 'error', signal: AbortSignal.timeout(4000),
      });
      if (!response.ok) throw new Error();
      return { host, database: await response.json(), latency: Math.round(performance.now() - start) };
    } catch {
      return { host, database: null, latency: null };
    }
  });
}
