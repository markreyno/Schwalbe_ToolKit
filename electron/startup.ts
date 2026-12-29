import { app, ipcMain, Menu, Tray, type BrowserWindow } from 'electron';
import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseStartup, startupDefaults, startupPlan, type StartupView } from '../shared/startup';
import { localDatabaseUrl } from './adminControl';
import { marker } from './dockerHost';
import { getHostControl } from './hostControl';
import { inventoryExited, startInventory } from './serverSetup';

let tray: Tray | undefined;
let quitting = false;
let options = { ...startupDefaults };

export function allowExit() { quitting = true; }

export function attachTrayClose(win: BrowserWindow) {
  win.on('close', event => {
    if (quitting || !options.tray || !tray || tray.isDestroyed()) return;
    event.preventDefault();
    win.hide();
  });
}

function configureTray(window: () => BrowserWindow | null, enabled: boolean) {
  if (!enabled) {
    if (tray && !window()?.isVisible()) window()?.show();
    tray?.destroy();
    tray = undefined;
    return;
  }
  if (tray) return;
  const show = () => {
    const win = window();
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };
  tray = new Tray(path.join(__dirname, '../assets/schwalbe.ico'));
  tray.setToolTip('Schwalbe ToolKit');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open ToolKit', click: show },
    { type: 'separator' },
    { label: 'Quit ToolKit and stop hosting', click: () => app.quit() }
  ]));
  tray.on('click', show);
}

type Actions = {
  startDatabase: () => Promise<void>;
  databaseRunning: () => Promise<boolean>;
  startWebsite: () => Promise<void>;
};

export async function registerStartup(window: () => BrowserWindow | null, actions: Actions) {
  const host = getHostControl();
  if (!host) throw new Error('Host settings are unavailable.');
  const file = path.join(host.directory, 'startup.json');
  const loginSupported = app.isPackaged && process.platform === 'win32';
  const login = () => loginSupported && app.getLoginItemSettings().openAtLogin;
  let message = '';
  let saving = false;
  let running = false;
  let databaseWanted = false;
  let websitePending = false;
  let inventoryPending = false;
  let timer: NodeJS.Timeout | undefined;
  const localUrl = localDatabaseUrl(host.localDatabasePassword);
  const usesLocal = () => !host.databaseUrl() || host.databaseUrl() === localUrl;
  const view = (): StartupView => ({ options: { ...options, login: login() }, loginSupported, message });
  if (existsSync(file)) {
    try { options = parseStartup(JSON.parse(await readFile(file, 'utf8'))); }
    catch { message = 'Could not read startup settings. Review and save them again.'; }
  }
  host.controller.reconnect = options.tunnel;
  try { configureTray(window, options.tray); }
  catch { options.tray = false; message = 'The system tray is unavailable. Closing ToolKit will exit.'; }
  app.on('before-quit', () => { allowExit(); clearInterval(timer); });
  ipcMain.handle('toolkit:startup', async (event, input?: unknown) => {
    const win = window();
    if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame)
      throw new Error('Desktop administration is required.');
    if (input === undefined) return view();
    if (saving) throw new Error('Startup settings are being saved.');
    const next = parseStartup(input);
    if (next.login && !loginSupported) throw new Error('Windows sign-in requires the installed app.');
    const previousLogin = login();
    saving = true;
    try {
      await writeFile(file + '.tmp', JSON.stringify(next), { mode: 0o600 });
      configureTray(window, next.tray);
      if (next.login !== previousLogin) {
        app.setLoginItemSettings({ openAtLogin: next.login, enabled: next.login });
        if (login() !== next.login) throw new Error('Check Windows Settings → Apps → Startup for ToolKit.');
      }
      await rename(file + '.tmp', file);
      options = next;
      host.controller.reconnect = next.tunnel;
      return view();
    } catch (error) {
      configureTray(window, options.tray);
      if (loginSupported && login() !== previousLogin) app.setLoginItemSettings({ openAtLogin: previousLogin, enabled: previousLogin });
      throw error;
    } finally { saving = false; }
  });

  let databasePaused = false;
  const plan = startupPlan(options, host.snapshot().enabled);
  databaseWanted = plan.postgres;
  websitePending = plan.website !== 'off';
  inventoryPending = plan.inventory;
  let firstDatabaseStart = true;

  async function resume(initial: boolean) {
    if (!host || running || quitting || databasePaused || (!initial && !options.recover)) return;
    running = true;
    const errors: string[] = [];
    const attempt = async (label: string, task: () => Promise<void>) => {
      try { await task(); }
      catch (error) { errors.push(label + ' — ' + (error instanceof Error ? error.message : 'Startup failed.')); }
    };
    try {
      if (initial && host.snapshot().enabled && !options.tunnel) await host.applyEnabled(false);
      if (databaseWanted && usesLocal()) {
        await attempt('PostgreSQL', async () => {
          if (!existsSync(marker(host))) throw new Error('Finish Server setup before automatic startup.');
          if (firstDatabaseStart || !await actions.databaseRunning()) {
            if (!quitting && databaseWanted) await actions.startDatabase();
            firstDatabaseStart = false;
          }
        });
        if (errors.length) return;
      }
      if (quitting || databasePaused) return;
      // A stopped controller is idle. Only retry a failed process or an
      // outstanding startup request, never a deliberate Remote access stop.
      if ((websitePending || host.controller.phase === 'error') && !host.controller.fastApiReady &&
          !['starting', 'reconnecting'].includes(host.controller.phase)) {
        await attempt('Website', async () => {
          if (host.snapshot().enabled) {
            if (!options.tunnel) return;
            await host.applyEnabled(true);
          } else await actions.startWebsite();
          if (!host.controller.fastApiReady) throw new Error(host.controller.error || 'The website did not start.');
        });
      }
      if (host.controller.fastApiReady) websitePending = false;
      if (!quitting && !databasePaused && (inventoryPending || inventoryExited())) {
        await attempt('Inventory', async () => {
          const url = host.databaseUrl() || localUrl;
          if (!url || !existsSync(path.join(host.directory, 'runtime', 'ready')))
            throw new Error('Prepare Python services in Server setup first.');
          await startInventory(host, url);
          inventoryPending = false;
        });
      }
    } catch { errors.push('Could not resume hosting. Check Remote access and Server setup.'); }
    finally {
      running = false;
      message = errors.join(' ') || (initial ? message : '');
    }
  }

  return {
    begin() {
      void resume(true);
      timer = setInterval(() => void resume(false), 30000);
    },
    database(active: boolean) {
      databasePaused = !active;
      databaseWanted = active;
      firstDatabaseStart = false;
      if (!active) { websitePending = false; inventoryPending = false; }
    },
    websiteStopped() { websitePending = false; }
  };
}
