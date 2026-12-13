import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Command, Grid2X2, Shield } from 'lucide-react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import supersign from '../assets/schwalbe-supersign.png';
import { api } from '../api';
import type { Health, SessionProfile, Tool, Workspace } from '../types';

async function signOut(queryClient: ReturnType<typeof useQueryClient>) {
  try {
    await api('/api/admin/logout', { method: 'POST' });
  } finally {
    queryClient.setQueryData(['session'], null);
    queryClient.removeQueries({ queryKey: ['tools'] });
    queryClient.removeQueries({ queryKey: ['admin-me'] });
  }
}

export function Shell() {
  const { pathname } = useLocation();
  const isHome = pathname === '/';
  const queryClient = useQueryClient();
  const workspace = useQuery({ queryKey: ['workspace'], queryFn: () => api<Workspace>('/api/workspace') });
  const health = useQuery({ queryKey: ['health'], queryFn: () => api<Health>('/api/health') });
  const session = useQuery({ queryKey: ['session'], queryFn: () => api<SessionProfile>('/api/session'), retry: false });
  const tools = useQuery({ queryKey: ['tools', session.data?.role], queryFn: () => api<Tool[]>('/api/tools'), enabled: Boolean(session.data) });
  const administrator = session.data?.role === 'admin';
  const toolId = pathname.startsWith('/tools/') ? decodeURIComponent(pathname.slice('/tools/'.length)) : '';
  const toolTitle = pathname === '/admin' ? 'Administration' : isHome ? 'Tool hub' : tools.data?.find(tool => tool.id === toolId)?.name ?? (pathname === '/' ? 'Tool hub' : 'Tool');
  const databaseLabel = health.data?.engine === 'postgresql' ? 'PostgreSQL' : health.isError ? 'Database offline' : 'Connecting';

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link to="/" className="brand" aria-label="Schwalbe ToolKit home">
          <img className="brand-logo" src={supersign} alt="" />
          <div>SCHWALBE<small>TOOLKIT</small></div>
        </Link>
        <div className="sidebar-section">WORKSPACE</div>
        <Link to="/" className={`nav-item ${isHome ? 'selected' : ''}`}>
          <Grid2X2 size={19} /> Tool hub <span>01</span>
        </Link>
        {administrator && (
          <Link to="/admin" className={`nav-item ${pathname === '/admin' ? 'selected' : ''}`}>
            <Shield size={19} /> Administration
          </Link>
        )}
        <div className="sidebar-bottom">
          <div className="mini-brand">
            <Command size={19} />
            <span>Your everyday workspace</span>
          </div>
          {workspace.data && (
            <div className="sidebar-version">Schwalbe ToolKit <span>v{workspace.data.appVersion}</span></div>
          )}
        </div>
      </aside>
      <div className="main-shell">
        <div className="topbar">
          <div>Workspace <span>/</span> <strong>{toolTitle}</strong></div>
          <div className="topbar-status">
            {session.data && <span className="local-badge"><span /> {session.data.email} · {session.data.role === 'admin' ? 'Administrator' : 'Employee'}</span>}
            <button type="button" className="sign-out" onClick={() => { void signOut(queryClient); }}>Sign out</button>
            <span className="local-badge"><span /> {databaseLabel}</span>
          </div>
        </div>
        <main><Outlet /></main>
        <footer>
          <span>MADE FOR A SMOOTHER WORKDAY</span>
          <span>SCHWALBE <ArrowUpRight size={13} /></span>
        </footer>
      </div>
    </div>
  );
}
