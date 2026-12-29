import type { IncomingMessage, ServerResponse } from 'node:http';

import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import pathModule from 'node:path';

// Connect PWA enforces private-network HTTPS before routing here. Each phone
// has a separate counter identity. No website session or desktop admin token.
export async function phoneInventory(req: IncomingMessage, res: ServerResponse, path: string, read: () => Promise<unknown>) {
  function reply(status: number, data: unknown) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(data));
  }
  const write = req.method === 'POST' || req.method === 'PATCH';
  const allowed = req.method === 'PATCH'
    ? /^count-lists\/[a-f0-9-]{36}\/scans\/[a-f0-9-]{36}$/
    : req.method === 'POST'
      ? /^count-lists\/[a-f0-9-]{36}\/(scan|lock|unlock)$/
      : /^count-lists(\/[a-f0-9-]{36})?$/;
  if ((!write && req.method !== 'GET') || !allowed.test(path)) return reply(404, { error: 'Unknown inventory action.' });
  if (write && (req.headers.origin !== 'https://' + req.headers.host || req.headers['content-type'] !== 'application/json')) {
    return reply(403, { error: 'Open Inventory from the phone hub.' });
  }
  const existing = req.headers.cookie?.match(/(?:^|;\s*)__Host-toolkit-counter=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (!existing && (write || path !== 'count-lists')) return reply(403, { error: 'Reopen the list from the phone hub with cookies enabled.' });
  const device = existing ?? randomBytes(32).toString('hex');
  if (!existing) res.setHeader('Set-Cookie', '__Host-toolkit-counter=' + device + '; Path=/; Max-Age=31536000; Secure; HttpOnly; SameSite=Strict');
  const identity = createHash('sha256').update(device).digest('hex');
  let body;
  try {
    if (write) body = JSON.stringify(await read());
  } catch {
    return reply(400, { error: 'Invalid inventory request.' });
  }
  try {
    const key = (await readFile(pathModule.join(homedir(), '.schwalbe-toolkit', 'inventory-web.key'), 'ascii')).trim();
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Inventory key unavailable');
    const headers = {
      'content-type': 'application/json', 'x-inventory-key': key,
      'x-inventory-role': 'employee', 'x-inventory-subject': 'phone:' + identity,
      'x-inventory-name': encodeURIComponent('Phone ' + identity.slice(0, 8).toUpperCase())
    };
    const route = path + (path === 'count-lists' ? '?scope=available' : '');
    const response = await fetch('http://127.0.0.1:8080/api/' + route, {
      method: req.method, headers, body, redirect: 'error', signal: AbortSignal.timeout(20000)
    });
    const data = await response.json();
    if (!response.ok) return reply(response.status, { error: data.error || data.detail || 'Inventory request failed.' });
    if (path.endsWith('/lock') || path.endsWith('/unlock')) return reply(200, {});
    if (!write && path !== 'count-lists') {
      if (data.status !== 'open') return reply(409, { error: 'This list is no longer open.' });
      const items = data.items.map((item: Record<string, unknown>) => ({
        part_number: item.part_number, product_name: item.product_name, description: item.description,
        barcodes: item.barcodes, actual_qty: item.actual_qty, scans: item.scans,
        locked: item.locked, locked_at: item.locked_at, can_unlock: item.can_unlock,
        ...(data.show_expected ? { expected_qty: item.expected_qty, can_lock: item.can_lock } : {})
      }));
      return reply(200, { counter_id: data.counter_id, items, show_expected: data.show_expected });
    }
    return reply(200, data);
  } catch {
    return reply(503, { error: 'Check that the inventory service is running on the desktop.' });
  }
}
