import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Command, Grid2X2, Shield } from 'lucide-react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import supersign from '../assets/schwalbe-supersign.png';
import { api } from '../api';
import type { AccessIdentity, Health, Tool, Workspace } from '../types';

export function Shell() {
  const { pathname } = useLocation();
  const isHome = pathname === '/';
  const workspace = useQuery({ queryKey: ['workspace'], queryFn: () => api<Workspace>('/api/workspace') });
  const tools = useQuery({ queryKey: ['tools'], queryFn: () => api<Tool[]>('/api/tools') });
  const health = useQuery({ queryKey: ['health'], queryFn: () => api<Health>('/api/health') });
  const identity = useQuery({ queryKey: ['access'], queryFn: () => api<AccessIdentity>('/api/access/me'), retry: false });
  const administrator = useQuery({ queryKey: ['admin-me'], queryFn: () => api<{ role: string; permissions: string[] }>('/api/admin/me'), retry: false });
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
        {administrator.isSuccess && administrator.data.permissions.length > 0 && (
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
          {identity.data?.authenticated && identity.data.email && <span className="local-badge"><span /> {identity.data.email}</span>}
          <span className="local-badge"><span /> {databaseLabel}</span>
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
