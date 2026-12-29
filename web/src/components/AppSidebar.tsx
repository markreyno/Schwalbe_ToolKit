import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import { ChevronDown, Grid2X2, LayoutGrid, PanelLeftClose, PanelLeftOpen, Shield } from 'lucide-react';
import supersign from '../assets/schwalbe-supersign.png';
import { api } from '../api';
import { useSidebar } from '../contexts/SidebarContext';
import { toolIcon } from '../icons';
import type { SessionProfile, Tool } from '../types';
import { isWebHubTool } from '../webTools';
import { SidebarFooter } from './SidebarFooter';

function isHubPath(pathname: string) {
  return pathname === '/' || pathname.startsWith('/tools/');
}

function toolPath(tool: Tool) {
  return `/tools/${encodeURIComponent(tool.id)}`;
}

function toolActive(pathname: string, tool: Tool) {
  return pathname === toolPath(tool);
}

export function AppSidebar() {
  const { collapsed, toggleCollapsed, setCollapsed } = useSidebar();
  const { pathname } = useLocation();
  const hubListId = useId();
  const [hubOpen, setHubOpen] = useState(() => isHubPath(pathname));
  const session = useQuery({ queryKey: ['session'], queryFn: () => api<SessionProfile>('/api/session'), retry: false });
  const tools = useQuery({
    queryKey: ['tools', session.data?.role],
    queryFn: () => api<Tool[]>('/api/tools'),
    enabled: Boolean(session.data),
  });
  const administrator = session.data?.role === 'admin';
  const navTools = (tools.data ?? [])
    .filter(tool => tool.available && isWebHubTool(tool.id))
    .sort((a, b) => a.sortOrder - b.sortOrder);

  useEffect(() => {
    if (isHubPath(pathname)) setHubOpen(true);
    if (window.matchMedia('(max-width: 650px)').matches) setCollapsed(true);
  }, [pathname]);

  const overviewActive = pathname === '/';
  const hubActive = isHubPath(pathname);
  const adminActive = pathname === '/admin';

  const railLinks = (
    <>
      <Link
        to="/"
        className={`app-sidebar__rail-btn ${overviewActive ? 'active' : ''}`}
        title="Overview"
        aria-label="Overview"
      >
        <Grid2X2 size={20} strokeWidth={1.75} />
      </Link>
      {navTools.map(tool => {
        const Icon = toolIcon(tool.icon);
        const active = toolActive(pathname, tool);
        return (
          <Link
            key={tool.id}
            to={toolPath(tool)}
            className={`app-sidebar__rail-btn ${active ? 'active' : ''}`}
            title={tool.name}
            aria-label={tool.name}
            aria-current={active ? 'page' : undefined}
          >
            <Icon size={20} strokeWidth={1.75} />
          </Link>
        );
      })}
      {administrator ? (
        <Link
          to="/admin"
          className={`app-sidebar__rail-btn ${adminActive ? 'active' : ''}`}
          title="Administration"
          aria-label="Administration"
        >
          <Shield size={20} strokeWidth={1.75} />
        </Link>
      ) : null}
    </>
  );

  return (
    <aside className={`app-sidebar ${collapsed ? 'is-collapsed' : 'is-expanded'}`} aria-label="Application sidebar">
      <div className="app-sidebar__header">
        <Link to="/" className="app-sidebar__brand" aria-label="Schwalbe ToolKit home">
          <span className="app-sidebar__emblem">
            <img src={supersign} alt="" />
          </span>
          {!collapsed && (
            <span className="app-sidebar__brand-text">
              <span className="app-sidebar__brand-primary">SCHWALBE</span>
              <span className="app-sidebar__brand-secondary">TOOLKIT</span>
            </span>
          )}
        </Link>
        <button
          type="button"
          className="app-sidebar__toggle"
          onClick={toggleCollapsed}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
        </button>
      </div>

      <nav className="app-sidebar__nav" aria-label="Tool navigation">
        {collapsed ? (
          <div className="app-sidebar__rail">{railLinks}</div>
        ) : (
          <div className="app-sidebar__accordion">
            <button
              type="button"
              className={`app-sidebar__hub-trigger ${hubActive ? 'active' : ''}`}
              aria-expanded={hubOpen}
              aria-controls={hubListId}
              onClick={() => setHubOpen(open => !open)}
            >
              <span className="app-sidebar__hub-main">
                <LayoutGrid size={18} strokeWidth={1.75} />
                <span>Tool hub</span>
              </span>
              <ChevronDown size={16} className={`app-sidebar__chevron ${hubOpen ? 'open' : ''}`} aria-hidden />
            </button>
            {hubOpen && (
              <ul id={hubListId} className="app-sidebar__hub-list">
                <li>
                  <Link to="/" className={`app-sidebar__hub-link ${overviewActive ? 'active' : ''}`} aria-current={overviewActive ? 'page' : undefined}>
                    <Grid2X2 size={16} strokeWidth={1.75} />
                    <span>Overview</span>
                  </Link>
                </li>
                {navTools.map(tool => {
                  const Icon = toolIcon(tool.icon);
                  const active = toolActive(pathname, tool);
                  return (
                    <li key={tool.id}>
                      <Link
                        to={toolPath(tool)}
                        className={`app-sidebar__hub-link ${active ? 'active' : ''}`}
                        aria-current={active ? 'page' : undefined}
                      >
                        <Icon size={16} strokeWidth={1.75} />
                        <span>{tool.name}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
            {administrator ? (
              <div className="app-sidebar__system-links">
                <Link to="/admin" className={`app-sidebar__system-link ${adminActive ? 'active' : ''}`}>
                  <Shield size={16} strokeWidth={1.75} />
                  <span>Administration</span>
                </Link>
              </div>
            ) : null}
          </div>
        )}
      </nav>

      <SidebarFooter />
    </aside>
  );
}
