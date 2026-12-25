import type { IncomingMessage, ServerResponse } from 'node:http';

const cookie = 'phone_inventory';
const flags = 'Path=/api/phone-inventory/; Secure; HttpOnly; SameSite=Strict';

// Only forward the employee session and the operations used by the phone form.
// Never use Electron's desktop administrator credential for phone requests.
export async function phoneInventory(req: IncomingMessage, res: ServerResponse, path: string, read: () => Promise<unknown>) {
  function reply(status: number, data: unknown) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(data));
  }
  const write = req.method === 'POST' || req.method === 'PATCH';
  const allowed = req.method === 'PATCH'
    ? /^count-lists\/[a-f0-9-]{36}\/scans\/[a-f0-9-]{36}$/
    : req.method === 'POST'
      ? /^(login|logout|count-lists\/[a-f0-9-]{36}\/(scan|lock|unlock))$/
      : /^count-lists(\/[a-f0-9-]{36})?$/;
  if ((!write && req.method !== 'GET') || !allowed.test(path)) return reply(404, { error: 'Unknown inventory action.' });
  if (write && (req.headers.origin !== 'https://' + req.headers.host || req.headers['content-type'] !== 'application/json')) {
    return reply(403, { error: 'Open Inventory from the phone hub.' });
  }
  const token = req.headers.cookie?.match(/(?:^|;\s*)phone_inventory=([\w-]+)(?:;|$)/)?.[1];
  if (path === 'logout') res.setHeader('Set-Cookie', cookie + '=; Max-Age=0; ' + flags);
  if (!token && path !== 'login') return reply(401, { error: 'Sign in with your employee account.' });
  const headers: Record<string, string> = { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' };
  if (token && path !== 'login') headers['x-toolkit-admin-session'] = token;
  let body;
  try {
    if (write) body = JSON.stringify(await read());
  } catch {
    return reply(400, { error: 'Invalid inventory request.' });
  }
  const route = path === 'login' || path === 'logout' ? '/api/admin/' + path
    : '/api/inventory/api/' + path + (path === 'count-lists' ? '?scope=available' : '');
  try {
    const response = await fetch('http://127.0.0.1:8787' + route, {
      method: req.method, headers, body, redirect: 'error', signal: AbortSignal.timeout(20000)
    });
    if (path === 'logout') return reply(200, {});
    const data = await response.json();
    if (!response.ok) return reply(response.status, { error: data.error || data.detail || 'Inventory request failed.' });
    if (path === 'login') {
      const session = response.headers.get('set-cookie')?.match(/^toolkit_admin_session=([\w-]+);/)?.[1];
      if (!session) throw new Error('Missing session');
      res.setHeader('Set-Cookie', cookie + '=' + session + '; Max-Age=28800; ' + flags);
      return reply(200, {});
    }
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
    return reply(503, { error: 'Check that the website and inventory services are running on the desktop.' });
  }
}
