import { ProductScanner, type ProductLabel } from "../../../../shared/ProductScanner";
import { FormEvent, useEffect, useState } from "react";
import { postEntry, request, uuid } from "./api";
import { Banners, useAction } from "./feedback";
import { AREAS, type AreaCode, type CountList, type LocationRecord, type Session } from "./types";

type Team = { team_name: string; member_one: string; member_two: string };
type Line = { part_number: string; quantity: string; pallet_key: string };

const TEAM_KEY = "schwalbe.inventory.team";

function loadTeam(): Team | null {
  try { return JSON.parse(sessionStorage.getItem(TEAM_KEY) || "null"); } catch { return null; }
}

export function CountPanel({ session, onUnauthorized }: { session: Session; onUnauthorized: () => void }) {
  const { error, notice, setNotice, busy, run } = useAction(onUnauthorized);
  const [team, setTeam] = useState<Team | null>(loadTeam);
  const [teamName, setTeamName] = useState("");
  const [memberOne, setMemberOne] = useState("");
  const [memberTwo, setMemberTwo] = useState("");
  const [lists, setLists] = useState<CountList[]>([]);
  const [active, setActive] = useState<CountList | null>(null);
  const [area, setArea] = useState<AreaCode>("WH1_BS");
  const [barcode, setBarcode] = useState("");
  const [pending, setPending] = useState(false);
  const [location, setLocation] = useState<LocationRecord | null>(null);
  const [lines, setLines] = useState<Line[]>([]);

  useEffect(() => {
    if (!team) return;
    void run(async () => { setLists(await request<CountList[]>(session, "/api/count-lists?scope=available")); });
  }, [team, session]);

  function saveTeam(event: FormEvent) {
    event.preventDefault();
    if (memberOne.trim().toLowerCase() === memberTwo.trim().toLowerCase()) {
      setNotice("");
      return run(async () => { throw new Error("Enter two different people."); });
    }
    const next = { team_name: teamName.trim(), member_one: memberOne.trim(), member_two: memberTwo.trim() };
    sessionStorage.setItem(TEAM_KEY, JSON.stringify(next));
    setTeam(next);
    setNotice("Team saved on this device.");
  }

  function choose(id: string) {
    void run(async () => {
      setActive(await request<CountList>(session, `/api/count-lists/${id}`));
      setLocation(null);
      setLines([]);
      setNotice("Count list ready.");
    });
  }

  function scan(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const found = await request<LocationRecord>(session, "/api/locations/scan", { method: "POST", json: { barcode, area } });
      setPending(false);
      setLocation(found);
      setLines([{ part_number: active?.items?.[0]?.part_number || "", quantity: "", pallet_key: "" }]);
      setBarcode("");
      setNotice(found.created ? "Location registered. Enter the quantities you see." : "Location found. Enter the quantities you see.");
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !active || !location || !team) return;
    void run(async () => {
      const kind = location.storage === "pallet" ? "pallet" : "loose";
      const payload = lines.filter(line => line.part_number && line.quantity.trim() !== "").map(line => ({
        part_number: line.part_number,
        quantity: Number(line.quantity),
        kind,
        pallet_key: kind === "pallet" ? line.pallet_key : "",
      }));
      if (!payload.length) throw new Error("Enter a part and a quantity.");
      if (payload.some(line => !Number.isInteger(line.quantity) || line.quantity < 0)) throw new Error("Quantities must be whole numbers.");
      await postEntry(session, active.id, { ...team, idempotency_key: uuid(), location_barcode: location.barcode, lines: payload });
      setActive(await request<CountList>(session, `/api/count-lists/${active.id}`));
      setLocation(null);
      setLines([]);
      setNotice("Location count submitted.");
    });
  }

  function markMissing(partNumber: string) {
    if (!active || !team) return;
    void run(async () => {
      await postEntry(session, active.id, { ...team, idempotency_key: uuid(), lines: [{ part_number: partNumber, quantity: 0, kind: "unfound" }] });
      setActive(await request<CountList>(session, `/api/count-lists/${active.id}`));
      setNotice(`${partNumber} recorded as not found.`);
    });
  }

  function lockPart(partNumber: string) {
    if (!active) return;
    void run(async () => {
      setActive(await request<CountList>(session, `/api/count-lists/${active.id}/lock`, { method: "POST", json: { part_number: partNumber } }));
      setNotice(`${partNumber} is locked. Later AP+ updates will keep this confirmed quantity.`);
    });
  }

  if (!team) return <section className="inv-panel">
    <Banners error={error} notice={notice}/>
    <h2>Counting team</h2>
    <p className="inv-muted">Counts are entered by a team of two. Both names are stored with every quantity.</p>
    <form onSubmit={saveTeam}>
      <label>Team name<input value={teamName} onChange={event => setTeamName(event.target.value)} required/></label>
      <label>First person<input value={memberOne} onChange={event => setMemberOne(event.target.value)} required/></label>
      <label>Second person<input value={memberTwo} onChange={event => setMemberTwo(event.target.value)} required/></label>
      <button className="inv-primary" type="submit" disabled={busy}>Continue</button>
    </form>
  </section>;

  if (!active) return <section className="inv-panel">
    <Banners error={error} notice={notice}/>
    <h2>{team.team_name}</h2>
    <p className="inv-muted">{team.member_one} and {team.member_two}. <button type="button" className="inv-link" onClick={() => { sessionStorage.removeItem(TEAM_KEY); setTeam(null); }}>Change team</button></p>
    <h2>Open count lists</h2>
    {lists.length === 0 && <p className="inv-muted">No count lists are open. An administrator needs to open one first.</p>}
    <div className="inv-cards">{lists.map(list => <button type="button" key={list.id} onClick={() => choose(list.id)}><strong>{list.name}</strong><small>{list.counted_count} of {list.part_count} parts counted{list.hide_expected ? " · expected quantities hidden" : ""}</small></button>)}</div>
  </section>;

  return <div className="inv-stack">
    <Banners error={error} notice={notice}/>
    <section className="inv-panel">
      <button type="button" className="inv-link" onClick={() => { setActive(null); setLocation(null); }}>All open lists</button>
      <h2>{active.name}</h2>
      <p className="inv-muted">{active.show_expected ? "Expected quantities are visible on this list. Lock a SKU when the counted quantity matches the expected quantity. Locked SKUs keep that AP+ number if the list is updated later." : "Expected quantities are hidden so the count stays unbiased."} {active.totals?.counted ?? 0} of {active.totals?.parts ?? 0} parts have a count.</p>
      <div className="inv-table-wrap"><table>
        <thead><tr><th>Part</th><th>Description</th><th>Counted</th>{active.show_expected && <th>Expected</th>}<th></th></tr></thead>
        <tbody>{(active.items || []).map(item => <tr key={item.part_number}><td>{item.part_number}</td><td>{item.description}</td><td>{item.counted ? item.actual_qty : "Not counted"}</td>{active.show_expected && <td>{item.expected_qty}</td>}<td className="inv-row-actions">{item.locked ? <span className="inv-status inv-status--approved">Locked</span> : item.can_lock ? <button type="button" className="inv-secondary" disabled={busy} onClick={() => lockPart(item.part_number)}>Lock SKU</button> : !item.counted ? <button type="button" className="inv-secondary" onClick={() => markMissing(item.part_number)}>Not found</button> : null}</td></tr>)}</tbody>
      </table></div>
      <div className="inv-areas" role="group" aria-label="Warehouse area">
        {AREAS.map(item => <button type="button" key={item.code} className={area === item.code ? "selected" : ""} aria-pressed={area === item.code} onClick={() => setArea(item.code)}>{item.label}<small>{item.hint}</small></button>)}
      </div>
      <form className="inv-scan" onSubmit={scan}>
        <label>Location barcode<input value={barcode} onChange={event => setBarcode(event.target.value)} autoComplete="off" required/></label>
        <button className="inv-primary" type="submit" disabled={busy}>Scan location</button>
      </form>
      {location && <ProductScanner key={location.id} disabled={busy} onPending={setPending}
        lookup={code => request<ProductLabel>(session, `/api/products/scan?barcode=${encodeURIComponent(code)}`)}
        apply={label => {
          const part = label.part_number;
          const item = active.items?.find(row => row.part_number === part);
          if (!item) throw new Error("This part is not on the selected list.");
          if (item.locked) throw new Error("This part is locked.");
          setLines(rows => {
            const index = rows.map(row => row.part_number).lastIndexOf(part);
            const target = index >= 0 ? index : rows.findIndex(row => !row.quantity && !row.pallet_key);
            if (target < 0) return [...rows, { part_number: part, quantity: String(label.pieces), pallet_key: "" }];
            return rows.map((row, i) => i === target ? { ...row, part_number: part, quantity: String(Number(row.quantity) + label.pieces) } : row);
          });
        }} />}
      {location && <form onSubmit={submit}>
        <h2>{location.area_label} · {location.barcode}</h2>
        {lines.map((line, index) => <div className="inv-line" key={index}>
          <label>Part<select value={line.part_number} onChange={event => setLines(current => current.map((row, rowIndex) => rowIndex === index ? { ...row, part_number: event.target.value } : row))}>{(active.items || []).map(item => <option key={item.part_number} value={item.part_number}>{item.part_number}</option>)}</select></label>
          {location.storage === "pallet" && <label>Pallet id<input value={line.pallet_key} onChange={event => setLines(current => current.map((row, rowIndex) => rowIndex === index ? { ...row, pallet_key: event.target.value } : row))}/></label>}
          <label>Quantity<input value={line.quantity} inputMode="numeric" onChange={event => setLines(current => current.map((row, rowIndex) => rowIndex === index ? { ...row, quantity: event.target.value } : row))}/></label>
          <button type="button" className="inv-danger" onClick={() => setLines(current => current.filter((_, rowIndex) => rowIndex !== index))}>Remove</button>
        </div>)}
        <div className="inv-actions">
          <button type="button" className="inv-secondary" onClick={() => setLines(current => [...current, { part_number: active.items?.[0]?.part_number || "", quantity: "", pallet_key: "" }])}>Add {location.storage === "pallet" ? "pallet" : "part"}</button>
          <button className="inv-primary" type="submit" disabled={busy || pending}>Submit location count</button>
        </div>
      </form>}
    </section>
  </div>;
}
