import { confirmRemoval } from './inventory.confirm.js';

// Persist each request before sending it. Separate keys keep tabs from overwriting
// each other, and the server receipt makes a lost acknowledgement safe to retry.
export function prepareScan(items, area, bay, code, key) {
  const match = items.find(item => item.barcodes?.some(label => label.barcode === code))
    || items.find(item => item.part_number.toLowerCase() === code.toLowerCase());
  const base = { area, code, idempotency_key: key };
  if (!match) {
    // Only short numeric bays can be recognized without contacting the server.
    return { ...base, bay: '', mode: /^[0-9]{1,4}$/.test(code) ? 'bay' : 'auto' };
  }
  if (!bay) throw new Error('Scan a bay first. Then rescan ' + code + '.');
  if (match.locked) throw new Error(match.part_number + ' is locked. Scan not saved.');
  const label = match.barcodes?.find(label => label.barcode === code);
  return { ...base, bay, mode: 'product', part_number: match.part_number, pieces: label?.pieces ?? 1 };
}

export function describe(scan) {
  const place = scan.area.replace('_', ' ') + ' · Bay ' + (scan.bay || scan.code);
  return scan.mode === 'product' ? place + ' · ' + scan.part_number + ' × ' + scan.pieces
    : scan.mode === 'bay' ? place : 'Unverified code · ' + scan.code;
}

export function openQueue(counter, list, send, changed, saved, refresh) {
  if (!counter || !list) throw new Error('Reconnect and reopen the list before counting.');
  const prefix = 'inventory.pending.v1:' + counter + ':' + list + ':';
  const rows = [];
  let running = false, stopped = false, waiting = '', fault = '';
  const key = row => prefix + row.scan.idempotency_key;
  const report = () => {
    if (!stopped) changed({ rows: rows.slice(), running, waiting, fault });
  };
  function persist(row) {
    try {
      localStorage.setItem(key(row), JSON.stringify(row));
    } catch {
      throw new Error('Device storage unavailable or full. Scan not saved. Reconnect and sync before continuing.');
    }
  }
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(prefix)) {
        const row = JSON.parse(localStorage.getItem(k));
        if (key(row) !== k || row.scan.counter_id !== counter) throw new Error();
        rows.push(row);
      }
    }
    rows.sort((a, b) => a.order - b.order);
  } catch {
    fault = 'Cannot read saved scans. Check device storage before continuing.';
  }

  function remove(row) {
    localStorage.removeItem(key(row));
    rows.splice(rows.indexOf(row), 1);
  }
  async function sync(retry = false) {
    if (running || stopped || fault || !rows.length) return;
    running = true;
    waiting = '';
    const review = retry ? new Set(rows.filter(r => r.error)) : new Set();
    report();
    let updated = false;
    try {
      while (!stopped) {
        const row = rows.find(r => !r.error || review.has(r));
        if (!row) break;
        if (review.delete(row)) {
          delete row.error;
          persist(row);
        }
        let result;
        try {
          result = await send(row.scan);
          if (!result || !(result.switched ? result.bay : result.part_number)) throw new Error();
        } catch (err) {
          const status = err.status;
          if (!status || status >= 500 || [408, 429, 401, 403].includes(status)) {
            waiting = status === 401 || status === 403 ? 'Sign back in as the original counter.'
              : 'Connection unavailable. Retrying automatically.';
            break;
          }
          row.error = String(err.message || 'Scan rejected.');
          persist(row);
          report();
          continue;
        }
        remove(row);
        updated = true;
        if (!stopped) saved(result, row.scan);
        report();
      }
    } catch {
      fault = 'Sync interrupted. Reopen this list on this device to recover saved scans.';
    } finally {
      running = false;
      report();
      if (updated && !stopped) refresh();
    }
  }
  // A rejected request must not loop until the counter explicitly retries it.
  const retry = () => { if (rows.some(r => !r.error)) void sync(); };
  const timer = setInterval(retry, 10000);
  window.addEventListener('online', retry);
  report();
  retry();
  return {
    add(input) {
      if (fault || stopped) throw new Error(fault || 'Reopen the list.');
      if (rows.length >= 500) throw new Error('500 pending scans. Reconnect before continuing. Last scan not saved.');
      const row = { scan: { ...input, counter_id: counter },
        order: Math.max(Date.now(), (rows.at(-1)?.order || 0) + 1) };
      persist(row);
      rows.push(row);
      report();
      if (!waiting) void sync();
    },
    retry: () => sync(true),
    async dismiss(row) {
      if (running || !row.error || !rows.includes(row)) return;
      if (await confirmRemoval(row.scan) && !stopped && !running && row.error && rows.includes(row)) {
        remove(row);
        report();
      }
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener('online', retry);
    }
  };
}
