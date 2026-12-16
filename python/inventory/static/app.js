const AREAS = [
  { code: "WH1_BS", label: "WH1 BS", hint: "Bulk racks" },
  { code: "WH1_OS", label: "WH1 OS", hint: "Open shelves" },
  { code: "WH2_BS", label: "WH2 BS", hint: "Bulk racks" },
  { code: "WH2_OS", label: "WH2 OS", hint: "Open shelves" },
];

const state = {
  token: localStorage.getItem("inv.token") || "",
  user: readJson(localStorage, "inv.user"),
  view: "scan",
  area: localStorage.getItem("inv.area") || "WH1_BS",
  location: null,
  countLocation: null,
  lines: [],
  lists: [],
  activeList: null,
  products: [],
  productQuery: "",
  families: [],
  types: [],
  officeLists: [],
  review: null,
  audit: [],
  users: [],
  team: readJson(sessionStorage, "inv.team"),
  notice: "",
  error: "",
  busy: false,
};

const app = document.getElementById("app");
app.addEventListener("click", onClick);
app.addEventListener("submit", onSubmit);
boot();

function readJson(storage, key) {
  try { return JSON.parse(storage.getItem(key) || "null"); } catch (error) { return null; }
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

function uuid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const random = Math.random() * 16 | 0;
    return (char === "x" ? random : (random & 0x3 | 0x8)).toString(16);
  });
}

function clearSession() {
  state.token = "";
  state.user = null;
  localStorage.removeItem("inv.token");
  localStorage.removeItem("inv.user");
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.token) headers.set("Authorization", "Bearer " + state.token);
  let body = options.body;
  if (options.json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.json);
  }
  let response;
  try {
    response = await fetch(path, { method: options.method || "GET", headers, body });
  } catch (error) {
    throw new Error("Cannot reach the inventory server.");
  }
  if (response.status === 401) {
    clearSession();
    throw new Error("Sign in again.");
  }
  const text = await response.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch (error) { data = null; }
  }
  if (!response.ok) throw new Error(data && data.detail ? data.detail : "Request failed.");
  return data;
}

async function boot() {
  if (state.token) {
    try { state.user = await api("/api/auth/me"); localStorage.setItem("inv.user", JSON.stringify(state.user)); }
    catch (error) { clearSession(); state.error = error.message; }
  }
  render();
}

function render() {
  if (!state.user) {
    app.innerHTML = loginView();
    return;
  }
  const views = { scan: scanView, count: countView, products: productsView, lists: listsView, review: reviewView, audit: auditView, people: peopleView };
  const current = views[state.view] || scanView;
  app.innerHTML = shell(current());
  const focus = app.querySelector("[data-autofocus]");
  if (focus && document.activeElement === document.body) focus.focus();
}

function shell(content) {
  const admin = state.user.role === "admin";
  const tabs = [["scan", "Scan"], ["count", "Count"]];
  if (admin) tabs.push(["products", "Products"], ["lists", "Lists"], ["review", "Review"], ["audit", "Audit"], ["people", "People"]);
  return `<div class="shell">
    <header class="top">
      <div class="brand"><div class="mark" aria-hidden="true">S</div><div><p class="eyebrow">SCHWALBE</p><h1>Inventory</h1></div></div>
      <div class="who"><strong>${esc(state.user.display_name)}</strong><div>${esc(state.user.role === "admin" ? "Administrator" : "Employee")}</div><button type="button" data-action="sign-out">Sign out</button></div>
    </header>
    <nav aria-label="Inventory sections">${tabs.map(([id, label]) => `<button type="button" data-action="view" data-view="${id}" aria-pressed="${state.view === id}">${label}</button>`).join("")}</nav>
    ${banner()}
    ${content}
  </div>`;
}

function banner() {
  if (state.error) return `<div class="banner error" role="alert">${esc(state.error)}</div>`;
  if (state.notice) return `<div class="banner ok" role="status">${esc(state.notice)}</div>`;
  return "";
}

function loginView() {
  return `<main class="panel login">
    <p class="eyebrow">SCHWALBE</p>
    <h1>Inventory</h1>
    <p class="muted">Sign in to the shared warehouse database. The desktop app uses this same server.</p>
    ${banner()}
    <form data-form="login">
      <label>Username<input name="username" autocomplete="username" required data-autofocus></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
      <button class="primary" type="submit" ${state.busy ? "disabled" : ""}>Sign in</button>
    </form>
  </main>`;
}

function areaButtons(selected) {
  return `<div class="areas" role="group" aria-label="Warehouse area">${AREAS.map((area) => `<button type="button" class="choice" data-action="area" data-area="${area.code}" aria-pressed="${selected === area.code}">${area.label}<small style="display:block;font-weight:500">${area.hint}</small></button>`).join("")}</div>`;
}

function scanView() {
  const location = state.location;
  return `<section class="panel">
    <h2>Scan a location</h2>
    <p class="muted">Choose the area you are standing in. Scanning a new barcode registers that shelf or rack. Scanning an existing barcode opens its record.</p>
    ${areaButtons(state.area)}
    <form data-form="scan" class="scan">
      <label>Barcode<input name="barcode" autocomplete="off" data-autofocus required></label>
      <button class="primary" type="submit">Open location</button>
    </form>
    ${location ? locationCard(location, true) : ""}
  </section>`;
}

function locationCard(location, editable) {
  const warning = location.warning ? `<div class="banner warn">${esc(location.warning)}</div>` : "";
  const created = location.created ? `<div class="banner ok">Registered this ${esc(location.kind)} in ${esc(location.area_label)}.</div>` : "";
  let stock = "";
  if (location.storage === "pallet") {
    const rows = location.pallets.length ? `<div class="table-wrap"><table><thead><tr><th>Part</th><th>Description</th><th>Pallet</th><th>Quantity</th>${editable ? "<th></th>" : ""}</tr></thead><tbody>
      ${location.pallets.map((pallet) => `<tr><td>${esc(pallet.part_number)}</td><td>${esc(pallet.description)}</td><td>${esc(pallet.slot_label)}</td><td>${esc(pallet.quantity)}</td>${editable ? `<td><button type="button" class="danger" data-action="delete-pallet" data-id="${esc(pallet.id)}">Remove</button></td>` : ""}</tr>`).join("")}
    </tbody></table></div>` : `<p class="muted">No pallets on this rack yet.</p>`;
    const form = editable ? `<form data-form="pallet" class="line"><label>Part number<input name="part_number" required></label><label>Pallet label<input name="slot_label"></label><label>Quantity<input name="quantity" inputmode="numeric" required></label><button class="secondary" type="submit">Add pallet</button></form>` : "";
    stock = rows + form;
  } else {
    const rows = location.loose.length ? `<div class="table-wrap"><table><thead><tr><th>Part</th><th>Description</th><th>Quantity</th>${editable ? "<th></th>" : ""}</tr></thead><tbody>
      ${location.loose.map((row) => `<tr><td>${esc(row.part_number)}</td><td>${esc(row.description)}</td><td>${esc(row.quantity)}</td>${editable ? `<td><button type="button" class="danger" data-action="delete-loose" data-part="${esc(row.part_number)}">Remove</button></td>` : ""}</tr>`).join("")}
    </tbody></table></div>` : `<p class="muted">No loose stock on this shelf yet.</p>`;
    const form = editable ? `<form data-form="loose" class="line"><label>Part number<input name="part_number" required></label><label>Quantity<input name="quantity" inputmode="numeric" required></label><button class="secondary" type="submit">Save loose quantity</button></form>` : "";
    stock = rows + form;
  }
  return `${warning}${created}<section class="panel"><h2>${esc(location.area_label)} · ${esc(location.barcode)}</h2><p class="muted">${location.storage === "pallet" ? "Rack. The same part can sit on more than one pallet." : "Open-stock shelf. Each part has one loose quantity."}</p>${stock}</section>`;
}

function countView() {
  if (!state.team) {
    if (state.loading) return loadingPanel("Count");
    return `<section class="panel"><h2>Counting team</h2><p class="muted">Counts are entered by a team of two. Both names are stored with every quantity.</p>
      <form data-form="team"><label>Team name<input name="team_name" required data-autofocus></label><label>First person<input name="member_one" required></label><label>Second person<input name="member_two" required></label><button class="primary" type="submit">Continue</button></form></section>`;
  }
  if (!state.activeList) {
    if (state.loading) return loadingPanel("Count");
    const cards = state.lists.length ? `<div class="cards">${state.lists.map((list) => `<button type="button" class="card" data-action="pick-list" data-id="${esc(list.id)}"><strong>${esc(list.name)}</strong><small>${esc(list.counted_count)} of ${esc(list.part_count)} parts counted${list.hide_expected ? " · expected quantities hidden" : ""}</small></button>`).join("")}</div>` : `<p class="muted">No count lists are open. An administrator needs to open one first.</p>`;
    return `<section class="panel"><h2>${esc(state.team.team_name)}</h2><p class="muted">${esc(state.team.member_one)} and ${esc(state.team.member_two)}. <button type="button" class="linkish" data-action="clear-team">Change team</button></p><h2>Open count lists</h2>${cards}</section>`;
  }
  const list = state.activeList;
  const parts = (list.items || []).map((item) => {
    const action = item.locked ? "Locked" : item.can_lock ? `<button type="button" class="secondary" data-action="lock-part" data-part="${esc(item.part_number)}">Lock SKU</button>` : item.counted ? "" : `<button type="button" class="secondary" data-action="missing" data-part="${esc(item.part_number)}">Not found</button>`;
    return `<tr><td>${esc(item.part_number)}</td><td>${esc(item.description)}</td><td>${item.counted ? esc(item.actual_qty) : "Not counted"}</td>${list.show_expected ? `<td>${esc(item.expected_qty)}</td>` : ""}<td>${action}</td></tr>`;
  }).join("");
  const location = state.countLocation;
  const pallet = location && location.storage === "pallet";
  const rows = state.lines.map((line, index) => `<div class="line" data-line>
    <label>Part<select name="part">${(list.items || []).map((item) => `<option value="${esc(item.part_number)}"${item.part_number === line.part_number ? " selected" : ""}>${esc(item.part_number)}</option>`).join("")}</select></label>
    ${pallet ? `<label>Pallet id<input name="pallet" value="${esc(line.pallet_key)}" maxlength="40"></label>` : ""}
    <label>Quantity<input name="qty" inputmode="numeric" value="${esc(line.quantity)}"></label>
    <button type="button" class="danger" data-action="remove-line" data-index="${index}">Remove</button>
  </div>`).join("");
  return `<section class="panel"><button type="button" class="linkish" data-action="clear-list">All open lists</button><h2>${esc(list.name)}</h2><p class="muted">${list.show_expected ? "Expected quantities are visible on this list. Lock a SKU when the counted quantity matches the expected quantity. Locked SKUs keep that AP+ number if the list is updated later." : "Expected quantities are hidden so the count stays unbiased."} ${esc(list.totals.counted)} of ${esc(list.totals.parts)} parts have a count.</p>
    <div class="table-wrap"><table><thead><tr><th>Part</th><th>Description</th><th>Counted</th>${list.show_expected ? "<th>Expected</th>" : ""}<th></th></tr></thead><tbody>${parts}</tbody></table></div>
    ${areaButtons(state.area)}
    <form data-form="count-scan" class="scan"><label>Location barcode<input name="barcode" autocomplete="off" data-autofocus required></label><button class="primary" type="submit">Scan location</button></form>
    ${location ? `<h2>${esc(location.area_label)} · ${esc(location.barcode)}</h2><form data-form="count-submit">${rows}<div class="actions"><button type="button" class="secondary" data-action="add-line">Add ${pallet ? "pallet" : "part"}</button><button class="primary" type="submit">Submit location count</button></div></form>` : ""}
  </section>`;
}

function productsView() {
  if (state.loading) return loadingPanel("Product records");
  const rows = state.products.map((product) => `<tr><td>${esc(product.part_number)}</td><td>${esc(product.description)}</td><td>${esc(product.product_family)}</td><td>${esc(product.product_type)}</td><td>${esc(product.expected_qty)}</td></tr>`).join("");
  return `<section class="panel"><h2>Product records</h2>
    <form data-form="product-search" class="scan"><label>Search<input name="q" value="${esc(state.productQuery)}"></label><button class="secondary" type="submit">Search</button></form>
    <div class="table-wrap"><table><thead><tr><th>Part</th><th>Description</th><th>Family</th><th>Type</th><th>Expected</th></tr></thead><tbody>${rows || `<tr><td colspan="5">No products yet.</td></tr>`}</tbody></table></div>
    <h2>Add or update one part</h2>
    <form data-form="product"><label>Part number<input name="part_number" required></label><label>Description<input name="description"></label><label>Product family<input name="product_family"></label><label>Product type<input name="product_type"></label><label>Expected quantity<input name="expected_qty" inputmode="numeric" value="0"></label><button class="primary" type="submit">Save product</button></form>
    <h2>Import an AP+ report</h2>
    <p class="muted">Use the first sheet of an .xlsx file. The header row needs a part number column, plus description, product family, product type, and on-hand quantity when you have them.</p>
    <form data-form="import"><label>Excel file<input name="file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required></label><button class="primary" type="submit">Import</button></form>
  </section>`;
}

function listsView() {
  if (state.loading) return loadingPanel("Count lists");
  const familyOptions = state.families.map((family) => `<option>${esc(family)}</option>`).join("");
  const typeOptions = state.types.map((type) => `<option>${esc(type)}</option>`).join("");
  const existing = state.officeLists.map((list) => `<tr><td>${esc(list.name)}</td><td>${esc(list.status)}</td><td>${esc(list.counted_count)} / ${esc(list.part_count)}</td><td>${list.hide_expected ? "Hidden" : "Visible"}</td><td>${list.status === "draft" ? `<button type="button" class="secondary" data-action="open-list" data-id="${esc(list.id)}">Open</button>` : ""}</td></tr>`).join("");
  return `<section class="panel"><h2>New count list</h2><p class="muted">Pick part numbers, filter by family and type, or do both. The list starts with the current AP+ expected quantity. Leave expected quantities visible when the team should lock a matching SKU.</p>
    <form data-form="count-list"><label>Name<input name="name" required></label><label class="check"><input type="checkbox" name="hide_expected" checked> Hide expected quantities from counting teams</label><label>Part numbers, one per line<textarea name="part_numbers" style="min-height:110px;width:100%;font:inherit;padding:10px;border:1px solid #bfcfd8;border-radius:8px"></textarea></label><label>Product family<select name="product_family"><option value="">Any family</option>${familyOptions}</select></label><label>Product type<select name="product_type"><option value="">Any type</option>${typeOptions}</select></label><button class="primary" type="submit">Create draft</button></form>
    <h2>Existing lists</h2><div class="table-wrap"><table><thead><tr><th>Name</th><th>Status</th><th>Progress</th><th>Expected</th><th></th></tr></thead><tbody>${existing || `<tr><td colspan="5">No count lists yet.</td></tr>`}</tbody></table></div></section>`;
}

function reviewView() {
  if (state.loading) return loadingPanel("Counting progress");
  const options = state.officeLists.map((list) => `<option value="${esc(list.id)}"${state.review && state.review.id === list.id ? " selected" : ""}>${esc(list.name)} · ${esc(list.status)}</option>`).join("");
  const review = state.review;
  let detail = "<p class=\"muted\">Choose a count list to see progress and discrepancies.</p>";
  if (review) {
    const rows = (review.items || []).map((item) => {
      const lock = item.locked
        ? `Locked${review.status === "approved" ? "" : ` <button type="button" class="secondary" data-action="unlock-part" data-part="${esc(item.part_number)}">Unlock</button>`}`
        : item.can_lock && review.status !== "approved"
          ? `<button type="button" class="secondary" data-action="lock-review" data-part="${esc(item.part_number)}">Lock SKU</button>`
          : "—";
      return `<tr><td><input type="checkbox" data-part-check value="${esc(item.part_number)}"></td><td>${esc(item.part_number)}</td><td>${esc(item.description)}</td><td>${esc(item.expected_qty)}</td><td>${item.counted ? esc(item.actual_qty) : "—"}</td><td class="${item.variance ? "bad" : ""}">${item.counted ? esc(item.variance) : "—"}</td><td>${lock}</td><td>${esc((item.locations || []).map(placeLabel).join(", "))}</td><td>${esc((item.teams || []).join(", "))}</td></tr>`;
    }).join("");
    detail = `<div class="kpis"><div class="kpi"><strong>${esc(review.totals.counted)}</strong>counted</div><div class="kpi"><strong>${esc(review.totals.uncounted)}</strong>still open</div><div class="kpi"><strong>${esc(review.totals.discrepancies || 0)}</strong>discrepancies</div></div>
      <p class="muted">AP+ has no API for these numbers. Update unlocked SKUs from a new spreadsheet or by editing a quantity. Locked SKUs keep the confirmed expected quantity.</p>
      ${review.status === "approved" ? "" : `<form data-form="list-expected-import"><label>Update unlocked SKUs from an AP+ spreadsheet<input name="file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required></label><button class="secondary" type="submit">Import AP+ quantities</button></form>`}
      <div class="table-wrap"><table><thead><tr><th></th><th>Part</th><th>Description</th><th>Expected</th><th>Counted</th><th>Variance</th><th>Lock</th><th>Locations</th><th>Teams</th></tr></thead><tbody>${rows}</tbody></table></div>
      ${review.status === "approved" ? "" : `<form data-form="list-expected"><label>Part number<input name="part_number" required></label><label>Expected quantity<input name="expected_qty" inputmode="numeric" required></label><button class="secondary" type="submit">Save expected quantity</button></form>`}
      <form data-form="recount"><label>Reason for recount<input name="reason" required></label><div class="actions"><button class="secondary" type="submit">Request recount for checked parts</button></div></form>
      <div class="actions">
        ${review.status === "open" ? `<button type="button" class="secondary" data-action="send-review" data-id="${esc(review.id)}">Send for review</button>` : ""}
        ${review.status === "open" || review.status === "review" ? `<button type="button" class="primary" data-action="approve" data-id="${esc(review.id)}">Approve count</button>` : ""}
        <button type="button" class="secondary" data-action="export" data-id="${esc(review.id)}">Export reconciled report</button>
      </div>`;
  }
  return `<section class="panel"><h2>Counting progress</h2><form data-form="pick-review"><label>Count list<select name="list_id"><option value="">Choose a list</option>${options}</select></label><button class="secondary" type="submit">Load</button></form>${detail}</section>`;
}

function auditView() {
  if (state.loading) return loadingPanel("Audit history");
  const rows = state.audit.map((item) => `<tr><td>${esc(formatWhen(item.created_at))}</td><td>${esc(item.actor_name)}</td><td>${esc(item.action)}</td><td>${esc(item.summary)}</td></tr>`).join("");
  return `<section class="panel"><h2>Audit history</h2><div class="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>What changed</th></tr></thead><tbody>${rows || `<tr><td colspan="4">No inventory changes yet.</td></tr>`}</tbody></table></div></section>`;
}

function peopleView() {
  if (state.loading) return loadingPanel("People");
  const rows = state.users.map((user) => `<tr><td>${esc(user.username)}</td><td>${esc(user.display_name)}</td><td>${esc(user.role)}</td><td>${user.active ? "Active" : "Inactive"}</td><td>${user.id === state.user.id ? "" : `<button type="button" class="secondary" data-action="toggle-user" data-id="${esc(user.id)}" data-active="${user.active ? "no" : "yes"}">${user.active ? "Deactivate" : "Activate"}</button>`}</td></tr>`).join("");
  return `<section class="panel"><h2>People</h2><form data-form="user"><label>Username<input name="username" required></label><label>Display name<input name="display_name"></label><label>Password<input name="password" type="password" required minlength="8"></label><label>Role<select name="role"><option value="employee">Employee</option><option value="admin">Administrator</option></select></label><button class="primary" type="submit">Create account</button></form>
    <div class="table-wrap"><table><thead><tr><th>Username</th><th>Name</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function onClick(event) {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  if (action === "view") return go(button.dataset.view);
  if (action === "sign-out") { clearSession(); state.notice = ""; state.error = ""; render(); return; }
  if (action === "area") { state.area = button.dataset.area; localStorage.setItem("inv.area", state.area); render(); return; }
  if (action === "clear-team") { state.team = null; sessionStorage.removeItem("inv.team"); render(); return; }
  if (action === "clear-list") { state.activeList = null; state.countLocation = null; render(); return; }
  if (action === "pick-list") return guard(() => pickList(button.dataset.id));
  if (action === "add-line") { captureLines(); state.lines.push({ part_number: ((state.activeList.items || [])[0] || {}).part_number || "", quantity: "", pallet_key: "" }); render(); return; }
  if (action === "remove-line") { captureLines(); state.lines.splice(Number(button.dataset.index), 1); if (!state.lines.length) state.lines.push({ part_number: "", quantity: "", pallet_key: "" }); render(); return; }
  if (action === "missing") return guard(() => markMissing(button.dataset.part));
  if (action === "lock-part") return guard(() => lockPart(button.dataset.part, false));
  if (action === "lock-review") return guard(() => lockPart(button.dataset.part, true));
  if (action === "unlock-part") return guard(() => unlockPart(button.dataset.part));
  if (action === "delete-pallet") return guard(() => changeStock(() => api("/api/pallets/" + button.dataset.id, { method: "DELETE" })));
  if (action === "delete-loose") return guard(() => changeStock(() => api("/api/locations/" + state.location.id + "/loose?part_number=" + encodeURIComponent(button.dataset.part), { method: "DELETE" })));
  if (action === "open-list") return guard(() => openList(button.dataset.id));
  if (action === "send-review") return guard(() => postReview("/review", "Count list sent for review."));
  if (action === "approve") return guard(() => postReview("/approve", "Count approved."));
  if (action === "export") return guard(() => exportReport());
  if (action === "toggle-user") return guard(() => toggleUser(button.dataset.id, button.dataset.active === "yes"));
}

function onSubmit(event) {
  const form = event.target.closest("form");
  if (!form) return;
  event.preventDefault();
  const name = form.dataset.form;
  const data = new FormData(form);
  if (name === "login") return guard(() => login(data));
  if (name === "scan") return guard(() => scanStock(data));
  if (name === "pallet") return guard(() => changeStock(() => api("/api/locations/" + state.location.id + "/pallets", { method: "POST", json: { part_number: value(data, "part_number"), quantity: whole(data, "quantity"), slot_label: value(data, "slot_label") } })));
  if (name === "loose") return guard(() => changeStock(() => api("/api/locations/" + state.location.id + "/loose", { method: "PUT", json: { part_number: value(data, "part_number"), quantity: whole(data, "quantity") } })));
  if (name === "team") return saveTeam(data);
  if (name === "count-scan") return guard(() => scanForCount(data));
  if (name === "count-submit") return guard(() => submitCount());
  if (name === "product-search") { state.productQuery = value(data, "q"); return guard(loadProducts); }
  if (name === "product") return guard(() => saveProduct(data));
  if (name === "import") return guard(() => importFile(form));
  if (name === "count-list") return guard(() => createList(data));
  if (name === "pick-review") return guard(() => loadReview(value(data, "list_id")));
  if (name === "recount") return guard(() => recount(value(data, "reason")));
  if (name === "list-expected") return guard(() => saveListExpected(data));
  if (name === "list-expected-import") return guard(() => importListExpected(form));
  if (name === "user") return guard(() => createUser(data));
}

async function guard(work) {
  if (state.busy) return;
  state.error = "";
  state.notice = "";
  state.busy = true;
  try { await work(); }
  catch (error) { state.error = error.message || "Something went wrong."; }
  state.busy = false;
  render();
}

async function postEntry(listId, json) {
  const path = "/api/count-lists/" + listId + "/entries";
  try {
    return await api(path, { method: "POST", json });
  } catch (error) {
    if (error.message !== "Cannot reach the inventory server.") throw error;
    return api(path, { method: "POST", json });
  }
}

function loadingPanel(title) {
  return `<section class="panel"><h2>${esc(title)}</h2><p class="muted">Loading…</p></section>`;
}

async function go(view) {
  state.view = view;
  state.error = "";
  state.notice = "";
  state.busy = true;
  state.loading = true;
  render();
  try {
    if (view === "count") await loadLists();
    if (view === "products") await loadProducts();
    if (view === "lists") { await loadFacets(); await loadOfficeLists(); }
    if (view === "review") await loadOfficeLists();
    if (view === "audit") state.audit = (await api("/api/audit?limit=100")).items;
    if (view === "people") state.users = await api("/api/users");
  } catch (error) { state.error = error.message; }
  state.busy = false;
  state.loading = false;
  render();
}

async function login(data) {
  const result = await api("/api/auth/login", { method: "POST", json: { username: value(data, "username"), password: String(data.get("password") || "") } });
  state.token = result.token;
  state.user = result.user;
  localStorage.setItem("inv.token", state.token);
  localStorage.setItem("inv.user", JSON.stringify(state.user));
  state.notice = "Signed in.";
}

async function scanStock(data) {
  state.location = await api("/api/locations/scan", { method: "POST", json: { barcode: value(data, "barcode"), area: state.area } });
  state.notice = state.location.created ? "Location registered." : "Location found.";
}

async function changeStock(request) {
  state.location = await request();
  state.notice = "Location updated.";
}

function saveTeam(data) {
  const team = { team_name: value(data, "team_name"), member_one: value(data, "member_one"), member_two: value(data, "member_two") };
  if (team.member_one.toLowerCase() === team.member_two.toLowerCase()) { state.error = "Enter two different people."; render(); return; }
  state.team = team;
  sessionStorage.setItem("inv.team", JSON.stringify(team));
  state.notice = "Team saved on this device.";
  render();
  guard(loadLists);
}

async function loadLists() {
  state.lists = await api("/api/count-lists?scope=available");
}

async function pickList(id) {
  state.activeList = await api("/api/count-lists/" + id);
  state.countLocation = null;
  state.lines = [];
  state.notice = "Count list ready.";
}

async function scanForCount(data) {
  state.countLocation = await api("/api/locations/scan", { method: "POST", json: { barcode: value(data, "barcode"), area: state.area } });
  state.lines = [{ part_number: ((state.activeList.items || [])[0] || {}).part_number || "", quantity: "", pallet_key: "" }];
  state.notice = state.countLocation.created ? "Location registered. Enter the quantities you see." : "Location found. Enter the quantities you see.";
}

function captureLines() {
  state.lines = [...app.querySelectorAll("[data-line]")].map((row) => ({
    part_number: row.querySelector("[name=part]").value,
    quantity: row.querySelector("[name=qty]").value,
    pallet_key: row.querySelector("[name=pallet]") ? row.querySelector("[name=pallet]").value : "",
  }));
}

async function submitCount() {
  captureLines();
  const kind = state.countLocation.storage === "pallet" ? "pallet" : "loose";
  const lines = state.lines.filter((line) => line.part_number && String(line.quantity).trim() !== "").map((line) => ({
    part_number: line.part_number,
    quantity: Number(line.quantity),
    kind,
    pallet_key: kind === "pallet" ? line.pallet_key : "",
  }));
  if (!lines.length) throw new Error("Enter a part and a quantity.");
  if (lines.some((line) => !Number.isInteger(line.quantity) || line.quantity < 0)) throw new Error("Quantities must be whole numbers.");
  await postEntry(state.activeList.id, { ...state.team, idempotency_key: uuid(), location_barcode: state.countLocation.barcode, lines });
  state.countLocation = null;
  state.lines = [];
  state.activeList = await api("/api/count-lists/" + state.activeList.id);
  state.notice = "Location count submitted.";
}

async function markMissing(part) {
  await postEntry(state.activeList.id, { ...state.team, idempotency_key: uuid(), lines: [{ part_number: part, quantity: 0, kind: "unfound" }] });
  state.activeList = await api("/api/count-lists/" + state.activeList.id);
  state.notice = part + " recorded as not found.";
}

async function lockPart(part, fromReview) {
  const listId = fromReview ? state.review.id : state.activeList.id;
  const next = await api("/api/count-lists/" + listId + "/lock", { method: "POST", json: { part_number: part } });
  if (fromReview) state.review = next;
  else state.activeList = next;
  state.notice = part + " is locked. Later AP+ updates will keep this confirmed quantity.";
}

async function unlockPart(part) {
  state.review = await api("/api/count-lists/" + state.review.id + "/unlock", { method: "POST", json: { part_number: part } });
  state.notice = part + " is unlocked and can take a new AP+ expected quantity.";
}

async function saveListExpected(data) {
  const part = value(data, "part_number");
  state.review = await api("/api/count-lists/" + state.review.id + "/expected", { method: "POST", json: { part_number: part, expected_qty: whole(data, "expected_qty") } });
  state.notice = "Updated the AP+ expected quantity for " + part + ".";
}

async function importListExpected(form) {
  const file = new FormData(form).get("file");
  if (!(file instanceof File) || !file.name) throw new Error("Choose an Excel file.");
  const body = new FormData();
  body.append("file", file);
  const result = await api("/api/count-lists/" + state.review.id + "/expected/import", { method: "POST", body });
  state.review = result;
  const summary = result.import || {};
  const lockedKept = summary.skipped_locked || 0;
  state.notice = "List expected quantities updated. " + (summary.updated || 0) + " changed, " + (summary.unchanged || 0) + " unchanged, " + lockedKept + " locked " + (lockedKept === 1 ? "SKU" : "SKUs") + " kept, " + (summary.skipped || 0) + " skipped.";
}

async function loadProducts() {
  const result = await api("/api/products?limit=100&q=" + encodeURIComponent(state.productQuery));
  state.products = result.items;
}

async function saveProduct(data) {
  await api("/api/products", { method: "POST", json: {
    part_number: value(data, "part_number"), description: value(data, "description"), product_family: value(data, "product_family"), product_type: value(data, "product_type"), expected_qty: whole(data, "expected_qty"),
  } });
  state.notice = "Product saved.";
  await loadProducts();
}

async function importFile(form) {
  const file = form.querySelector("input[type=file]").files[0];
  if (!file) throw new Error("Choose an Excel file.");
  const body = new FormData();
  body.append("file", file);
  const result = await api("/api/products/import", { method: "POST", body });
  state.notice = `Import finished. ${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged, ${result.skipped} skipped.`;
  await loadProducts();
}

async function loadFacets() {
  const facets = await api("/api/products/facets");
  state.families = facets.families;
  state.types = facets.types;
}

async function loadOfficeLists() {
  state.officeLists = await api("/api/count-lists?scope=all");
}

async function createList(data) {
  const parts = value(data, "part_numbers").split(/\r?\n/).map((part) => part.trim()).filter(Boolean);
  await api("/api/count-lists", { method: "POST", json: {
    name: value(data, "name"), hide_expected: data.get("hide_expected") === "on", part_numbers: parts,
    product_family: value(data, "product_family"), product_type: value(data, "product_type"),
  } });
  state.notice = "Draft count list created. Open it when the team should start.";
  await loadOfficeLists();
}

async function openList(id) {
  await api("/api/count-lists/" + id + "/open", { method: "POST" });
  state.notice = "Count list is open for teams.";
  await loadOfficeLists();
}

async function loadReview(id) {
  if (!id) { state.review = null; return; }
  state.review = await api("/api/count-lists/" + id + "/progress");
}

async function postReview(suffix, notice) {
  state.review = await api("/api/count-lists/" + state.review.id + suffix, { method: "POST" });
  state.notice = notice;
  await loadOfficeLists();
}

async function recount(reason) {
  const part_numbers = [...app.querySelectorAll("[data-part-check]:checked")].map((box) => box.value);
  if (!part_numbers.length) throw new Error("Check at least one part to recount.");
  state.review = await api("/api/count-lists/" + state.review.id + "/recount", { method: "POST", json: { part_numbers, reason } });
  state.notice = "Recount requested. Previous quantities for those parts were cleared.";
  await loadOfficeLists();
}

async function exportReport() {
  const response = await fetch("/api/count-lists/" + state.review.id + "/export", { headers: { Authorization: "Bearer " + state.token } });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.detail || "Export failed.");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "inventory-reconcile.xlsx";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  state.notice = "Reconciled report downloaded.";
}

async function createUser(data) {
  await api("/api/users", { method: "POST", json: { username: value(data, "username"), display_name: value(data, "display_name"), password: String(data.get("password") || ""), role: value(data, "role") } });
  state.users = await api("/api/users");
  state.notice = "Account created.";
}

async function toggleUser(id, active) {
  await api("/api/users/" + id, { method: "PATCH", json: { active } });
  state.users = await api("/api/users");
  state.notice = active ? "Account activated." : "Account deactivated.";
}

function placeLabel(row) {
  if (row.kind === "unfound" || !row.barcode) return "Not found";
  const place = [row.area_label, row.barcode].filter(Boolean).join(" ");
  return row.kind === "pallet" && row.pallet_key ? place + " pallet " + row.pallet_key : place;
}

function formatWhen(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value || "");
  // dateStyle cannot be combined with timeZoneName in every browser, and that throws while drawing the audit table.
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

function value(data, name) { return String(data.get(name) || "").trim(); }
function whole(data, name) {
  const number = Number(value(data, name));
  if (!Number.isInteger(number) || number < 0) throw new Error("Enter a whole number.");
  return number;
}
