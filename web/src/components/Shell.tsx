import { ArrowUpRight } from 'lucide-react';
import { Outlet } from 'react-router-dom';
import { AppSidebar } from './AppSidebar';
import { ChatDock } from './ChatDock';
import { SidebarProvider, useSidebar } from '../contexts/SidebarContext';

function ShellLayout() {
  const { collapsed } = useSidebar();

  return (
    <div className={`app-shell ${collapsed ? 'sidebar-collapsed' : 'sidebar-expanded'}`}>
      <AppSidebar />
      <div className="main-shell main-shell--no-topbar">
        <main>
          <Outlet />
        </main>
        <footer>
          <span>MADE FOR A SMOOTHER WORKDAY</span>
          <span>
            SCHWALBE <ArrowUpRight size={13} />
          </span>
        </footer>
      </div>
      <ChatDock />
    </div>
  );
}

export function Shell() {
  return (
    <SidebarProvider>
      <ShellLayout />
    </SidebarProvider>
  );
}
