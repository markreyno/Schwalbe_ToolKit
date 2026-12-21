import { FormEvent, useEffect, useMemo, useState } from "react";
import { downloadCount, request } from "./api";
import { DataExplorer, type ExplorerColumn } from "./DataExplorer";
import { Banners, useAction } from "./feedback";
import { formatWhen, placeLabel, type AuditItem, type CountList, type InventoryUser, type Product, type Session } from "./types";

type Section = "products" | "lists" | "review" | "audit" | "people";

const LIST_STATUS_FILTERS = [
  { id: "draft", label: "Draft" },
  { id: "open", label: "Open" },
  { id: "review", label: "In review" },
  { id: "approved", label: "Approved" },
];

function statusLabel(status: string) {
  if (status === "review") return "In review";
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export function OfficePanel({ session, section, onUnauthorized }: { session: Session; section: Section; onUnauthorized: () => void }) {
  const { error, notice, setNotice, busy, run } = useAction(onUnauthorized);
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedPart, setSelectedPart] = useState<string | null>(null);
  const [addingProduct, setAddingProduct] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [productFamilyFilters, setProductFamilyFilters] = useState<string[]>([]);
  const [draftPart, setDraftPart] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const [draftFamily, setDraftFamily] = useState("");
  const [draftType, setDraftType] = useState("");
  const [draftExpected, setDraftExpected] = useState("0");
  const [families, setFamilies] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const [lists, setLists] = useState<CountList[]>([]);
  const [selectedListId, setSelectedListId] = useState<string | null>(null);
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleteConfirmName, setDeleteConfirmName] = useState("");
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerFamily, setPickerFamily] = useState("");
  const [pickerType, setPickerType] = useState("");
  const [listName, setListName] = useState("");
  const [hideExpected, setHideExpected] = useState(true);
  const [review, setReview] = useState<CountList | null>(null);
  const [listDetail, setListDetail] = useState<CountList | null>(null);
  const [expectedDrafts, setExpectedDrafts] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [audit, setAudit] = useState<AuditItem[]>([]);
  const [users, setUsers] = useState<InventoryUser[]>([]);

  async function loadAllProducts() {
    const pageSize = 200;
    const all: Product[] = [];
    let offset = 0;
    let total = Infinity;
    while (offset < total) {
      const result = await request<{ items: Product[]; total: number }>(
        session,
        `/api/products?limit=${pageSize}&offset=${offset}`,
      );
      all.push(...result.items);
      total = result.total ?? all.length;
      if (!result.items.length) break;
      offset += result.items.length;
    }
    setProducts(all);
    setCatalog(all);
    return all;
  }

  async function refreshLists() {
    setLists(await request<CountList[]>(session, "/api/count-lists?scope=all"));
  }

  async function loadFacets() {
    const facets = await request<{ families: string[]; types: string[] }>(session, "/api/products/facets");
    setFamilies(facets.families);
    setTypes(facets.types);
  }

  function fillProductForm(product: Product | null) {
    setDraftPart(product?.part_number || "");
    setDraftDescription(product?.description || "");
    setDraftFamily(product?.product_family || "");
    setDraftType(product?.product_type || "");
    setDraftExpected(String(product?.expected_qty ?? 0));
  }

  function selectProduct(product: Product) {
    setAddingProduct(false);
    setSelectedPart(product.part_number);
    fillProductForm(product);
  }

  function startAddProduct() {
    setSelectedPart(null);
    setAddingProduct(true);
    fillProductForm(null);
  }

  useEffect(() => {
    void run(async () => {
      if (section === "products") {
        await Promise.all([loadFacets(), loadAllProducts()]);
      }
      if (section === "lists") {
        await Promise.all([loadFacets(), refreshLists(), loadAllProducts()]);
      }
      if (section === "review") await refreshLists();
      if (section === "audit") setAudit((await request<{ items: AuditItem[] }>(session, "/api/audit?limit=100")).items);
      if (section === "people") setUsers(await request<InventoryUser[]>(session, "/api/users"));
    });
  }, [section, session]);

  function saveProduct(event: FormEvent) {
    event.preventDefault();
    const part = draftPart.trim();
    if (!part) {
      void run(async () => {
        throw new Error("Enter a part number.");
      });
      return;
    }
    void run(async () => {
      await request(session, "/api/products", {
        method: "POST",
        json: {
          part_number: part,
          description: draftDescription,
          product_family: draftFamily,
          product_type: draftType,
          expected_qty: Number(draftExpected || 0),
        },
      });
      const next = await loadAllProducts();
      const saved = next.find(item => item.part_number === part) || null;
      setAddingProduct(false);
      setSelectedPart(part);
      fillProductForm(saved);
      setNotice(addingProduct ? "Product created." : "Product updated.");
    });
  }

  function importFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const file = new FormData(formElement).get("file");
    if (!(file instanceof File) || !file.name) return;
    const body = new FormData();
    body.append("file", file);
    void run(async () => {
      const result = await request<{ created: number; updated: number; unchanged: number; skipped: number }>(session, "/api/products/import", { method: "POST", body });
      setNotice(`Import finished. ${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged, ${result.skipped} skipped.`);
      formElement.reset();
      setImportOpen(false);
      await loadAllProducts();
      await loadFacets();
    });
  }

  function resetCreateForm() {
    setListName("");
    setHideExpected(true);
    setPicked([]);
    setPickerQuery("");
    setPickerFamily("");
    setPickerType("");
  }

  function createList(event: FormEvent) {
    event.preventDefault();
    if (!picked.length) {
      void run(async () => {
        throw new Error("Select at least one product for the count list.");
      });
      return;
    }
    const parts = [...picked];
    void run(async () => {
      await request(session, "/api/count-lists", {
        method: "POST",
        json: {
          name: listName.trim(),
          hide_expected: hideExpected,
          part_numbers: parts,
          product_family: "",
          product_type: "",
        },
      });
      resetCreateForm();
      await refreshLists();
      setCreateOpen(false);
      setNotice(`Draft count list created with ${parts.length} part${parts.length === 1 ? "" : "s"}. Open it when the team should start.`);
    });
  }

  function rememberList(detail: CountList) {
    setListDetail(detail);
    const drafts: Record<string, string> = {};
    for (const item of detail.items || []) drafts[item.part_number] = String(item.expected_qty ?? 0);
    setExpectedDrafts(drafts);
  }

  async function loadListDetail(id: string) {
    rememberList(await request<CountList>(session, `/api/count-lists/${id}`));
  }

  function openList(id: string) {
    void run(async () => {
      await request(session, `/api/count-lists/${id}/open`, { method: "POST" });
      await refreshLists();
      setSelectedListId(id);
      await loadListDetail(id);
      setNotice("Count list is open for teams.");
    });
  }

  function saveListExpected(listId: string, partNumber: string) {
    const raw = expectedDrafts[partNumber] ?? "";
    const expected = Number(raw);
    if (!Number.isInteger(expected) || expected < 0) {
      void run(async () => {
        throw new Error("Expected quantity must be a whole number.");
      });
      return;
    }
    void run(async () => {
      rememberList(await request<CountList>(session, `/api/count-lists/${listId}/expected`, {
        method: "POST",
        json: { part_number: partNumber, expected_qty: expected },
      }));
      setNotice(`Updated the AP+ expected quantity for ${partNumber}.`);
    });
  }

  function importListExpected(listId: string, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const file = new FormData(formElement).get("file");
    if (!(file instanceof File) || !file.name) return;
    const body = new FormData();
    body.append("file", file);
    void run(async () => {
      const result = await request<CountList & { import: { updated: number; unchanged: number; skipped: number; skipped_locked: number } }>(
        session,
        `/api/count-lists/${listId}/expected/import`,
        { method: "POST", body },
      );
      rememberList(result);
      formElement.reset();
      setNotice(`List expected quantities updated. ${result.import.updated} changed, ${result.import.unchanged} unchanged, ${result.import.skipped_locked} locked ${result.import.skipped_locked === 1 ? "SKU" : "SKUs"} kept, ${result.import.skipped} skipped.`);
    });
  }

  function lockListPart(listId: string, partNumber: string, fromReview = false) {
    void run(async () => {
      const next = await request<CountList>(session, `/api/count-lists/${listId}/lock`, { method: "POST", json: { part_number: partNumber } });
      if (fromReview) setReview(next);
      else rememberList(next);
      setNotice(`${partNumber} is locked. Later AP+ updates will keep this confirmed quantity.`);
    });
  }

  function unlockListPart(listId: string, partNumber: string, fromReview = false) {
    void run(async () => {
      const next = await request<CountList>(session, `/api/count-lists/${listId}/unlock`, { method: "POST", json: { part_number: partNumber } });
      if (fromReview) setReview(next);
      else rememberList(next);
      setNotice(`${partNumber} is unlocked and can take a new AP+ expected quantity.`);
    });
  }

  function cancelDeleteConfirm() {
    setDeleteConfirmId(null);
    setDeleteConfirmName("");
  }

  function deleteList(list: CountList) {
    if (deleteConfirmId !== list.id || deleteConfirmName.trim() !== list.name) {
      void run(async () => {
        throw new Error("Type the exact list name to confirm permanent deletion.");
      });
      return;
    }
    void run(async () => {
      await request(session, `/api/count-lists/${list.id}`, { method: "DELETE" });
      cancelDeleteConfirm();
      setSelectedListId(null);
      setListDetail(null);
      await refreshLists();
      setNotice(`Deleted “${list.name}”. This cannot be undone.`);
    });
  }

  const visibleLists = useMemo(() => {
    if (!statusFilters.length) return lists;
    return lists.filter(list => statusFilters.includes(list.status));
  }, [lists, statusFilters]);

  const pickerProducts = useMemo(() => {
    const needle = pickerQuery.trim().toLowerCase();
    return catalog.filter(product => {
      if (pickerFamily && product.product_family !== pickerFamily) return false;
      if (pickerType && product.product_type !== pickerType) return false;
      if (!needle) return true;
      return `${product.part_number} ${product.description} ${product.product_family} ${product.product_type}`
        .toLowerCase()
        .includes(needle);
    });
  }, [catalog, pickerQuery, pickerFamily, pickerType]);

  const allVisiblePicked = pickerProducts.length > 0 && pickerProducts.every(product => picked.includes(product.part_number));

  function togglePicked(part: string) {
    setPicked(current => (current.includes(part) ? current.filter(item => item !== part) : [...current, part]));
  }

  function toggleVisibleSelection() {
    if (allVisiblePicked) {
      const visible = new Set(pickerProducts.map(product => product.part_number));
      setPicked(current => current.filter(part => !visible.has(part)));
      return;
    }
    setPicked(current => {
      const next = new Set(current);
      for (const product of pickerProducts) next.add(product.part_number);
      return [...next];
    });
  }

  const familyFilterChips = useMemo(
    () => families.map(family => ({ id: family, label: family })),
    [families],
  );

  const visibleProducts = useMemo(() => {
    if (!productFamilyFilters.length) return products;
    return products.filter(product => productFamilyFilters.includes(product.product_family));
  }, [products, productFamilyFilters]);

  const productColumns = useMemo<ExplorerColumn<Product>[]>(() => [
    {
      id: "part",
      label: "Part",
      sortValue: row => row.part_number,
      render: row => <strong className="inv-explorer__name">{row.part_number}</strong>,
    },
    {
      id: "description",
      label: "Description",
      sortValue: row => row.description || "",
      render: row => row.description || "—",
    },
    {
      id: "family",
      label: "Family",
      sortValue: row => row.product_family || "",
      render: row => row.product_family || "—",
    },
    {
      id: "type",
      label: "Type",
      sortValue: row => row.product_type || "",
      render: row => row.product_type || "—",
    },
    {
      id: "expected",
      label: "Expected",
      sortValue: row => row.expected_qty ?? 0,
      render: row => row.expected_qty ?? 0,
    },
  ], []);

  const listColumns = useMemo<ExplorerColumn<CountList>[]>(() => [
    {
      id: "name",
      label: "Name",
      sortValue: row => row.name,
      render: row => <strong className="inv-explorer__name">{row.name}</strong>,
    },
    {
      id: "status",
      label: "Status",
      sortValue: row => row.status,
      render: row => <span className={`inv-status inv-status--${row.status}`}>{statusLabel(row.status)}</span>,
    },
    {
      id: "progress",
      label: "Progress",
      sortValue: row => row.counted_count ?? 0,
      render: row => {
        const counted = row.counted_count ?? 0;
        const total = row.part_count ?? 0;
        const pct = total ? Math.round((counted / total) * 100) : 0;
        return (
          <div className="inv-progress">
            <span>{counted} / {total}</span>
            <span className="inv-progress__bar" aria-hidden>
              <span style={{ width: `${pct}%` }} />
            </span>
          </div>
        );
      },
    },
    {
      id: "parts",
      label: "Parts",
      sortValue: row => row.part_count ?? 0,
      render: row => row.part_count ?? 0,
    },
    {
      id: "expected",
      label: "Expected qty",
      sortValue: row => (row.hide_expected ? 0 : 1),
      render: row => (row.hide_expected ? "Hidden" : "Visible"),
    },
  ], []);

  function loadReview(id: string) {
    void run(async () => {
      setChecked([]);
      setReview(id ? await request<CountList>(session, `/api/count-lists/${id}/progress`) : null);
    });
  }

  function send(suffix: "/review" | "/approve", message: string) {
    if (!review) return;
    void run(async () => {
      setReview(await request<CountList>(session, `/api/count-lists/${review.id}${suffix}`, { method: "POST" }));
      await refreshLists();
      setNotice(message);
    });
  }

  function recount(event: FormEvent) {
    event.preventDefault();
    if (!review) return;
    void run(async () => {
      if (!checked.length) throw new Error("Check at least one part to recount.");
      setReview(await request<CountList>(session, `/api/count-lists/${review.id}/recount`, { method: "POST", json: { part_numbers: checked, reason } }));
      if (listDetail?.id === review.id) await loadListDetail(review.id);
      setChecked([]);
      setReason("");
      await refreshLists();
      setNotice("Recount requested. Previous quantities for those parts were cleared.");
    });
  }

  function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    void run(async () => {
      await request(session, "/api/users", { method: "POST", json: {
        username: String(form.get("username") || ""),
        display_name: String(form.get("display_name") || ""),
        password: String(form.get("password") || ""),
        role: String(form.get("role") || "employee"),
      } });
      formElement.reset();
      setUsers(await request<InventoryUser[]>(session, "/api/users"));
      setNotice("Account created.");
    });
  }

  function toggleUser(user: InventoryUser) {
    void run(async () => {
      await request(session, `/api/users/${user.id}`, { method: "PATCH", json: { active: !user.active } });
      setUsers(await request<InventoryUser[]>(session, "/api/users"));
      setNotice(user.active ? "Account deactivated." : "Account activated.");
    });
  }

  return <div className="inv-stack">
    <Banners error={error} notice={notice}/>
    {section === "products" && <section className="inv-panel">
      <div className="inv-panel__head">
        <div>
          <h2>Product records</h2>
          <p className="inv-muted">Search and select a product to update it, or add a new part below.</p>
        </div>
        <div className="inv-actions">
          <button type="button" className="inv-secondary" onClick={() => setImportOpen(value => !value)}>
            {importOpen ? "Hide import" : "Import AP+"}
          </button>
          <button type="button" className="inv-primary" onClick={startAddProduct}>
            Add product
          </button>
        </div>
      </div>

      {importOpen && (
        <div className="inv-create">
          <h3>Import an AP+ report</h3>
          <p className="inv-muted">Use the first sheet of an .xlsx file. The header row needs a part number column, plus description, product family, product type, and on-hand quantity when you have them.</p>
          <form onSubmit={importFile}>
            <label>Excel file<input name="file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required/></label>
            <button className="inv-primary" type="submit" disabled={busy}>Import</button>
          </form>
        </div>
      )}

      <DataExplorer
        rows={visibleProducts}
        columns={productColumns}
        rowId={row => row.part_number}
        searchPlaceholder="Filter products by part, description, family, or type"
        searchText={row => `${row.part_number} ${row.description} ${row.product_family} ${row.product_type}`}
        selectedId={addingProduct ? null : selectedPart}
        onSelect={selectProduct}
        detailTitle={row => row.part_number}
        filterChips={familyFilterChips}
        activeFilters={productFamilyFilters}
        onToggleFilter={id => setProductFamilyFilters(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id])}
        onClearFilters={() => setProductFamilyFilters([])}
        emptyMessage="No products match the current filters."
        showDetail={false}
      />

      {(selectedPart || addingProduct) ? (
        <section className="inv-explorer__detail" aria-label={addingProduct ? "Add product" : `Update ${selectedPart}`}>
          <header className="inv-explorer__detail-head">
            <h3>{addingProduct ? "Add product" : "Update part"}</h3>
            <p className="inv-muted">
              {addingProduct
                ? "Create a new product record."
                : `Editing ${selectedPart}. Save to update description, family, type, and expected quantity.`}
            </p>
          </header>
          <div className="inv-explorer__detail-body">
            <form className="inv-product-form" onSubmit={saveProduct}>
              <label>
                Part number
                <input
                  value={draftPart}
                  onChange={event => setDraftPart(event.target.value)}
                  required
                  readOnly={!addingProduct}
                  aria-readonly={!addingProduct}
                />
              </label>
              <label>
                Description
                <input value={draftDescription} onChange={event => setDraftDescription(event.target.value)}/>
              </label>
              <label>
                Product family
                <input value={draftFamily} onChange={event => setDraftFamily(event.target.value)} list="inv-product-families"/>
              </label>
              <label>
                Product type
                <input value={draftType} onChange={event => setDraftType(event.target.value)} list="inv-product-types"/>
              </label>
              <label>
                Expected quantity
                <input value={draftExpected} onChange={event => setDraftExpected(event.target.value)} inputMode="numeric"/>
              </label>
              <datalist id="inv-product-families">{families.map(family => <option key={family} value={family}/>)}</datalist>
              <datalist id="inv-product-types">{types.map(type => <option key={type} value={type}/>)}</datalist>
              <div className="inv-actions">
                <button className="inv-primary" type="submit" disabled={busy}>
                  {addingProduct ? "Create product" : "Save changes"}
                </button>
                {!addingProduct && (
                  <button type="button" className="inv-secondary" onClick={startAddProduct}>
                    Add another product
                  </button>
                )}
              </div>
            </form>
          </div>
        </section>
      ) : (
        <p className="inv-explorer__hint">Select a product to update it, or choose Add product.</p>
      )}
    </section>}
    {section === "lists" && <section className="inv-panel">
      <div className="inv-panel__head">
        <div>
          <h2>Count lists</h2>
          <p className="inv-muted">Search, filter, and open a list to inspect status, AP+ expected quantities, and locked SKUs.</p>
        </div>
        <button type="button" className="inv-primary" onClick={() => setCreateOpen(value => !value)}>
          {createOpen ? "Hide create form" : "Create draft"}
        </button>
      </div>

      {createOpen && (
        <div className="inv-create">
          <h3>New count list</h3>
          <p className="inv-muted">Select products from the catalog. The list starts with each part’s current AP+ expected quantity. Leave expected quantities visible when the team should lock a SKU after the count matches.</p>
          <form onSubmit={createList}>
            <label>Name<input value={listName} onChange={event => setListName(event.target.value)} required/></label>
            <label className="inv-check">
              <input type="checkbox" checked={hideExpected} onChange={event => setHideExpected(event.target.checked)}/>
              Hide expected quantities from counting teams
            </label>

            <div className="inv-picker">
              <div className="inv-picker__toolbar">
                <label className="inv-picker__search">
                  Search products
                  <input
                    value={pickerQuery}
                    onChange={event => setPickerQuery(event.target.value)}
                    placeholder="Part number or description"
                  />
                </label>
                <label>
                  Family
                  <select value={pickerFamily} onChange={event => setPickerFamily(event.target.value)}>
                    <option value="">Any family</option>
                    {families.map(family => <option key={family} value={family}>{family}</option>)}
                  </select>
                </label>
                <label>
                  Type
                  <select value={pickerType} onChange={event => setPickerType(event.target.value)}>
                    <option value="">Any type</option>
                    {types.map(type => <option key={type} value={type}>{type}</option>)}
                  </select>
                </label>
              </div>

              <div className="inv-picker__meta">
                <span>
                  {picked.length} selected · {pickerProducts.length} shown · {catalog.length} in catalog
                </span>
                <div className="inv-actions">
                  <button type="button" className="inv-secondary" onClick={toggleVisibleSelection} disabled={!pickerProducts.length}>
                    {allVisiblePicked ? "Clear shown" : "Select shown"}
                  </button>
                  <button type="button" className="inv-secondary" onClick={() => setPicked([])} disabled={!picked.length}>
                    Clear selection
                  </button>
                </div>
              </div>

              <div className="inv-picker__table-wrap">
                <table className="inv-picker__table">
                  <thead>
                    <tr>
                      <th>
                        <input
                          type="checkbox"
                          checked={allVisiblePicked}
                          onChange={toggleVisibleSelection}
                          aria-label="Select all shown products"
                          disabled={!pickerProducts.length}
                        />
                      </th>
                      <th>Part</th>
                      <th>Description</th>
                      <th>Family</th>
                      <th>Type</th>
                      <th>Expected</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pickerProducts.map(product => {
                      const selected = picked.includes(product.part_number);
                      return (
                        <tr
                          key={product.part_number}
                          className={selected ? "is-selected" : undefined}
                          onClick={() => togglePicked(product.part_number)}
                        >
                          <td onClick={event => event.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={() => togglePicked(product.part_number)}
                              aria-label={`Select ${product.part_number}`}
                            />
                          </td>
                          <td><strong>{product.part_number}</strong></td>
                          <td>{product.description || "—"}</td>
                          <td>{product.product_family || "—"}</td>
                          <td>{product.product_type || "—"}</td>
                          <td>{product.expected_qty ?? 0}</td>
                        </tr>
                      );
                    })}
                    {pickerProducts.length === 0 && (
                      <tr>
                        <td colSpan={6}>{catalog.length ? "No products match these filters." : "No products in the catalog yet. Import an AP+ report first."}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <button className="inv-primary" type="submit" disabled={busy || !picked.length || !listName.trim()}>
              Create draft{picked.length ? ` (${picked.length})` : ""}
            </button>
          </form>
        </div>
      )}

      <DataExplorer
        rows={visibleLists}
        columns={listColumns}
        rowId={row => row.id}
        searchPlaceholder="Filter lists by name or status"
        searchText={row => `${row.name} ${row.status} ${statusLabel(row.status)}`}
        selectedId={selectedListId}
        onSelect={row => {
          setSelectedListId(row.id);
          cancelDeleteConfirm();
          void run(async () => { await loadListDetail(row.id); });
        }}
        detailTitle={row => row.name}
        filterChips={LIST_STATUS_FILTERS}
        activeFilters={statusFilters}
        onToggleFilter={id => setStatusFilters(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id])}
        onClearFilters={() => setStatusFilters([])}
        emptyMessage="No count lists match the current filters."
        detailTabs={[
          {
            id: "parts",
            label: "AP+ quantities",
            render: row => {
              const detail = listDetail?.id === row.id ? listDetail : null;
              const frozen = row.status === "approved";
              if (!detail) return <p className="inv-muted">Loading this list’s parts…</p>;
              return (
                <div className="inv-list-expected">
                  <p className="inv-muted">AP+ has no API for these numbers. Update unlocked SKUs from a new spreadsheet or by editing a quantity. A locked SKU already matched the count, so a later refresh leaves that expected quantity unchanged.</p>
                  {!frozen && (
                    <form onSubmit={event => importListExpected(row.id, event)}>
                      <label>Update unlocked SKUs from an AP+ spreadsheet<input name="file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required/></label>
                      <button className="inv-secondary" type="submit" disabled={busy}>Import AP+ quantities</button>
                    </form>
                  )}
                  <div className="inv-table-wrap"><table>
                    <thead><tr><th>Part</th><th>Description</th><th>Counted</th><th>Expected</th><th>Lock</th></tr></thead>
                    <tbody>{(detail.items || []).map(item => (
                      <tr key={item.part_number}>
                        <td>{item.part_number}</td>
                        <td>{item.description}</td>
                        <td>{item.counted ? item.actual_qty : "Not counted"}</td>
                        <td>
                          {item.locked || frozen ? item.expected_qty : (
                            <div className="inv-expected-edit">
                              <input
                                inputMode="numeric"
                                value={expectedDrafts[item.part_number] ?? String(item.expected_qty ?? 0)}
                                onChange={event => setExpectedDrafts(current => ({ ...current, [item.part_number]: event.target.value }))}
                                aria-label={`Expected quantity for ${item.part_number}`}
                              />
                              <button type="button" className="inv-secondary" disabled={busy || String(item.expected_qty ?? 0) === (expectedDrafts[item.part_number] ?? "")} onClick={() => saveListExpected(row.id, item.part_number)}>Save</button>
                            </div>
                          )}
                        </td>
                        <td className="inv-row-actions">
                          {item.locked ? <span className="inv-status inv-status--approved">Locked</span> : null}
                          {item.can_lock && !frozen && <button type="button" className="inv-secondary" disabled={busy} onClick={() => lockListPart(row.id, item.part_number)}>Lock SKU</button>}
                          {item.locked && !frozen && <button type="button" className="inv-secondary" disabled={busy} onClick={() => unlockListPart(row.id, item.part_number)}>Unlock</button>}
                        </td>
                      </tr>
                    ))}</tbody>
                  </table></div>
                </div>
              );
            },
          },
          {
            id: "details",
            label: "Details",
            render: row => (
              <dl className="inv-detail-grid">
                <div><dt>Status</dt><dd><span className={`inv-status inv-status--${row.status}`}>{statusLabel(row.status)}</span></dd></div>
                <div><dt>Parts</dt><dd>{row.part_count ?? 0}</dd></div>
                <div><dt>Counted</dt><dd>{row.counted_count ?? 0}</dd></div>
                <div><dt>Expected quantities</dt><dd>{row.hide_expected ? "Hidden from teams" : "Visible to teams"}</dd></div>
                <div><dt>List id</dt><dd className="inv-mono">{row.id}</dd></div>
              </dl>
            ),
          },
          {
            id: "actions",
            label: "Actions",
            render: row => (
              <div className="inv-list-actions">
                <div className="inv-actions">
                  {row.status === "draft" && (
                    <button type="button" className="inv-primary" disabled={busy} onClick={() => openList(row.id)}>
                      Open for counting
                    </button>
                  )}
                  <button
                    type="button"
                    className="inv-secondary"
                    disabled={busy}
                    onClick={() => void run(async () => {
                      await downloadCount(session, row.id);
                      setNotice("Reconciled report downloaded.");
                    })}
                  >
                    Export report
                  </button>
                  {deleteConfirmId !== row.id && (
                    <button
                      type="button"
                      className="inv-danger"
                      disabled={busy}
                      onClick={() => {
                        setDeleteConfirmId(row.id);
                        setDeleteConfirmName("");
                      }}
                    >
                      Delete list
                    </button>
                  )}
                </div>
                {row.status === "draft" ? null : (
                  <p className="inv-muted">Use Review to send for approval, request recounts, or approve this list.</p>
                )}
                {deleteConfirmId === row.id && (
                  <div className="inv-delete-confirm">
                    <p className="inv-delete-confirm__warn">
                      This permanently deletes <strong>{row.name}</strong> and all of its count data. It cannot be recovered.
                    </p>
                    <label>
                      Type the list name to confirm
                      <input
                        value={deleteConfirmName}
                        onChange={event => setDeleteConfirmName(event.target.value)}
                        placeholder={row.name}
                        autoComplete="off"
                      />
                    </label>
                    <div className="inv-actions">
                      <button
                        type="button"
                        className="inv-danger"
                        disabled={busy || deleteConfirmName.trim() !== row.name}
                        onClick={() => deleteList(row)}
                      >
                        Permanently delete
                      </button>
                      <button type="button" className="inv-secondary" disabled={busy} onClick={cancelDeleteConfirm}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ),
          },
        ]}
      />
    </section>}
    {section === "review" && <section className="inv-panel">
      <h2>Counting progress</h2>
      <label>Count list<select value={review?.id || ""} onChange={event => loadReview(event.target.value)}><option value="">Choose a list</option>{lists.map(list => <option key={list.id} value={list.id}>{list.name} · {list.status}</option>)}</select></label>
      {review && <>
        <div className="inv-kpis"><div><strong>{review.totals?.counted ?? 0}</strong><span>counted</span></div><div><strong>{review.totals?.uncounted ?? 0}</strong><span>still open</span></div><div><strong>{review.totals?.discrepancies ?? 0}</strong><span>discrepancies</span></div></div>
        <div className="inv-table-wrap"><table><thead><tr><th></th><th>Part</th><th>Description</th><th>Expected</th><th>Counted</th><th>Variance</th><th>Lock</th><th>Locations</th><th>Teams</th></tr></thead><tbody>{(review.items || []).map(item => <tr key={item.part_number}><td><input type="checkbox" checked={checked.includes(item.part_number)} onChange={event => setChecked(current => event.target.checked ? [...current, item.part_number] : current.filter(part => part !== item.part_number))} aria-label={`Recount ${item.part_number}`}/></td><td>{item.part_number}</td><td>{item.description}</td><td>{item.expected_qty}</td><td>{item.counted ? item.actual_qty : "—"}</td><td className={item.variance ? "inv-bad" : ""}>{item.counted ? item.variance : "—"}</td><td className="inv-row-actions">{item.locked ? <><span className="inv-status inv-status--approved">Locked</span>{review.status !== "approved" && <button type="button" className="inv-secondary" disabled={busy} onClick={() => unlockListPart(review.id, item.part_number, true)}>Unlock</button>}</> : item.can_lock && review.status !== "approved" ? <button type="button" className="inv-secondary" disabled={busy} onClick={() => lockListPart(review.id, item.part_number, true)}>Lock SKU</button> : "—"}</td><td>{item.locations.map(placeLabel).join(", ")}</td><td>{item.teams.join(", ")}</td></tr>)}</tbody></table></div>
        <form onSubmit={recount}><label>Reason for recount<input value={reason} onChange={event => setReason(event.target.value)} required/></label><button className="inv-secondary" type="submit" disabled={busy}>Request recount for checked parts</button></form>
        <div className="inv-actions">
          {review.status === "open" && <button type="button" className="inv-secondary" disabled={busy} onClick={() => send("/review", "Count list sent for review.")}>Send for review</button>}
          {(review.status === "open" || review.status === "review") && <button type="button" className="inv-primary" disabled={busy} onClick={() => send("/approve", "Count approved.")}>Approve count</button>}
          <button type="button" className="inv-secondary" disabled={busy} onClick={() => void run(async () => { await downloadCount(session, review.id); setNotice("Reconciled report downloaded."); })}>Export reconciled report</button>
        </div>
      </>}
    </section>}
    {section === "audit" && <section className="inv-panel"><h2>Audit history</h2><div className="inv-table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>What changed</th></tr></thead><tbody>{audit.map(item => <tr key={item.id}><td>{formatWhen(item.created_at)}</td><td>{item.actor_name}</td><td>{item.action}</td><td>{item.summary}</td></tr>)}</tbody></table></div></section>}
    {section === "people" && <section className="inv-panel">
      <h2>People</h2>
      <form onSubmit={createUser}><label>Username<input name="username" required/></label><label>Display name<input name="display_name"/></label><label>Password<input name="password" type="password" required minLength={8}/></label><label>Role<select name="role" defaultValue="employee"><option value="employee">Employee</option><option value="admin">Administrator</option></select></label><button className="inv-primary" type="submit" disabled={busy}>Create account</button></form>
      <div className="inv-table-wrap"><table><thead><tr><th>Username</th><th>Name</th><th>Role</th><th>Status</th><th></th></tr></thead><tbody>{users.map(user => <tr key={user.id}><td>{user.username}</td><td>{user.display_name}</td><td>{user.role}</td><td>{user.active ? "Active" : "Inactive"}</td><td>{user.id !== session.user.id && <button type="button" className="inv-secondary" onClick={() => toggleUser(user)}>{user.active ? "Deactivate" : "Activate"}</button>}</td></tr>)}</tbody></table></div>
    </section>}
  </div>;
}
