import { useEffect, useState } from 'react';
import type { UpdateState } from '../../shared/protocol';
import { useSidebar } from '../contexts/SidebarContext';

import pkg from '../../package.json';

function statusLabel(state: UpdateState | null): string {
  if (!state || state.status === 'checking') return 'Checking...';
  if (state.status === 'error') return 'Update check failed';
  if (state.status === 'available' || state.status === 'ready') return 'Update available';
  if (state.status === 'downloading') return 'Downloading update...';
  return 'System up to date';
}

export function SidebarFooter() {
  const { collapsed } = useSidebar();
  const [state, setState] = useState<UpdateState | null>(null);

  useEffect(() => {
    let active = true;
    const unsubscribe = window.toolkit.onUpdateState(value => {
      if (active) setState(value);
    });
    void window.toolkit.updates('status').then(value => {
      if (active) setState(value);
    }).catch(() => {});
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const version = state?.currentVersion ?? pkg.version;
  const status = statusLabel(state);
  const statusOk = status === 'System up to date';

  return (
    <footer className="app-sidebar__footer">
      <div className="app-sidebar__footer-row">
        {!collapsed && <span className="app-sidebar__footer-brand">Schwalbe ToolKit</span>}
        {!collapsed && <span className="app-sidebar__footer-version">v{version}</span>}
        {collapsed && (
          <span
            className={`app-sidebar__footer-dot ${statusOk ? 'ok' : 'pending'}`}
            title={`v${version} · ${status}`}
            aria-hidden
          />
        )}
      </div>
      {!collapsed && (
        <p className="app-sidebar__footer-status" aria-live="polite">
          <span className={`app-sidebar__footer-dot ${statusOk ? 'ok' : 'pending'}`} aria-hidden />
          {status}
        </p>
      )}
    </footer>
  );
}