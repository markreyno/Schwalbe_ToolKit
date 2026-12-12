import { FormEvent, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Package } from "lucide-react";
import { loadApiBase, loadSession, normalizeBase, request, saveApiBase, saveSession } from "./api";
import { Banners, useAction } from "./feedback";
import { CountPanel } from "./CountPanel";
import { OfficePanel } from "./OfficePanel";
import { ScanPanel } from "./ScanPanel";
import type { InventoryUser, Session } from "./types";

type Tab = "scan" | "count" | "products" | "lists" | "review" | "audit" | "people";

export function InventoryPage() {
  const [apiBase, setApiBase] = useState(loadApiBase);
  const [session, setSession] = useState<Session | null>(loadSession);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [tab, setTab] = useState<Tab>("scan");
  const { error, notice, setNotice, busy, run } = useAction(() => { saveSession(null); setSession(null); });

  useEffect(() => {
    const saved = loadSession();
    if (!saved) return;
    void request<InventoryUser>(saved, "/api/auth/me").then(user => setSession({ ...saved, user })).catch(() => { saveSession(null); setSession(null); });
  }, []);

  function connect(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const base = normalizeBase(apiBase);
      await request({ apiBase: base }, "/api/health");
      saveApiBase(base);
      setApiBase(base);
      setNotice("Connected to the inventory server.");
    });
  }

  function login(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const base = normalizeBase(apiBase);
      const result = await request<{ token: string; user: InventoryUser }>({ apiBase: base }, "/api/auth/login", { method: "POST", json: { username, password } });
      const next = { apiBase: base, token: result.token, user: result.user };
      saveApiBase(base);
      saveSession(next);
      setSession(next);
      setPassword("");
      setTab("scan");
      setNotice(`Signed in as ${result.user.display_name}.`);
    });
  }

  function signOut() {
    saveSession(null);
    setSession(null);
    setNotice("");
  }

  const tabs: [Tab, string][] = [["scan", "Scan"], ["count", "Count"]];
  if (session?.user.role === "admin") tabs.push(["products", "Products"], ["lists", "Lists"], ["review", "Review"], ["audit", "Audit"], ["people", "People"]);

  return <>
    <Link className="back-link" to="/"><ArrowLeft size={17}/> All tools</Link>
    <header className="counter-heading"><div className="tool-icon"><Package size={29}/></div><div><p className="eyebrow">SHIPPING & WAREHOUSE</p><h1>Inventory Management</h1></div><span className="badge green">Shared database</span></header>
    <p className="subtitle">Racks, open stock, AP+ imports, and team counts all use one PostgreSQL database. This desktop screen and the inventory website stay in step.</p>
    <Banners error={error} notice={notice}/>
    {!session && <section className="inv-panel inv-connect">
      <h2>Connect</h2>
      <p className="inv-muted">Enter the address of the inventory server. Phones and other computers use that same address in a browser.</p>
      <form onSubmit={connect} className="inv-scan">
        <label>Server address<input value={apiBase} onChange={event => setApiBase(event.target.value)} inputMode="url" required/></label>
        <button className="inv-secondary" type="submit" disabled={busy}>Test connection</button>
      </form>
      <form onSubmit={login}>
        <label>Username<input value={username} onChange={event => setUsername(event.target.value)} autoComplete="username" required/></label>
        <label>Password<input value={password} onChange={event => setPassword(event.target.value)} type="password" autoComplete="current-password" required/></label>
        <button className="inv-primary" type="submit" disabled={busy}>Sign in</button>
      </form>
    </section>}
    {session && <>
      <div className="inv-session"><span>{session.user.display_name} · {session.user.role === "admin" ? "Administrator" : "Employee"}</span><span className="inv-muted">{session.apiBase}</span><button type="button" className="inv-link" onClick={signOut}>Sign out</button></div>
      <div className="inv-tabs" role="tablist" aria-label="Inventory sections">
        {tabs.map(([id, label]) => <button type="button" key={id} role="tab" aria-selected={tab === id} className={tab === id ? "selected" : ""} onClick={() => setTab(id)}>{label}</button>)}
      </div>
      {tab === "scan" && <ScanPanel session={session} onUnauthorized={signOut}/>}
      {tab === "count" && <CountPanel session={session} onUnauthorized={signOut}/>}
      {session.user.role === "admin" && tab !== "scan" && tab !== "count" && <OfficePanel session={session} section={tab} onUnauthorized={signOut}/>}
    </>}
  </>;
}
