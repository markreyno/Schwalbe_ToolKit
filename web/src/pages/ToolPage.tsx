import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { toolIcon } from '../icons';
import { ConnectPwaPage } from '../tools/connectPwa/ConnectPwaPage';
import { InventoryPage } from '../tools/inventory/InventoryPage';
import { LibraryPage } from '../tools/library/LibraryPage';
import type { SessionProfile, Tool } from '../types';

export function ToolPage() {
  const { id = '' } = useParams();
  const session = useQuery({ queryKey: ['session'], queryFn: () => api<SessionProfile>('/api/session'), retry: false });
  const tools = useQuery({ queryKey: ['tools', session.data?.role], queryFn: () => api<Tool[]>('/api/tools'), enabled: Boolean(session.data) });
  const tool = tools.data?.find(item => item.id === id);

  if (tools.isPending) return <p className="status-line" role="status">Loading tool…</p>;
  // A background refresh can fail while the open count list is buffering scans.
  if (tools.isError && tool?.id !== 'inventory') {
    return (
      <div className="error-panel" role="alert">
        <div>
          <strong>This tool could not be loaded.</strong>
          <p>The workspace database did not answer.</p>
          <button type="button" onClick={() => { void tools.refetch(); }}>Try again</button>
        </div>
      </div>
    );
  }
  if (!tool) {
    return (
      <>
        <h1>Tool not found</h1>
        <Link to="/">Return to the tool hub</Link>
      </>
    );
  }

  if (tool.id === 'inventory') return <InventoryPage />;
  if (tool.id === 'library') return <LibraryPage />;
  if (tool.id === 'connect-pwa') return <ConnectPwaPage />;

  const Icon = toolIcon(tool.icon);
  return (
    <>
      <Link className="back-link" to="/"><ArrowLeft size={17} /> All tools</Link>
      <header className="counter-heading">
        <div className="tool-icon"><Icon size={30} strokeWidth={1.7} /></div>
        <div>
          <p className="eyebrow">{tool.category}</p>
          <h1>{tool.name}</h1>
        </div>
        <span className={`badge ${tool.available ? 'green' : ''}`}>{tool.available ? 'Available' : 'Coming later'}</span>
      </header>
      <p className="subtitle">{tool.description}</p>
      <p className="tool-detail-note">This tool runs in the Schwalbe ToolKit desktop app. The website keeps the same hub, and this page is read from the workspace database.</p>
    </>
  );
}
