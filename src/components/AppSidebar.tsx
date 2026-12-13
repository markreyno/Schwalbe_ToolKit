import { useEffect, useId, useState } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import { ChevronDown, Grid2X2, LayoutGrid, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { hubNavTools, shellNavItems, type Tool } from '../app/toolRegistry';
import { useSidebar } from '../contexts/SidebarContext';
import { duePickers, usePickers, useToday } from '../tools/pickerWater/store';
import supersign from '../assets/schwalbe-supersign.png';
import { SidebarFooter } from './SidebarFooter';

function isHubPath(pathname: string) {
  return pathname === '/' || pathname.startsWith('/tools/');
}

function toolActive(pathname: string, tool: Tool) {
  if (!tool.route) return false;
  return pathname === tool.route;
}

export function AppSidebar() {
  const { collapsed, toggleCollapsed, setCollapsed } = useSidebar();
  const pathname = useRouterState({ select: s => s.location.pathname });
  const hubListId = useId();
  const [hubOpen, setHubOpen] = useState(() => isHubPath(pathname));
  const navTools = hubNavTools();
  const dueCount = duePickers(usePickers(), useToday()).length;

  useEffect(() => {
    if (isHubPath(pathname)) setHubOpen(true);
  }, [pathname]);

  const overviewActive = pathname === '/';
  const hubActive = isHubPath(pathname);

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
      {navTools.map(tool => (
        <Link
          key={tool.id}
          to={tool.route!}
          className={`app-sidebar__rail-btn ${toolActive(pathname, tool) ? 'active' : ''}`}
          title={tool.id === 'picker-water' && dueCount > 0 ? `${tool.name} (${dueCount} due)` : tool.name}
          aria-label={tool.name}
          aria-current={toolActive(pathname, tool) ? 'page' : undefined}
        >
          <tool.icon size={20} strokeWidth={1.75} />
          {tool.id === 'picker-water' && dueCount > 0 ? <span className="app-sidebar__rail-badge">{dueCount}</span> : null}
        </Link>
      ))}
      {shellNavItems.map(item => (
        <Link
          key={item.id}
          to={item.to}
          className={`app-sidebar__rail-btn ${pathname === item.to ? 'active' : ''}`}
          title={item.name}
          aria-label={item.name}
        >
          <item.icon size={20} strokeWidth={1.75} />
        </Link>
      ))}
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
                {navTools.map(tool => (
                  <li key={tool.id}>
                    <Link
                      to={tool.route!}
                      className={`app-sidebar__hub-link ${toolActive(pathname, tool) ? 'active' : ''}`}
                      aria-current={toolActive(pathname, tool) ? 'page' : undefined}
                    >
                      <tool.icon size={16} strokeWidth={1.75} />
                      <span>{tool.name}</span>
                      {tool.id === 'picker-water' && dueCount > 0 ? <span className="nav-due-count">{dueCount}</span> : null}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <div className="app-sidebar__system-links">
              {shellNavItems.map(item => (
                <Link
                  key={item.id}
                  to={item.to}
                  className={`app-sidebar__system-link ${pathname === item.to ? 'active' : ''}`}
                >
                  <item.icon size={16} strokeWidth={1.75} />
                  <span>{item.name}</span>
                </Link>
              ))}
            </div>
          </div>
        )}
      </nav>

      <SidebarFooter />
    </aside>
  );
}

export function TopbarSidebarExpand() {
  const { collapsed, setCollapsed } = useSidebar();
  if (!collapsed) return null;
  return (
    <button
      type="button"
      className="topbar-expand-sidebar"
      onClick={() => setCollapsed(false)}
      aria-label="Expand sidebar"
    >
      <PanelLeftOpen size={18} />
    </button>
  );
}