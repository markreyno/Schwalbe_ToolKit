const el = id => document.getElementById(id);
const value = id => el(id).value.trim();
let selected;
let area = '';
let bay = '';
let editing;
let draining = false;
const queue = [];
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
    queue.length = 0;
    el('retry').hidden = true;
    setArea('');
    el('parts').replaceChildren();
    el('title').textContent = '';
  }
  if (id === 'login') el('choices').replaceChildren();
}

async function request(path, body, method = 'POST') {
  const response = await fetch('/api/phone-inventory/' + path, {
    cache: 'no-store',
    ...(body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
  });
  const data = await response.json();
  if (response.status === 401 || (response.status === 403 && path === 'count-lists')) show('login');
  if (!response.ok) throw Object.assign(new Error(data.error || 'Could not complete that request.'), { status: response.status });
  return data;
}

function controls() {
  const blocked = busy || queue.length > 0;
  document.querySelectorAll('button, input:not(#code)').forEach(field => { field.disabled = blocked; });
  el('retry').disabled = draining;
  el('code').disabled = busy || !el('retry').hidden || !area;
}

async function run(action) {
  if (busy || queue.length) return;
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
  for (const list of lists) {
    const button = document.createElement('button');
    button.textContent = list.name + ' · ' + list.counted_count + ' of ' + list.part_count + ' SKUs counted';
    button.onclick = () => run(async () => {
      const detail = await request('count-lists/' + list.id);
      selected = list.id;
      el('title').textContent = list.name;
      show('count');
      render(detail);
      window.scrollTo(0, 0);
    });
    el('choices').append(button);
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
        if (log.editable && !item.locked) row.append(button('Edit scan', () => edit(item, log)));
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
  if (version === generation && !el('editor').open) render(detail);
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

async function drain() {
  if (draining) return;
  draining = true;
  generation++;
  el('retry').hidden = true;
  controls();
  while (queue.length) {
    const scan = queue[0];
    try {
      const result = await request('count-lists/' + selected + '/scan', { ...scan, bay });
      if (result.switched) {
        bay = result.bay;
        el('activeBay').textContent = area.replace('_', ' ') + ' · Bay ' + bay;
        notice('Bay ' + bay + ' is active.');
      } else {
        notice('Added ' + result.pieces + ' × ' + result.part_number + ' · Bay ' + bay + ' · ' + result.quantity + ' pcs here');
        resetPhoto();
      }
      queue.shift();
    } catch (error) {
      if (!selected) {
        notice(error.message, true);
      } else if (!error.status || error.status >= 500) {
        el('retry').hidden = false;
        notice('Cannot confirm ' + scan.code + '. Retry before scanning more.', true);
      } else {
        const skipped = queue.splice(1);
        queue.length = 0;
        setArea(area);
        notice(error.message + (skipped.length ? ' Rescan: ' + skipped.map(s => s.code).join(', ') : ''), true);
      }
      break;
    }
  }
  draining = false;
  controls();
  if (selected && !queue.length) {
    try { await refresh(); } catch (error) { notice('Refresh the list. ' + error.message, true); }
  }
}
el('retry').onclick = drain;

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
  queue.push({ code, area, mode: 'auto', idempotency_key: crypto.randomUUID() });
  void drain();
};

setInterval(() => {
  if (selected && !busy && !queue.length && !document.hidden && !el('editor').open) {
    refresh().catch(error => notice(error.message, true));
  }
}, 15000);
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
run(listCounts);
