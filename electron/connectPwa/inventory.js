import { confirmRemoval } from './inventory.confirm.js';
import { describe, openQueue, prepareScan } from './inventory.queue.js?counts=5';

const el = id => document.getElementById(id);
const value = id => el(id).value.trim();
let selected;
let area = '';
let bay = '';
let editing;
let outbox;
let pending = { rows: [] };
let items = [];
let lastSwitch;
let generation = 0;
let timer;
let manual = false;
let busy = false;

function notice(text, error = false) {
  el('notice').textContent = text;
  el('notice').classList.toggle('problem', error);
  if (el('editor').open && error) el('editError').textContent = text;
}

function resetPhoto() {
  if (el('preview').src) URL.revokeObjectURL(el('preview').src);
  el('preview').removeAttribute('src');
  el('preview').hidden = el('remove').hidden = true;
  el('photo').value = '';
}

function show(id) {
  for (const panel of ['login', 'lists', 'count']) el(panel).hidden = id !== panel;
  el('logout').hidden = id === 'login';
  (id === 'count' ? el('feedback') : el('login').parentElement).insertBefore(el('notice'), id === 'count' ? null : el('login'));
  if (id !== 'count') {
    generation++;
    resetPhoto();
    el('editor').close();
    selected = editing = null;
    outbox?.stop();
    outbox = null;
    pending = { rows: [] };
    items = [];
    el('pending').replaceChildren();
    el('retry').hidden = true;
    setArea('');
    el('parts').replaceChildren();
    el('title').textContent = '';
  }
  if (id === 'login') el('choices').replaceChildren();
}

async function request(path, body, method = 'POST') {
  const response = await fetch('/api/phone-inventory/' + path, {
    cache: 'no-store', signal: AbortSignal.timeout(12000),
    ...(body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
  });
  const data = await response.json();
  if (response.status === 401 || (response.status === 403 && path === 'count-lists')) show('login');
  if (!response.ok) throw Object.assign(new Error(data.error || 'Could not complete that request.'), { status: response.status });
  return data;
}

function controls() {
  const blocked = busy || pending.rows.length > 0 || !!pending.fault;
  document.querySelectorAll('button, input:not(#code)').forEach(field => { field.disabled = blocked; });
  for (const option of el('areas').children) option.disabled = busy;
  for (const option of el('pending').querySelectorAll('button')) option.disabled = pending.running;
  el('retry').disabled = pending.running;
  el('code').disabled = busy || !!pending.fault || !area;
}

async function run(action) {
  if (busy || pending.rows.length) return;
  busy = true;
  generation++;
  controls();
  notice('');
  try {
    await action();
  } catch (error) {
    notice(error instanceof TypeError ? 'Check your connection and try again.' : error.message, true);
  } finally {
    busy = false;
    controls();
  }
}

async function listCounts() {
  show('lists');
  el('choices').replaceChildren();
  const lists = await request('count-lists');
  if (!lists.length) notice('No lists are open. Ask an administrator to open a count list.');
  const groups = new Map();
  for (const list of lists) {
    const folder = list.folder_name || 'Unfiled';
    if (!groups.has(folder)) {
      const group = node('section', '');
      group.append(node('h3', folder));
      el('choices').append(group);
      groups.set(folder, group);
    }
    const button = document.createElement('button');
    button.textContent = list.name + ' · ' + list.counted_count + ' of ' + list.part_count + ' SKUs counted';
    button.onclick = () => run(async () => {
      const detail = await request('count-lists/' + list.id);
      if (!detail.counter_id) throw new Error('Update the inventory service before opening this list.');
      selected = list.id;
      el('title').textContent = list.name;
      show('count');
      items = detail.items;
      render(detail);
      outbox = openQueue(detail.counter_id, list.id,
        scan => request('count-lists/' + list.id + '/scan', scan), displayPending, saved,
        () => refresh().catch(error => notice(error.message, true)));
      window.scrollTo(0, 0);
    });
    groups.get(folder).append(button);
  }
}

el('login').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const password = el('password').value;
    el('password').value = '';
    await request('login', { email: value('email'), password });
    await listCounts();
  });
};
el('logout').onclick = () => run(async () => {
  await request('logout', {});
  show('login');
  el('login').reset();
});
el('change').onclick = el('refresh').onclick = () => run(listCounts);
el('photo').onchange = () => {
  const file = el('photo').files[0];
  resetPhoto();
  if (!file) return;
  el('preview').src = URL.createObjectURL(file);
  el('preview').hidden = el('remove').hidden = false;
};
el('remove').onclick = resetPhoto;

function node(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function button(text, action) {
  const element = node('button', text);
  element.type = 'button';
  element.onclick = action;
  return element;
}

function render(detail) {
  const target = el('parts');
  const expanded = new Set([...target.querySelectorAll('details[open]')].map(d => d.dataset.part));
  target.replaceChildren();
  if (!detail.items.length) target.append(node('p', 'No parts on this list.'));
  for (const item of detail.items) {
    const card = document.createElement('article');
    card.className = 'panel';
    const header = document.createElement('nav');
    const total = String(item.actual_qty ?? 0) + (detail.show_expected ? '/' + item.expected_qty : '');
    const badge = node('strong', total);
    badge.className = 'count-total';
    header.append(node('h3', item.part_number), badge);
    card.append(header, node('strong', item.product_name || ''), node('p', item.description || ''));
    for (const label of item.barcodes || []) card.append(node('small', label.barcode + ' · ' + label.pieces + ' pcs'));
    if (item.locked) {
      card.append(node('p', 'Locked' + (item.locked_at ? ' · Matched ' + new Date(item.locked_at).toLocaleString() : '')));
    }
    if (item.locked ? item.can_unlock : detail.show_expected && item.can_lock) {
      const action = item.locked ? 'unlock' : 'lock';
      card.append(button(item.locked ? 'Unlock SKU' : 'Lock SKU', () => run(async () => {
        await request('count-lists/' + selected + '/' + action, { part_number: item.part_number });
        notice(item.part_number + (item.locked ? ' unlocked.' : ' locked. AP+ updates will keep this match.'));
        await refresh();
      })));
    }
    if (item.scans?.length) {
      const history = document.createElement('details');
      history.dataset.part = item.part_number;
      history.open = expanded.has(item.part_number);
      history.append(node('summary', item.scans.length + (item.scans.length === 1 ? ' scan' : ' scans') + ' · History'));
      for (const log of item.scans.slice().reverse()) {
        const row = document.createElement('section');
        row.append(node('strong', log.area + ' · Bay ' + log.bay),
          node('small', new Date(log.scanned_at).toLocaleString() + (log.code ? ' · ' + log.code : '')),
          node('p', log.packages + ' × ' + log.pieces + ' = ' + log.packages * log.pieces + ' pcs'));
        if (log.editable && !item.locked) {
          const actions = node('nav', '');
          const remove = button('−', () => removeScan(item, log));
          remove.setAttribute('aria-label', 'Remove scan of ' + item.part_number + ' at ' + log.area + ' bay ' + log.bay);
          actions.append(remove, button('Edit scan', () => edit(item, log)));
          row.append(actions);
        }
        history.append(row);
      }
      card.append(history);
    }
    target.append(card);
  }
  controls();
}

async function refresh() {
  const version = ++generation;
  const detail = await request('count-lists/' + selected);
  if (version === generation && !el('editor').open) {
    items = detail.items;
    render(detail);
  }
}

async function removeScan(item, log) {
  const listId = selected;
  if (!(await confirmRemoval(log, item.part_number)) || selected !== listId) return;
  run(async () => {
    await request('count-lists/' + selected + '/scans/' + log.id,
      { action: 'remove', version: log.version }, 'PATCH');
    notice('Scan removed.');
    await refresh();
  });
}

function edit(item, log) {
  editing = log;
  el('editPart').textContent = item.part_number + ' · Bay ' + log.bay;
  el('unit').textContent = log.pieces === 1 ? 'Singles' : 'Boxes';
  el('packages').value = log.packages;
  el('packages').max = Math.floor(1000000 / log.pieces);
  el('editError').textContent = '';
  el('packages').oninput();
  el('editor').showModal();
}

el('packages').oninput = () => {
  const amount = Number(value('packages'));
  el('math').textContent = amount + ' × ' + editing.pieces + ' = ' + amount * editing.pieces + ' pcs';
};
el('cancel').onclick = () => el('editor').close();
el('editForm').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    await request('count-lists/' + selected + '/scans/' + editing.id,
      { packages: Number(value('packages')), version: editing.version }, 'PATCH');
    el('editor').close();
    notice('Scan updated.');
    await refresh();
  });
};
el('reload').onclick = () => run(refresh);

function setArea(next) {
  lastSwitch = null;
  area = next;
  bay = '';
  clearTimeout(timer);
  el('code').value = '';
  el('scanForm').hidden = !area;
  el('activeBay').textContent = area ? 'Scan a bay to begin.' : 'Choose an area to start scanning.';
  for (const option of el('areas').children) option.setAttribute('aria-pressed', String(option.dataset.area === area));
  controls();
}
for (const option of el('areas').children) option.onclick = () => {
  if (area !== option.dataset.area) {
    setArea(option.dataset.area);
    notice('');
  }
};

function displayPending(state) {
  pending = state;
  const box = el('pending');
  const expanded = box.querySelector('details')?.open;
  box.replaceChildren();
  if (state.fault) box.append(node('p', state.fault));
  if (state.rows.length) {
    box.append(node('strong', state.rows.length + ' pending on this device. ' + state.waiting),
      node('p', 'Totals show confirmed counts. Keep this list open until all scans sync.'));
    const details = node('details', '');
    details.open = !!expanded;
    details.append(node('summary', 'Review scans (' + state.rows.filter(row => row.error).length + ' rejected)'));
    for (const row of state.rows) {
      const line = node('p', describe(row.scan));
      if (row.error) line.append(' · ' + row.error, button('Remove rejected scan', () => outbox.dismiss(row)));
      details.append(line);
    }
    box.append(details);
  }
  el('retry').hidden = !state.rows.length;
  controls();
}

function saved(result, scan) {
  if (result.switched) {
    if (lastSwitch === scan.idempotency_key) {
      bay = result.bay;
      el('activeBay').textContent = area.replace('_', ' ') + ' · Bay ' + bay;
    }
  } else {
    notice('Saved ' + result.pieces + ' × ' + result.part_number + ' · Bay ' + result.bay + ' · ' + result.quantity + ' pcs here');
  }
}
el('retry').onclick = () => outbox.retry();

const field = el('code');
function autoSubmit() {
  clearTimeout(timer);
  if (!manual && value('code')) timer = setTimeout(() => {
    if (document.activeElement === field && !field.disabled) el('scanForm').requestSubmit();
  }, 250);
}
field.onfocus = () => { manual = true; };
field.onpointerdown = () => { clearTimeout(timer); manual = true; };
field.onblur = () => { clearTimeout(timer); manual = false; };
field.oninput = autoSubmit;
field.onkeydown = event => {
  if (event.key === 'Tab' && field.value) {
    event.preventDefault();
    el('scanForm').requestSubmit();
  }
};
document.addEventListener('keydown', event => {
  if (!selected || field.disabled || el('editor').open || event.ctrlKey || event.metaKey || event.altKey ||
      event.isComposing || event.key.length !== 1 || event.key === ' ' ||
      event.target.closest('input, textarea, select, [contenteditable]')) return;
  event.preventDefault();
  field.focus({ preventScroll: true });
  manual = false;
  field.value = event.key;
  autoSubmit();
});
el('scanForm').onsubmit = event => {
  event.preventDefault();
  const code = value('code');
  if (!area || !code || field.disabled) return;
  field.value = '';
  field.blur();
  try {
    const scan = prepareScan(items, area, bay, code, crypto.randomUUID());
    outbox.add(scan);
    if (scan.mode !== 'product') {
      lastSwitch = scan.idempotency_key;
      bay = scan.mode === 'bay' ? code : '';
      el('activeBay').textContent = bay ? area.replace('_', ' ') + ' · Bay ' + bay : 'Waiting for bay verification.';
    } else {
      resetPhoto();
    }
    notice('');
  } catch (error) {
    setArea(area);
    notice(code + ' · ' + error.message, true);
  }
};

setInterval(() => {
  if (selected && !busy && !pending.rows.length && !document.hidden && !el('editor').open) {
    refresh().catch(error => notice(error.message, true));
  }
}, 15000);
window.addEventListener('pageshow', event => { if (event.persisted && !pending.rows.length && navigator.onLine) location.reload(); });
run(listCounts);
