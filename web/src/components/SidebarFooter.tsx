import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { api } from '../api';
import { useSidebar } from '../contexts/SidebarContext';
import type { Health, SessionProfile, Workspace } from '../types';

async function signOut(queryClient: ReturnType<typeof useQueryClient>) {
  try {
    await api('/api/admin/logout', { method: 'POST' });
  } finally {
    queryClient.setQueryData(['session'], null);
    queryClient.removeQueries({ queryKey: ['tools'] });
    queryClient.removeQueries({ queryKey: ['admin-me'] });
  }
}

export function SidebarFooter() {
  const { collapsed } = useSidebar();
  const queryClient = useQueryClient();
  const workspace = useQuery({ queryKey: ['workspace'], queryFn: () => api<Workspace>('/api/workspace') });
  const health = useQuery({ queryKey: ['health'], queryFn: () => api<Health>('/api/health') });
  const session = useQuery({ queryKey: ['session'], queryFn: () => api<SessionProfile>('/api/session'), retry: false });

  const version = workspace.data?.appVersion ?? '…';
  const dbOk = Boolean(health.data?.ok);
  const status = health.isError
    ? 'Database offline'
    : health.isPending
      ? 'Connecting…'
      : dbOk
        ? 'System up to date'
        : 'Database offline';
  const statusOk = status === 'System up to date';
  const roleLabel = session.data?.role === 'admin' ? 'Administrator' : 'Employee';

  return (
    <footer className="app-sidebar__footer">
      {collapsed ? (
        <span
          className={`app-sidebar__footer-dot ${statusOk ? 'ok' : 'pending'}`}
          title={`v${version} · ${status}${session.data ? ` · ${session.data.email}` : ''}`}
          aria-hidden
        />
      ) : (
        <div className="app-sidebar__footer-body">
          <div className="app-sidebar__footer-meta">
            <span className="app-sidebar__footer-brand">ToolKit</span>
            <span className="app-sidebar__footer-version">v{version}</span>
          </div>
          <p className="app-sidebar__footer-status" aria-live="polite">
            <span className={`app-sidebar__footer-dot ${statusOk ? 'ok' : 'pending'}`} aria-hidden />
            {status}
          </p>
          {session.data ? (
            <p className="app-sidebar__footer-user" title={session.data.email}>
              {session.data.email}
              <span> · {roleLabel}</span>
            </p>
          ) : null}
          <button
            type="button"
            className="app-sidebar__sign-out"
            onClick={() => {
              void signOut(queryClient);
            }}
          >
            <LogOut size={13} />
            <span>Sign out</span>
          </button>
        </div>
      )}
    </footer>
  );
}
