import { ProductScanner, type ProductLabel } from "../../../../shared/ProductScanner";
import { FormEvent, useState } from "react";
import { request } from "./api";
import { Banners, useAction } from "./feedback";
import { AREAS, type AreaCode, type LocationRecord, type Session } from "./types";

export function ScanPanel({ session, onUnauthorized }: { session: Session; onUnauthorized: () => void }) {
  const { error, notice, setNotice, busy, run } = useAction(onUnauthorized);
  const [area, setArea] = useState<AreaCode>("WH1_BS");
  const [barcode, setBarcode] = useState("");
  const [pending, setPending] = useState(false);
  const [location, setLocation] = useState<LocationRecord | null>(null);
  const [part, setPart] = useState("");
  const [quantity, setQuantity] = useState("");
  const [slot, setSlot] = useState("");

  function scan(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const found = await request<LocationRecord>(session, "/api/locations/scan", { method: "POST", json: { barcode, area } });
      setPending(false);
      setPart("");
      setQuantity("");
      setSlot("");
      setLocation(found);
      setBarcode("");
      setNotice(found.created ? "Location registered." : "Location found.");
    });
  }

  function saveStock(event: FormEvent) {
    event.preventDefault();
    if (!location || pending) return;
    const qty = Number(quantity);
    void run(async () => {
      if (!Number.isInteger(qty) || qty < 0) throw new Error("Enter a whole number.");
      const path = location.storage === "pallet"
        ? `/api/locations/${location.id}/pallets`
        : `/api/locations/${location.id}/loose`;
      const method = location.storage === "pallet" ? "POST" : "PUT";
      const json = location.storage === "pallet"
        ? { part_number: part, quantity: qty, slot_label: slot }
        : { part_number: part, quantity: qty };
      const updated = await request<LocationRecord>(session, path, { method, json });
      setLocation(updated);
      setPart("");
      setQuantity("");
      setSlot("");
      setNotice("Location updated.");
    });
  }

  function removePallet(id: string) {
    void run(async () => {
      setLocation(await request<LocationRecord>(session, `/api/pallets/${id}`, { method: "DELETE" }));
      setNotice("Pallet removed.");
    });
  }

  function removeLoose(partNumber: string) {
    if (!location) return;
    void run(async () => {
      setLocation(await request<LocationRecord>(session, `/api/locations/${location.id}/loose?part_number=${encodeURIComponent(partNumber)}`, { method: "DELETE" }));
      setNotice("Loose quantity removed.");
    });
  }

  return <div className="inv-stack">
    <Banners error={error} notice={notice}/>
    <section className="inv-panel">
      <h2>Scan a location</h2>
      <p className="inv-muted">Choose the area you are standing in. A new barcode is registered automatically. An existing barcode opens that shelf or rack.</p>
      <div className="inv-areas" role="group" aria-label="Warehouse area">
        {AREAS.map(item => <button type="button" key={item.code} className={area === item.code ? "selected" : ""} aria-pressed={area === item.code} onClick={() => setArea(item.code)}>{item.label}<small>{item.hint}</small></button>)}
      </div>
      <form className="inv-scan" onSubmit={scan}>
        <label>Barcode<input value={barcode} onChange={event => setBarcode(event.target.value)} autoComplete="off" autoFocus required/></label>
        <button className="inv-primary" type="submit" disabled={busy}>Open location</button>
      </form>
    </section>
    {location && <section className="inv-panel">
      {location.warning && <div className="inv-banner warn" role="status">{location.warning}</div>}
      <h2>{location.area_label} · {location.barcode}</h2>
      <p className="inv-muted">{location.storage === "pallet" ? "Rack. The same part can sit on more than one pallet." : "Open-stock shelf. Each part has one loose quantity."}</p>
      <div className="inv-table-wrap">
        <table>
          <thead><tr><th>Part</th><th>Description</th>{location.storage === "pallet" && <th>Pallet</th>}<th>Quantity</th><th></th></tr></thead>
          <tbody>
            {location.storage === "pallet" ? location.pallets.map(pallet => <tr key={pallet.id}><td>{pallet.part_number}</td><td>{pallet.description}</td><td>{pallet.slot_label}</td><td>{pallet.quantity}</td><td><button type="button" className="inv-danger" onClick={() => removePallet(pallet.id)}>Remove</button></td></tr>) : location.loose.map(row => <tr key={row.id}><td>{row.part_number}</td><td>{row.description}</td><td>{row.quantity}</td><td><button type="button" className="inv-danger" onClick={() => removeLoose(row.part_number)}>Remove</button></td></tr>)}
            {(location.storage === "pallet" ? location.pallets.length : location.loose.length) === 0 && <tr><td colSpan={5}>Nothing stored at this location yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <ProductScanner key={location.id} disabled={busy} onPending={setPending}
        lookup={code => request<ProductLabel>(session, `/api/products/scan?barcode=${encodeURIComponent(code)}`)}
        apply={label => {
          if (quantity && part !== label.part_number) throw new Error("Save or clear the current part first.");
          if (quantity && !/^\d+$/.test(quantity)) throw new Error("Correct the quantity before scanning.");
          setPart(label.part_number);
          setQuantity(value => String(Number(value) + label.pieces));
        }} />
      <form className="inv-line" onSubmit={saveStock}>
        <label>Part number<input value={part} onChange={event => setPart(event.target.value)} required/></label>
        {location.storage === "pallet" && <label>Pallet label<input value={slot} onChange={event => setSlot(event.target.value)}/></label>}
        <label>Quantity<input value={quantity} onChange={event => setQuantity(event.target.value)} inputMode="numeric" required/></label>
        <button className="inv-secondary" type="submit" disabled={busy || pending}>{location.storage === "pallet" ? "Add pallet" : "Save loose quantity"}</button>
      </form>
    </section>}
  </div>;
}
