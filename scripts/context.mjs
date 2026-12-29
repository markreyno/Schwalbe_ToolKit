#!/usr/bin/env node
// Print a short map of one tool so an editor can open a symbol instead of a whole file.
// Usage: node scripts/context.mjs [area|file] [search]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_OUT = 160;
const LONG = 2000;
const areas = [
  {
    id: 'hub',
    blurb: 'Desktop shell, tool cards, and routes. Hash history so packaged files can navigate.',
    read: ['src/app/router.tsx', 'src/app/toolRegistry.ts', 'src/pages/ToolHub.tsx', 'src/components/*.tsx', 'src/contexts/*.tsx', 'src/main.tsx', 'electron/main.ts', 'electron/preload.ts', 'electron/overview.ts', 'shared/Overview.tsx', 'shared/ToolRequestPage.tsx'],
    markup: ['src/styles.css'],
    tests: ['tests/desktop.spec.ts', 'tests/desktopCollapsibleSections.spec.ts']
  },
  {
    id: 'counter',
    blurb: 'Python owns the session. Electron only forwards counter.open, counter.increment, and counter.close.',
    read: ['src/tools/counter/CounterPage.tsx', 'python/tools/counter.py', 'python/main.py', 'electron/pythonBridge.ts'],
    tests: ['python/tests/test_counter.py'],
    shared: ['tests/desktop.spec.ts']
  },
  {
    id: 'pallet',
    blurb: 'Python builds the label document. Electron discovers printers and submits the job.',
    read: ['src/tools/pallet/PalletPage.tsx', 'python/tools/pallet_labels.py', 'electron/palletPrinter.ts'],
    tests: ['python/tests/test_pallet_labels.py'],
    shared: ['tests/desktop.spec.ts'],
    docs: ['PALLET_LABEL_PRINTER.md']
  },
  {
    id: 'raffle',
    blurb: 'Names stay in the renderer. No Python and no Electron service.',
    read: ['src/tools/raffle/RafflePage.tsx'],
    docs: ['docs/library/uline-raffle.md']
  },
  {
    id: 'picker-water',
    blurb: 'Schedule lives in the renderer store. Electron syncs it for the phone hub.',
    read: ['src/tools/pickerWater/PickerWaterPage.tsx', 'src/tools/pickerWater/store.ts', 'electron/pickerWater.ts', 'electron/pickerWaterBridge.ts', 'shared/pickerWater.ts'],
    tests: ['tests/pickerWater*.spec.ts'],
    docs: ['PICKER_WATER_SCHEDULER.md']
  },
  {
    id: 'freight',
    blurb: 'Phone pictures over the LAN. Electron owns HTTP, folders, and checksums. Python is not involved.',
    read: ['electron/freight.ts', 'electron/freightServer.ts', 'electron/freightValidation.ts', 'electron/freightFolderName.ts', 'electron/freightUploadQueue.js', 'electron/freightSw.js', 'electron/freightMobileInline.js', 'src/tools/freight/FreightPage.tsx'],
    markup: ['electron/freightMobile.ts'],
    skip: ['electron/freightBrand.ts'],
    tests: ['tests/freight*.spec.ts'],
    docs: ['FREIGHT_PICTURES.md']
  },
  {
    id: 'palletvision',
    blurb: 'Phone video upload and measured dimensions. Electron owns the collector server and ffmpeg frames.',
    read: ['src/tools/palletvisionCollector/PalletVisionCollectorPage.tsx', 'electron/palletvision.ts', 'electron/palletvisionServer.ts', 'electron/palletvisionFrames.ts', 'electron/palletvisionMobile.ts', 'electron/palletvisionMobile.js'],
    tests: ['tests/palletvision*.spec.ts'],
    docs: ['docs/PALLETVISION_DATA_COLLECTOR.md']
  },
  {
    id: 'connect-pwa',
    blurb: 'Phone hub that links Freight Pictures and PalletVision. The website page reads the desktop hub. Phone UI is static HTML and JS, not React.',
    read: ['src/tools/connectPwa/ConnectPwaPage.tsx', 'electron/connectPwa.ts', 'electron/connectPwaServer.ts', 'electron/connectPwa/*.ts', 'electron/connectPwa/*.js', 'electron/phoneHubNav.js', 'electron/toolPhoneUrls.ts', 'web/src/tools/connectPwa/*', 'web/api/connect_pwa.py'],
    markup: ['electron/connectPwa/*.html', 'electron/connectPwa/*.css'],
    tests: ['tests/connectPwa*.spec.ts', 'tests/phoneHubNav.spec.ts', 'tests/toolPhoneUrls.spec.ts'],
    docs: ['docs/library/connect-pwa.md']
  },
  {
    id: 'library',
    blurb: 'In-app guides rendered from docs/library. The website has its own copy of the same screens. Edit the guide, not the renderer, for copy changes.',
    read: ['src/tools/library/LibraryPage.tsx', 'src/tools/library/libraryManifest.ts', 'src/tools/library/renderMarkdown.tsx', 'web/src/tools/library/*'],
    docs: ['docs/library/*.md']
  },
  {
    id: 'inventory',
    blurb: 'Desktop and website share the inventory screens. Python under python/inventory owns the count, catalog, and scan logic.',
    read: ['src/tools/inventory/*', 'web/src/tools/inventory/*', 'python/inventory/*.py', 'python/run_inventory.py', 'shared/ProductScanner.tsx', 'shared/ProductBarcodes.tsx', 'shared/CountFolders.tsx', 'shared/AdminScanHistory.tsx', 'electron/phoneInventory.ts', 'electron/connectPwa/inventory.js', 'electron/connectPwa/inventory.queue.js', 'electron/connectPwa/inventory.confirm.js'],
    markup: ['electron/connectPwa/inventory.html'],
    tests: ['python/tests/test_inventory.py', 'tests/phoneInventory.spec.ts'],
    docs: ['docs/library/inventory.md']
  },
  {
    id: 'admin',
    blurb: 'Desktop Administration talks to the FastAPI service. Employee accounts and backups live in web/api.',
    read: ['src/tools/administration/AdministrationPage.tsx', 'src/tools/administration/AutomaticStartup.tsx', 'src/tools/administration/ServerSetup.tsx', 'electron/adminHost.ts', 'electron/adminControl.ts', 'electron/hostControl.ts', 'electron/startup.ts', 'electron/serverSetup.ts', 'shared/admin.ts', 'shared/startup.ts', 'shared/serverSetup.ts', 'web/api/admin.py', 'web/api/admin_auth.py', 'web/api/backup.py', 'web/src/pages/AdminPage.tsx'],
    tests: ['tests/adminControl.node.ts', 'web/tests/test_admin.py'],
    docs: ['docs/administration.md']
  },
  {
    id: 'remote',
    blurb: 'Cloudflare tunnel for the website. Tokens stay in the secret store and must not appear in logs.',
    read: ['src/tools/remoteAccess/RemoteAccessPage.tsx', 'electron/remoteAccess.ts', 'electron/remoteAccessConfig.ts', 'electron/remoteAccessManager.ts', 'electron/cloudflaredBinary.ts', 'electron/secretStore.ts'],
    tests: ['tests/remoteAccessManager.node.ts'],
    docs: ['docs/cloudflare-remote-access.md']
  },
  {
    id: 'tls',
    blurb: 'Phone HTTPS: local CA, Tailscale certs, and the trust-install page. Shared by Freight and PalletVision.',
    read: ['electron/tls/*.ts', 'electron/networkAllowlist.ts', 'shared/networkAllowlist.ts'],
    tests: ['tests/phoneTls.spec.ts', 'tests/certRenewalPolicy.spec.ts', 'tests/helpers/phoneTlsTest.ts'],
    docs: ['docs/library/phone-https.md']
  },
  {
    id: 'web',
    blurb: 'Website and FastAPI catalog. Separate from the Electron window. PostgreSQL via DATABASE_URL or the web/ Docker compose.',
    read: ['web/api/*.py', 'web/src/*.ts', 'web/src/*.tsx', 'web/src/components/*', 'web/src/contexts/*', 'web/src/pages/*', 'web/src/tools/inventory/*', 'web/src/tools/library/*', 'web/src/tools/connectPwa/*'],
    markup: ['web/src/styles.css'],
    tests: ['web/tests/*.py']
  },
  {
    id: 'updates',
    blurb: 'electron-updater. Download and restart both wait for a user action.',
    read: ['electron/updates.ts', 'src/components/AppUpdates.tsx'],
    tests: ['tests/updates.spec.ts']
  }
];

function trunc(text) {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > MAX_OUT ? `${flat.slice(0, MAX_OUT)}…` : flat;
}

function exists(rel) {
  try {
    return statSync(path.join(root, rel)).isFile();
  } catch {
    return false;
  }
}

function expand(glob) {
  if (!glob.includes('*')) return exists(glob) ? [glob] : [];
  const dir = path.posix.dirname(glob);
  const base = globToReg(path.posix.basename(glob));
  let names = [];
  try {
    names = readdirSync(path.join(root, dir), { withFileTypes: true });
  } catch {
    return [];
  }
  return names
    .filter(entry => entry.isFile() && base.test(entry.name) && !/\.(png|ico|webm|mp4|pyc)$/.test(entry.name))
    .map(entry => `${dir}/${entry.name}`)
    .sort();
}

function globToReg(pattern) {
  return new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
}

function readLines(rel) {
  return readFileSync(path.join(root, rel), 'utf8').split(/\r?\n/);
}

function symbols(rel, lines) {
  const found = [];
  const ext = path.extname(rel);
  lines.forEach((line, index) => {
    const head = line.slice(0, 240);
    let name = '';
    if (ext === '.py') {
      const match = /^(?:async\s+def|def|class)\s+([A-Za-z_]\w*)|^ {4}(?:async\s+)?def\s+([A-Za-z_]\w*)/.exec(head);
      if (match) name = match[1] || match[2];
    } else {
      const top = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\*?|class|interface|type|enum)\s+([A-Za-z_]\w*)|^export\s+(?:const|let)\s+([A-Za-z_]\w*)/.exec(head);
      const method = /^ {2}(?:(?:public|private|protected|static|async|readonly|override|get|set|function)\s+)*([A-Za-z_]\w*)\s*(?:<[^>(]+>)?\s*\([^;]*\)\s*(?::\s*[^={]+?)?\s*\{/.exec(head);
      if (top) name = top[1] || top[2];
      else if (method && !['if', 'for', 'while', 'switch', 'catch', 'return', 'function'].includes(method[1])) name = `${method[1]}()`;
    }
    if (name) found.push({ line: index + 1, name });
  });
  return found;
}

function hints(line) {
  const ids = [...line.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1]);
  const classes = [...line.matchAll(/\.([a-zA-Z][\w-]{1,40})\s*\{/g)].map(match => match[1]);
  return { ids: [...new Set(ids)].slice(0, 36), classes: [...new Set(classes)].slice(0, 24) };
}

function windows(line, needle) {
  const lower = line.toLowerCase();
  const target = needle.toLowerCase();
  const hits = [];
  let from = 0;
  while (hits.length < 4) {
    const at = lower.indexOf(target, from);
    if (at < 0) break;
    const start = Math.max(0, at - 60);
    const end = Math.min(line.length, at + target.length + 90);
    hits.push(trunc(line.slice(start, end)));
    from = end;
  }
  return hits;
}

function outlineFile(rel, { markup = false } = {}) {
  const lines = readLines(rel);
  const rows = [`${rel}  ${lines.length} lines`];
  const long = [];
  lines.forEach((line, index) => {
    if (line.length > LONG) long.push({ line: index + 1, chars: line.length, hints: hints(line) });
  });
  if (markup || long.length) {
    for (const entry of long) {
      const bits = [`line ${entry.line} is ${entry.chars} chars`];
      if (entry.hints.ids.length) bits.push(`ids: ${entry.hints.ids.join(', ')}`);
      if (entry.hints.classes.length) bits.push(`classes: ${entry.hints.classes.join(', ')}`);
      rows.push(`  embedded ${bits.join('; ')}`);
    }
    if (markup || long.some(entry => entry.chars > 8000)) rows.push('  search an id or symbol; do not read the long line');
  }
  const named = symbols(rel, lines);
  for (const item of named.slice(0, 60)) rows.push(`  ${item.line} ${item.name}`);
  if (named.length > 60) rows.push(`  +${named.length - 60} more symbols`);
  return rows;
}

function testTitles(rel) {
  const lines = readLines(rel);
  const titles = [];
  lines.forEach((line, index) => {
    const head = line.slice(0, 220);
    const match = /(?:\b(?:test|it)\(\s*['"`]([^'"`]{1,100})|def (test_\w+))/.exec(head);
    if (match) titles.push(`${index + 1} ${match[1] || match[2]}`);
  });
  return { lines: lines.length, titles };
}

function filesOf(area) {
  const read = (area.read ?? []).flatMap(expand);
  const markup = (area.markup ?? []).flatMap(expand);
  const tests = (area.tests ?? []).flatMap(expand);
  const skip = (area.skip ?? []).flatMap(expand);
  return { read, markup, tests, skip };
}

function printArea(area, search) {
  const { read, markup, tests, skip } = filesOf(area);
  if (search) {
    const pool = [...read, ...markup, ...tests];
    const hits = [];
    for (const rel of pool) {
      readLines(rel).forEach((line, index) => {
        if (!line.toLowerCase().includes(search.toLowerCase())) return;
        for (const snippet of windows(line, search)) hits.push(`${rel}:${index + 1}  ${snippet}`);
      });
    }
    const shown = hits.slice(0, 30);
    console.log(`${area.id}  ${hits.length} match${hits.length === 1 ? '' : 'es'} for "${search}"`);
    for (const hit of shown) console.log(hit);
    if (hits.length > shown.length) console.log(`+${hits.length - shown.length} more`);
    if (!hits.length) console.log('no matches in this area');
    return;
  }
  console.log(`${area.id} — ${area.blurb}`);
  console.log('read');
  for (const rel of read) {
    for (const row of outlineFile(rel)) console.log(row);
  }
  if (markup.length) {
    console.log('markup (search; do not read the whole file)');
    for (const rel of markup) {
      for (const row of outlineFile(rel, { markup: true })) console.log(row);
    }
  }
  if (skip.length) {
    console.log('skip');
    for (const rel of skip) {
      const lines = readLines(rel);
      const longest = lines.reduce((max, line) => Math.max(max, line.length), 0);
      console.log(`${rel}  ${lines.length} lines, longest line ${longest} chars`);
    }
  }
  if (tests.length) {
    console.log('tests');
    for (const rel of tests) {
      const info = testTitles(rel);
      console.log(`${rel}  ${info.lines} lines, ${info.titles.length} tests`);
      for (const title of info.titles.slice(0, 20)) console.log(`  ${title}`);
      if (info.titles.length > 20) console.log(`  +${info.titles.length - 20} more`);
    }
  }
  if (area.shared?.length) console.log(`shared e2e, open only a named test: ${area.shared.join(', ')}`);
  if (area.docs?.length) console.log(`docs, only for user-facing copy: ${area.docs.join(', ')}`);
}

function listAreas() {
  console.log('node scripts/context.mjs <area> [search]');
  console.log('Areas:');
  for (const area of areas) console.log(`  ${area.id}  ${area.blurb}`);
  console.log('A second word searches that area and prints a short window around each hit.');
  console.log('Do not read package-lock.json, electron/freightBrand.ts, README.md, PROJECT_BRIEF.md, or docs/library unless the task is that copy.');
}

const [first, second] = process.argv.slice(2);
if (!first) {
  listAreas();
} else if (exists(first) || first.includes('/') || first.includes('*')) {
  const files = expand(first);
  if (!files.length) {
    console.error(`no file ${first}`);
    process.exit(1);
  }
  if (second) {
    printArea({ id: first, read: files }, second);
  } else {
    for (const rel of files) {
      for (const row of outlineFile(rel)) console.log(row);
    }
  }
} else {
  const area = areas.find(item => item.id === first);
  if (!area) {
    console.error(`unknown area ${first}`);
    listAreas();
    process.exit(1);
  }
  printArea(area, second);
}
