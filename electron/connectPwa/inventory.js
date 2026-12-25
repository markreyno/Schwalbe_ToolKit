const el = id => document.getElementById(id);
const value = id => el(id).value.trim();
let selected;
let items = [];
let pending;
let busy = false;

function notice(text, error = false) {
  el('notice').textContent = text;
  el('notice').classList.toggle('problem', error);
  if (text) el('notice').focus();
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
  if (id !== 'count') {
    resetPhoto();
    el('count').reset();
    el('palletRow').hidden = true;
    el('pallet').required = false;
    selected = pending = null;
    items = [];
    el('sku').replaceChildren();
    el('description').textContent = el('title').textContent = '';
  }
  if (id === 'login') el('choices').replaceChildren();
}

async function request(path, body) {
  const response = await fetch('/api/phone-inventory/' + path, {
    cache: 'no-store',
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
  });
  const data = await response.json();
  if (response.status === 401 || (response.status === 403 && path === 'count-lists')) show('login');
  if (!response.ok) throw new Error(data.error || 'Could not complete that request.');
  return data;
}

async function run(action) {
  if (busy) return;
  busy = true;
  const fields = document.querySelectorAll('input, select, button');
  fields.forEach(field => { field.disabled = true; });
  notice('');
  try {
    await action();
  } catch (error) {
    notice(error instanceof TypeError ? 'Check your connection and try again.' : error.message, true);
  } finally {
    fields.forEach(field => { field.disabled = false; });
    busy = false;
  }
}

function filterItems() {
  const query = value('search').toLowerCase();
  const matches = items.filter(item => (item.part_number + ' ' + item.description).toLowerCase().includes(query));
  el('sku').replaceChildren(new Option(matches.length ? 'Choose SKU' : 'No matching SKU', ''));
  for (const item of matches) el('sku').add(new Option(item.part_number + ' · ' + item.description, item.part_number));
  if (matches.length === 1) el('sku').selectedIndex = 1;
  describe();
}

function describe() {
  el('description').textContent = items.find(item => item.part_number === value('sku'))?.description || '';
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
      items = detail.items.filter(item => !item.locked);
      if (!items.length) return notice('This list has no unlocked SKUs.');
      selected = list.id;
      el('title').textContent = list.name;
      filterItems();
      show('count');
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
el('area').onchange = () => {
  const bulk = value('area').endsWith('_BS');
  el('palletRow').hidden = !bulk;
  el('pallet').required = bulk;
};
el('search').oninput = filterItems;
el('sku').onchange = describe;
el('photo').onchange = () => {
  const file = el('photo').files[0];
  resetPhoto();
  if (!file) return;
  el('preview').src = URL.createObjectURL(file);
  el('preview').hidden = el('remove').hidden = false;
};
el('remove').onclick = resetPhoto;

el('count').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    const area = value('area');
    const location = await request('locations/scan', { barcode: value('barcode'), area });
    if (location.area !== area) throw new Error(location.warning || 'Choose the area assigned to this location.');
    const line = {
      part_number: value('sku'), quantity: Number(value('qty')), kind: location.storage,
      pallet_key: location.storage === 'pallet' ? value('pallet') : ''
    };
    const body = {
      team_name: value('team'), member_one: value('first'), member_two: value('second'),
      location_barcode: location.barcode, lines: [line]
    };
    // Retry an uncertain response with the original key so it cannot double-count.
    const fingerprint = JSON.stringify(body);
    if (pending?.fingerprint !== fingerprint) pending = { fingerprint, key: crypto.randomUUID() };
    await request('count-lists/' + selected + '/entries', { ...body, idempotency_key: pending.key });
    pending = null;
    resetPhoto();
    for (const id of ['qty', 'pallet', 'search']) el(id).value = '';
    filterItems();
    notice('Saved ' + line.quantity + ' pieces of ' + line.part_number + ' at ' + location.barcode + '.');
  });
};

window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
run(listCounts);
