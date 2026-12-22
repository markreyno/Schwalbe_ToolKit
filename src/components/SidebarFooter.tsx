import { useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import type { UpdateState } from '../../shared/protocol';
import { useSidebar } from '../contexts/SidebarContext';

import pkg from '../../package.json';

const updateLabels: Record<UpdateState['status'], string> = {
  disabled: 'Updates available in installed app',
  idle: 'Check for updates',
  checking: 'Checking…',
  available: '', // set from version below
  current: 'Up to date · Check again',
  downloading: '', // set from percent below
  ready: 'Restart to update',
  error: 'Retry update check',
};

function statusLabel(state: UpdateState | null): string {
  if (!state || state.status === 'checking') return 'Checking...';
  if (state.status === 'error') return 'Update check failed';
  if (state.status === 'available' || state.status === 'ready') return 'Update available';
  if (state.status === 'downloading') return 'Downloading update...';
  return 'System up to date';
}

function updateButtonLabel(state: UpdateState): string {
  if (state.status === 'available') return `Download v${state.version}`;
  if (state.status === 'downloading') return `Downloading ${state.percent ?? 0}%`;
  return updateLabels[state.status];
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
  const action = state?.status === 'available' ? 'download' : state?.status === 'ready' ? 'install' : 'check';

  const showUpdateButton = Boolean(state && state.status !== 'disabled');

  return (
    <footer className="app-sidebar__footer">
      {collapsed ? (
        <span
          className={`app-sidebar__footer-dot ${statusOk ? 'ok' : 'pending'}`}
          title={`v${version} · ${status}`}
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
          {showUpdateButton ? (
            <>
              <button
                type="button"
                className="update-button app-sidebar__update-btn"
                disabled={['checking', 'downloading'].includes(state!.status)}
                onClick={() => {
                  void window.toolkit.updates(action).then(setState).catch(() =>
                    setState({
                      ...state!,
                      status: 'error',
                      message: 'Unable to check for updates. Please try again.',
                    }),
                  );
                }}
              >
                {state!.status === 'available' ? <Download size={13} /> : <RefreshCw size={13} />}
                <span>{updateButtonLabel(state!)}</span>
              </button>
              {state!.status === 'error' ? (
                <p className="update-error app-sidebar__update-error">{state!.message}</p>
              ) : null}
            </>
          ) : null}
        </div>
      )}
    </footer>
  );
}