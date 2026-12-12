import { Link } from '@tanstack/react-router';
import { ArrowLeft, Package } from 'lucide-react';

export function InventoryPage() {
  return <>
    <Link className="back-link" to="/"><ArrowLeft size={17}/> All tools</Link>
    <header className="counter-heading"><div className="tool-icon"><Package size={29}/></div><div><p className="eyebrow">SHIPPING & WAREHOUSE</p><h1>Inventory Management</h1></div><span className="badge">Placeholder</span></header>
    <p className="subtitle">A place to track what is on hand. The working tool comes later.</p>
    <section className="counter-panel" aria-label="Inventory management">
      <p className="eyebrow">INVENTORY</p>
      <h2>Placeholder</h2>
      <p className="counter-hint">Inventory management is not built yet. This screen is a placeholder until the tool is ready.</p>
    </section>
  </>;
}
