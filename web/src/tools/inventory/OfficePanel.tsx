import { FormEvent, useEffect, useMemo, useState } from "react";
import { BarcodeFields, barcodeChanges, barcodeDrafts, barcodeColumns, BarcodeHeaders, BarcodeCells } from "../../../../shared/ProductBarcodes";
import { FolderBar, masterColumns, SourceLists, type CountFolder, type MasterPart } from "../../../../shared/CountFolders";
import { AdminScanHistory, type AdminScan } from "../../../../shared/AdminScanHistory";
import { downloadCount, request } from "./api";
import { DataExplorer, type ExplorerColumn } from "./DataExplorer";
import { Banners, useAction } from "./feedback";
import { formatWhen, placeLabel, type AuditItem, type CountList, type Product, type Session } from "./types";

type Section = "products" | "lists" | "review" | "audit";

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
  const [draftPart, setDraftPart] = useState("");
  const [draftDescription, setDraftDescription] = useState("");
  const [draftName, setDraftName] = useState("");
  const [codes, setCodes] = useState(() => barcodeDrafts(null));
  const [draftExpected, setDraftExpected] = useState("0");
  const [folders, setFolders] = useState<CountFolder[]>([]);
  const [folder, setFolder] = useState("all");
  const [master, setMaster] = useState<MasterPart[] | null>(null);
  const [selectedPartTotal, setSelectedPartTotal] = useState<string | null>(null);
  const [lists, setLists] = useState<CountList[]>([]);
  const [selectedListId, setSelectedListId] = useState<string | null>(null);
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [deleteConfirmName, setDeleteConfirmName] = useState("");
  const [catalog, setCatalog] = useState<Product[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [pickerQuery, setPickerQuery] = useState("");
  const [listName, setListName] = useState("");
  const [hideExpected, setHideExpected] = useState(true);
  const [review, setReview] = useState<CountList | null>(null);
  const [listDetail, setListDetail] = useState<CountList | null>(null);
  const [expectedDrafts, setExpectedDrafts] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [audit, setAudit] = useState<AuditItem[]>([]);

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

  function selectFolder(id: string) {
    setFolder(id);
    setMaster(null);
    setSelectedListId(null);
    setListDetail(null);
    setStatusFilters([]);
    cancelDeleteConfirm();
  }

  async function createFolder(name: string) {
    let created = false;
    await run(async () => {
      const next = await request<CountFolder>(session, "/api/count-lists/folders", { method: "POST", json: { name } });
      setFolders(current => [...current, next].sort((a, b) => a.name.localeCompare(b.name)));
      selectFolder(next.id);
      setNotice(`Created “${next.name}”. Create a list here or move an existing one from All folders.`);
      created = true;
    });
    return created;
  }

  function moveList(list: CountList, target: string) {
    void run(async () => {
      await request(session, `/api/count-lists/${list.id}/folder`, {
        method: "PATCH", json: { folder_id: target || null },
      });
      await refreshLists();
      if (folder !== "all") selectFolder(target || "unfiled");
      setNotice(`Moved “${list.name}” to ${folders.find(f => f.id === target)?.name || "Unfiled"}.`);
    });
  }

  function showMaster(scope = folder) {
    void run(async () => {
      const rows = await request<MasterPart[]>(session, "/api/count-lists/master?folder=" + encodeURIComponent(scope));
      setSelectedPartTotal(null);
      setMaster(rows);
      setCreateOpen(false);
    });
  }

  async function refreshLists() {
    setLists(await request<CountList[]>(session, "/api/count-lists?scope=all"));
  }

  function fillProductForm(product: Product | null) {
    setCodes(barcodeDrafts(product));
    setDraftPart(product?.part_number || "");
    setDraftDescription(product?.description || "");
    setDraftName(product?.product_name || "");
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
        await loadAllProducts();
      }
      if (section === "lists") {
        setMaster(null);
        await Promise.all([refreshLists(), loadAllProducts(),
          request<CountFolder[]>(session, "/api/count-lists/folders").then(setFolders)]);
      }
      if (section === "review") await refreshLists();
      if (section === "audit") setAudit((await request<{ items: AuditItem[] }>(session, "/api/audit?limit=100")).items);
    });
  }, [section, session]);

  function saveProduct(event: FormEvent<HTMLFormElement>) {
    const data = new FormData(event.currentTarget);
    event.preventDefault();
    const part = draftPart.trim();
    if (!part) {
      void run(async () => {
        throw new Error("Enter a part number.");
      });
      return;
    }
    void run(async () => {
      const result = await request<Product>(session, addingProduct ? "/api/products/labels" : "/api/products", {
        method: addingProduct ? "POST" : "PATCH",
        json: addingProduct ? {
          single_barcode: data.get("single_barcode"),
          package_barcode: data.get("package_barcode"),
          product_name: data.get("product_name"),
          description: draftDescription,
          part_number: part,
          pieces: Number(data.get("pieces")),
        } : {
          part_number: part,
          description: draftDescription,
          product_name: draftName,
          barcode_changes: barcodeChanges(codes),
          expected_qty: Number(draftExpected || 0),
        },
      });
      const next = await loadAllProducts();
      const saved = next.find(item => item.part_number === result.part_number) || result;
      setAddingProduct(false);
      setSelectedPart(result.part_number);
      fillProductForm(saved);
      setNotice(addingProduct ? "Product and both barcodes saved." : "Product updated.");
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
      const result = await request<{ created: number; updated: number; unchanged: number; skipped: number; errors: { row: number; message: string }[] }>(session, "/api/products/import", { method: "POST", body });
      setNotice(`Import finished. ${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged, ${result.skipped} skipped. ${result.errors?.slice(0, 3).map(e => `Row ${e.row}: ${e.message}`).join(" ") || ""}`);
      formElement.reset();
      setImportOpen(false);
      await loadAllProducts();
    });
  }

  function resetCreateForm() {
    setListName("");
    setHideExpected(true);
    setPicked([]);
    setPickerQuery("");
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
          folder_id: folder === "all" || folder === "unfiled" ? null : folder,
          hide_expected: hideExpected,
          part_numbers: parts,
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

  function removeScan(listId: string, scan: AdminScan, fromReview = false) {
    void run(async () => {
      const path = `/api/count-lists/${listId}`;
      await request(session, `${path}/scans/${scan.id}`, {
        method: "PATCH", json: { action: "remove", version: scan.version },
      });
      const updated = await request<CountList>(session, path);
      if (fromReview) setReview(updated);
      else setListDetail(updated);
      await refreshLists();
      setNotice(`Removed ${scan.packages * scan.pieces} pieces from ${scan.area}, bay ${scan.bay}.`);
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
    return lists.filter(list => (folder === "all" || (list.folder_id || "unfiled") === folder)
      && (!statusFilters.length || statusFilters.includes(list.status)));
  }, [lists, statusFilters, folder]);

  const pickerProducts = useMemo(() => {
    const needle = pickerQuery.trim().toLowerCase();
    return catalog.filter(product => {
      if (!needle) return true;
      return `${product.part_number} ${product.description} ${product.product_name} ${product.barcodes?.map(b => b.barcode).join(" ") || ""}`
        .toLowerCase()
        .includes(needle);
    });
  }, [catalog, pickerQuery]);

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

  const productColumns = useMemo<ExplorerColumn<Product>[]>(() => [
    {
      id: "part",
      label: "Part",
      sortValue: row => row.part_number,
      render: row => <strong className="inv-explorer__name">{row.part_number}</strong>,
    },
    {
      id: "product_name",
      label: "Product name",
      sortValue: row => row.product_name,
      render: row => row.product_name || "—",
    },
    {
      id: "description",
      label: "Description",
      sortValue: row => row.description || "",
      render: row => row.description || "—",
    },
    ...barcodeColumns<Product>(),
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
      render: row => <><strong className="inv-explorer__name">{row.name}</strong><div className="inv-muted">{row.folder_name}</div></>,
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
            {importOpen ? "Hide import" : "Import products"}
          </button>
          <button type="button" className="inv-primary" onClick={startAddProduct}>
            Add product
          </button>
        </div>
      </div>

      {importOpen && (
        <div className="inv-create">
          <h3>Import products or AP+ stock</h3>
          <p className="inv-muted">Use the first sheet of an .xlsx file. Use one row per product with Part Number, Product Name, Description, Single Unit Barcode, Packaged Unit Barcode and Pieces per Package. Both codes must be distinct. Older sheets need both a single and a package row per part. Format barcodes and part numbers as text. AP+ stock-only sheets update existing parts.</p>
          <form onSubmit={importFile}>
            <label>Excel file<input name="file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required/></label>
            <button className="inv-primary" type="submit" disabled={busy}>Import</button>
          </form>
        </div>
      )}

      <DataExplorer
        rows={products}
        columns={productColumns}
        rowId={row => row.part_number}
        searchPlaceholder="Filter products by part, name, description or barcode"
        searchText={row => `${row.part_number} ${row.barcodes?.map(b => b.barcode).join(" ") || ""} ${row.description} ${row.product_name}`}
        selectedId={addingProduct ? null : selectedPart}
        onSelect={selectProduct}
        detailTitle={row => row.part_number}
        emptyMessage="No products match the current filters."
        showDetail={false}
      />

      {(selectedPart || addingProduct) ? (
        <section className="inv-explorer__detail" aria-label={addingProduct ? "Add product" : `Update ${selectedPart}`}>
          <header className="inv-explorer__detail-head">
            <h3>{addingProduct ? "Add product" : "Update part"}</h3>
            <p className="inv-muted">
              {addingProduct
                ? "Scan both side barcodes. A single adds one piece. A package adds the number of pieces entered below."
                : `Editing ${selectedPart}. Scan or type a replacement barcode. Changes apply to future scans only.`}
            </p>
          </header>
          <div className="inv-explorer__detail-body">
            <form className="inv-product-form" onSubmit={saveProduct}>
              {addingProduct && <>
                {(["single_barcode", "package_barcode"] as const).map(key => (
                  <label key={key}>{key === "single_barcode" ? "Single-unit barcode" : "Packaged-unit barcode"}
                    <input name={key} autoFocus={key === "single_barcode"} required autoComplete="off"
                      pattern=".*\S.*" placeholder="Scan or type the barcode"
                      onKeyDown={event => {
                        if (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey)) {
                          event.preventDefault();
                          const next = key === "single_barcode" ? "package_barcode" : "product_name";
                          event.currentTarget.form?.querySelector<HTMLInputElement>(`[name="${next}"]`)?.focus();
                        }
                      }} />
                  </label>
                ))}
              </>}
              <label>Product name
                <input name="product_name" value={draftName} onChange={event => setDraftName(event.target.value)} required maxLength={160}/>
              </label>
              <label>Description
                <input value={draftDescription} required={addingProduct} maxLength={400} onChange={event => setDraftDescription(event.target.value)}/>
              </label>
              <label>Part number
                <input value={draftPart} onChange={event => setDraftPart(event.target.value)} required maxLength={64} readOnly={!addingProduct}/>
              </label>
              {addingProduct ? (
                <label>Pieces per package
                  <input name="pieces" type="number" min={2} max={10000000} step={1} inputMode="numeric" required/>
                  <small>Enter the number of pieces in one box or bundle.</small>
                </label>
              ) : <>
                <BarcodeFields rows={codes} change={setCodes} />
                <label>
                  Expected quantity
                  <input value={draftExpected} onChange={event => setDraftExpected(event.target.value)} inputMode="numeric"/>
                </label>
              </>}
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
          <p className="inv-muted">Choose a folder to view its lists or check combined quantities by part number.</p>
        </div>
        <div className="inv-actions">
        <button type="button" className="inv-secondary" disabled={busy}
          onClick={() => master ? setMaster(null) : showMaster()}>{master ? "Back to lists" : "Master list"}</button>
        <button type="button" className="inv-primary" disabled={busy} onClick={() => { setMaster(null); setCreateOpen(value => !value); }}>
          {createOpen ? "Hide create form" : "Create list"}
        </button>
        </div>
      </div>
      <FolderBar folders={folders} busy={busy} value={folder}
        select={id => { selectFolder(id); if (master) showMaster(id); }} create={createFolder} />

      {createOpen && (
        <div className="inv-create">
          <h3>New count list · {folders.find(f => f.id === folder)?.name || "Unfiled"}</h3>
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
                    placeholder="Part number, product name or description"
                  />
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
                      <th>Product name</th>
                      <BarcodeHeaders />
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
                          <td>{product.product_name || "—"}</td>
                          <BarcodeCells product={product} />
                          <td>{product.expected_qty ?? 0}</td>
                        </tr>
                      );
                    })}
                    {pickerProducts.length === 0 && (
                      <tr>
                        <td colSpan={7}>{catalog.length ? "No products match these filters." : "No products in the catalog yet. Import an AP+ report first."}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <button className="inv-primary" type="submit" disabled={busy || !picked.length || !listName.trim()}>
              Create list{picked.length ? ` (${picked.length})` : ""}
            </button>
          </form>
        </div>
      )}

      {master ? <section>
        <div className="inv-panel__head">
          <h3>Master list · {master.length} unique parts</h3>
          <button type="button" className="inv-secondary" disabled={busy} onClick={() => showMaster()}>Refresh totals</button>
        </div>
        <p className="inv-muted">Includes all list statuses in the selected folders. Expected and counted quantities are added across lists, including repeated counts. Select a part to see each list.</p>
        <DataExplorer rows={master} columns={masterColumns} rowId={row => row.part_number}
          searchPlaceholder="Filter by part, name, description or barcode" searchText={row => [row.part_number, row.product_name, row.description, ...row.barcodes.map(b => b.barcode)].join(" ")}
          selectedId={selectedPartTotal} onSelect={row => setSelectedPartTotal(row.part_number)}
          detailTitle={row => row.part_number} detailTabs={[{ id: "sources", label: "Source lists", render: row => <SourceLists row={row} /> }]}
          emptyMessage="No parts in this selection." />
      </section> : <DataExplorer
        rows={visibleLists}
        columns={listColumns}
        rowId={row => row.id}
        searchPlaceholder="Filter by list, folder or status"
        searchText={row => `${row.name} ${row.folder_name} ${row.status} ${statusLabel(row.status)}`}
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
                  <label>Move to folder
                    <select disabled={busy} value={row.folder_id || ""} onChange={event => moveList(row, event.target.value)}>
                      <option value="">Unfiled</option>
                      {folders.map(f => <option value={f.id} key={f.id}>{f.name}</option>)}
                    </select>
                  </label>
                  <p className="inv-muted">AP+ has no API for these numbers. Update unlocked SKUs from a new spreadsheet or by editing a quantity. A locked SKU already matched the count, so a later refresh leaves that expected quantity unchanged.</p>
                  {!frozen && (
                    <form onSubmit={event => importListExpected(row.id, event)}>
                      <label>Update unlocked SKUs from an AP+ spreadsheet<input name="file" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required/></label>
                      <button className="inv-secondary" type="submit" disabled={busy}>Import AP+ quantities</button>
                    </form>
                  )}
                  <div className="inv-table-wrap"><table>
                    <thead><tr><th>Part</th><th>Description</th><BarcodeHeaders /><th>Counted</th><th>Expected</th><th>Lock</th></tr></thead>
                    <tbody>{(detail.items || []).map(item => (
                      <tr key={item.part_number}>
                        <td>{item.part_number}</td>
                        <td>{item.description}</td>
                        <BarcodeCells product={item} />
                        <td>{item.counted ? item.actual_qty : "Not counted"}
                          <AdminScanHistory scans={item.scans} part={item.part_number} locked={item.locked}
                            approved={detail.status === "approved"} busy={busy} onRemove={scan => removeScan(detail.id, scan)} />
                        </td>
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
                          {item.locked ? <span><span className="inv-status inv-status--approved">Locked</span>{item.locked_at && <small>Matched {formatWhen(item.locked_at)}{item.locked_by_name && ' · ' + item.locked_by_name}</small>}</span> : null}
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
      />}
    </section>}
    {section === "review" && <section className="inv-panel">
      <h2>Counting progress</h2>
      <label>Count list<select value={review?.id || ""} onChange={event => loadReview(event.target.value)}><option value="">Choose a list</option>{lists.map(list => <option key={list.id} value={list.id}>{list.folder_name} / {list.name} · {list.status}</option>)}</select></label>
      {review && <>
        <div className="inv-kpis"><div><strong>{review.totals?.counted ?? 0}</strong><span>counted</span></div><div><strong>{review.totals?.uncounted ?? 0}</strong><span>still open</span></div><div><strong>{review.totals?.discrepancies ?? 0}</strong><span>discrepancies</span></div></div>
        <div className="inv-table-wrap"><table><thead><tr><th></th><th>Part</th><th>Description</th><th>Expected</th><th>Counted</th><th>Variance</th><th>Lock</th><th>Locations</th><th>Teams</th></tr></thead><tbody>{(review.items || []).map(item => <tr key={item.part_number}><td><input type="checkbox" checked={checked.includes(item.part_number)} onChange={event => setChecked(current => event.target.checked ? [...current, item.part_number] : current.filter(part => part !== item.part_number))} aria-label={`Recount ${item.part_number}`}/></td><td>{item.part_number}</td><td>{item.description}</td><td>{item.expected_qty}</td><td>{item.counted ? item.actual_qty : "—"}
          <AdminScanHistory scans={item.scans} part={item.part_number} locked={item.locked}
            approved={review.status === "approved"} busy={busy} onRemove={scan => removeScan(review.id, scan, true)} />
        </td><td className={item.variance ? "inv-bad" : ""}>{item.counted ? item.variance : "—"}</td><td className="inv-row-actions">{item.locked ? <><span><span className="inv-status inv-status--approved">Locked</span>{item.locked_at && <small>Matched {formatWhen(item.locked_at)}{item.locked_by_name && ' · ' + item.locked_by_name}</small>}</span>{review.status !== "approved" && <button type="button" className="inv-secondary" disabled={busy} onClick={() => unlockListPart(review.id, item.part_number, true)}>Unlock</button>}</> : item.can_lock && review.status !== "approved" ? <button type="button" className="inv-secondary" disabled={busy} onClick={() => lockListPart(review.id, item.part_number, true)}>Lock SKU</button> : "—"}</td><td>{item.locations.map(placeLabel).join(", ")}</td><td>{item.teams.join(", ")}</td></tr>)}</tbody></table></div>
        <form className="inv-recount" onSubmit={recount}><label>Reason for recount<input value={reason} onChange={event => setReason(event.target.value)} required/></label><button className="inv-secondary" type="submit" disabled={busy}>Request recount for checked parts</button></form>
        <div className="inv-actions">
          {review.status === "open" && <button type="button" className="inv-secondary" disabled={busy} onClick={() => send("/review", "Count list sent for review.")}>Send for review</button>}
          {(review.status === "open" || review.status === "review") && <button type="button" className="inv-primary" disabled={busy} onClick={() => send("/approve", "Count approved.")}>Approve count</button>}
          <button type="button" className="inv-secondary" disabled={busy} onClick={() => void run(async () => { await downloadCount(session, review.id); setNotice("Reconciled report downloaded."); })}>Export reconciled report</button>
        </div>
      </>}
    </section>}
    {section === "audit" && <section className="inv-panel"><h2>Audit history</h2><div className="inv-table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>What changed</th></tr></thead><tbody>{audit.map(item => <tr key={item.id}><td>{formatWhen(item.created_at)}</td><td>{item.actor_name}</td><td>{item.action}</td><td>{item.summary}</td></tr>)}</tbody></table></div></section>}
  </div>;
}
