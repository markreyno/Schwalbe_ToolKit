import { inventoryBrowserUrl } from '../shared/inventoryUrl';
import { registerOverview } from './overview';
import { requestMailto } from '../shared/toolRequest';
import { app, BrowserWindow, ipcMain, Menu, shell } from 'electron';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { registerFreight } from './freight';
import { registerRemoteAccess } from './remoteAccess';
import { attachTrayClose } from './startup';
import { registerAdmin } from './adminHost';
import { registerPalletVision } from './palletvision';
import { registerConnectPwa } from './connectPwa';
import { getPickerWaterBridge, registerPickerWater } from './pickerWater';
import { resolveConnectPwaTools } from './toolPhoneUrls';
import { PhoneTlsManager, startCaTrustServer } from './tls';
import { PythonBridge } from './pythonBridge';
import { registerPalletPrinter } from './palletPrinter';
import { registerUpdates } from './updates';
import type { Operation } from '../shared/protocol';
import { registerMainProcessErrorHandlers } from './mainProcessLog';

let mainWindow: BrowserWindow | null = null;
let bridge: PythonBridge;
// Keep test artifacts and Electron's writable profile inside an explicit test directory.
if (process.env.TOOLKIT_TEST_DATA) app.setPath('userData', process.env.TOOLKIT_TEST_DATA);
const developmentURL = !app.isPackaged ? process.env.VITE_DEV_SERVER_URL : undefined;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180, height: 820, minWidth: 760, minHeight: 620,
    title: 'Schwalbe ToolKit', backgroundColor: '#f5f6f8',
    icon: path.join(__dirname, '../assets/schwalbe.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  Menu.setApplicationMenu(null);
  attachTrayClose(mainWindow);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url === inventoryBrowserUrl(Boolean(developmentURL))) {
      void shell.openExternal(url).catch(() => console.warn('Could not open inventory in the browser.'));
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', event => event.preventDefault());
  mainWindow.webContents.on('render-process-gone', () => bridge.stop());
  mainWindow.webContents.on('did-start-loading', () => bridge.stop());
  mainWindow.on('closed', () => { mainWindow = null; bridge.stop(); });
  if (developmentURL) void mainWindow.loadURL(developmentURL);
  else void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'), process.argv.includes('--freight-pictures') ? { hash: '/tools/freight-pictures' } : {});
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
app.on('second-instance', () => {
  if (mainWindow?.isMinimized()) mainWindow.restore();
  mainWindow?.show();
  mainWindow?.focus();
});
app.whenReady().then(async () => {
  app.setAppUserModelId('com.schwalbe.toolkit');
  registerMainProcessErrorHandlers();
  const command = app.isPackaged ? path.join(process.resourcesPath, 'python', 'toolkit-backend.exe') : (process.env.PYTHON_PATH || 'python');
  bridge = new PythonBridge(command, app.isPackaged ? [] : ['-u', path.join(__dirname, '../python/main.py')], () => {
    mainWindow?.webContents.send('toolkit:backend-failed');
  });
  registerOverview(() => mainWindow);
  ipcMain.handle('toolkit:request-email', (event, subject: string, body: string) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error('Untrusted tool request.');
    if (typeof subject !== 'string' || typeof body !== 'string' || subject.length > 120 || body.length > 1600) throw new Error('Invalid request.');
    return shell.openExternal(requestMailto(subject, body));
  });
  ipcMain.handle('toolkit:inventory-session', async event => {
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error('Untrusted tool request.');
    const apiBase = 'http://127.0.0.1:8080';
    try {
      const key = await readFile(path.join(app.getPath('home'), '.schwalbe-toolkit', 'inventory.key'), 'utf8');
      const response = await fetch(apiBase + '/api/auth/desktop-session', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { 'X-Desktop-Key': key.trim() },
      });
      if (!response.ok) return null;
      const { token, user } = await response.json();
      return user?.role === 'admin' && token ? { apiBase, token, user } : null;
    } catch {
      return null;
    }
  });
  ipcMain.handle('toolkit:request', (event, operation: Operation, sessionId?: string) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error('Untrusted tool request.');
    if (!['counter.open', 'counter.increment', 'counter.close'].includes(operation)) throw new Error('Unsupported operation.');
    if (operation !== 'counter.open' && (typeof sessionId !== 'string' || !/^[a-f0-9-]{36}$/.test(sessionId))) throw new Error('Invalid session.');
    return bridge.request(operation, sessionId);
  });
  registerPalletPrinter(() => mainWindow, bridge);
  registerUpdates(() => mainWindow);
  const tlsManager = new PhoneTlsManager(app.getPath('userData'));
  await tlsManager.load();
  tlsManager.startCertificateMaintenance();
  const caTrust = await startCaTrustServer(() => tlsManager.getCaPem());
  const freight = await registerFreight(() => mainWindow, tlsManager);
  const palletvision = await registerPalletVision(() => mainWindow, tlsManager);
  await registerPickerWater(() => mainWindow);
  const pickerWaterBridge = getPickerWaterBridge();
  await registerConnectPwa(() => mainWindow, tlsManager, {
    toolsForHost: async host => {
      const [freightStatus, palletvisionStatus] = await Promise.all([freight.status(), palletvision.status()]);
      const insecure = tlsManager.getPhoneHttpMode();
      return resolveConnectPwaTools(host, freightStatus, palletvisionStatus, insecure);
    }
  }, pickerWaterBridge);
  app.on('before-quit', () => { void caTrust.close(); });
  void tlsManager.runStartupCertificateCheck();
  await registerRemoteAccess(() => mainWindow);
  await registerAdmin(() => mainWindow);
  createWindow();
  app.on('activate', () => { if (!mainWindow) createWindow(); });
});
}
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => bridge?.stop());
