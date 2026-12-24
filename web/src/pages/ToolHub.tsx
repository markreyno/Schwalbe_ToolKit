import { Overview } from '../../../shared/Overview';
import { Plus } from 'lucide-react';
import supersign from '../assets/schwalbe-supersign.png';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { toolIcon } from '../icons';
import { isWebHubTool } from '../webTools';
import type { SessionProfile, Tool, Workspace } from '../types';
import type { OverviewStats } from '../../../shared/overviewStats';

async function loadOverview() {
  const start = performance.now();
  const data = await api<Omit<OverviewStats, 'latency'>>('/api/overview', { signal: AbortSignal.timeout(7000) });
  return { ...data, latency: Math.round(performance.now() - start) };
}

export function ToolHub() {
  const workspace = useQuery({ queryKey: ['workspace'], queryFn: () => api<Workspace>('/api/workspace') });
  const session = useQuery({ queryKey: ['session'], queryFn: () => api<SessionProfile>('/api/session'), retry: false });
  const tools = useQuery({
    queryKey: ['tools', session.data?.role],
    queryFn: () => api<Tool[]>('/api/tools'),
    enabled: Boolean(session.data),
  });

  if (workspace.isPending || tools.isPending) {
    return (
      <p className="status-line" role="status">
        Loading tools…
      </p>
    );
  }
  if (workspace.isError || tools.isError) {
    return (
      <div className="error-panel" role="alert">
        <div>
          <strong>The tool catalog could not be loaded.</strong>
          <p>The workspace database did not answer. Check that the API is running, then try again.</p>
          <button
            type="button"
            onClick={() => {
              void workspace.refetch();
              void tools.refetch();
            }}
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  const copy = workspace.data;
  const shortcuts = tools.data.filter(t => t.available && isWebHubTool(t.id)).map(t => {
    const Icon = toolIcon(t.icon);
    return { ...t, icon: <Icon size={18} /> };
  });
  return (
    <>
      <Overview key={session.data?.email} tools={shortcuts} owner={session.data?.email || 'web'} load={loadOverview}
        link={(id, content, className) => <Link className={className} to={`/tools/${id}`}>{content}</Link>}>
        <section className="welcome-banner">
          <div>
            <span className="banner-tag"><span /> {copy.bannerTag}</span>
            <h1>{copy.bannerHeading.split('\n').map((line, index) => <span key={index}>{index > 0 && <br />}{line}</span>)}</h1>
            <p>{copy.bannerBody}</p>
          </div>
          <div className="banner-art" aria-hidden="true"><img src={supersign} alt="" /></div>
        </section>
      </Overview>
      <div className="workspace-note">
        <Link className="note-symbol" to="/request-tool" aria-label="Request a tool" title="Request a tool">
          <Plus size={20} aria-hidden />
        </Link>
        <div>
          <strong>{copy.noteTitle}</strong>
          <p>Select + to request a new tool.</p>
        </div>
      </div>
    </>
  );
}
