import { FreightPage } from '../tools/freight/FreightPage';
import { PalletVisionCollectorPage } from '../tools/palletvisionCollector/PalletVisionCollectorPage';
import { LibraryPage } from '../tools/library/LibraryPage';
import { ConnectPwaPage } from '../tools/connectPwa/ConnectPwaPage';
import { createRootRoute, createRoute, createRouter, createHashHistory, Link, Outlet, useRouterState } from '@tanstack/react-router';
import { ArrowUpRight, Forklift } from 'lucide-react';
import { RemoteAccessPage } from '../tools/remoteAccess/RemoteAccessPage';
import { AdministrationPage } from '../tools/administration/AdministrationPage';
import { ToolRequestPage } from '../../shared/ToolRequestPage';
import { toolRequestPath } from './toolRegistry';
import { ToolHub } from '../pages/ToolHub';
import { CounterPage } from '../tools/counter/CounterPage';
import { PalletPage } from '../tools/pallet/PalletPage';
import { RafflePage } from '../tools/raffle/RafflePage';
import { PickerWaterPage } from '../tools/pickerWater/PickerWaterPage';
import { InventoryPage } from '../tools/inventory/InventoryPage';
import { ChatDock } from '../components/ChatDock';
import { duePickers, usePickers, useToday } from '../tools/pickerWater/store';
import { AppSidebar } from '../components/AppSidebar';
import { SidebarProvider, useSidebar } from '../contexts/SidebarContext';

function ShellLayout() {
  const { collapsed } = useSidebar();
  const dueCount = duePickers(usePickers(), useToday()).length;
  const pathname = useRouterState({ select: state => state.location.pathname });
  const isHome = pathname === '/';

  return (
    <div className={`app-shell ${collapsed ? 'sidebar-collapsed' : 'sidebar-expanded'}`}>
      <AppSidebar />
      <div className="main-shell main-shell--no-topbar">
        {dueCount > 0 && isHome && (
          <Link to="/tools/picker-water" className="global-water-banner" role="status">
            <Forklift size={17} />
            <span>
              {dueCount} picker{dueCount === 1 ? '' : 's'} need{dueCount === 1 ? 's' : ''} water
            </span>
            <strong>View schedule →</strong>
          </Link>
        )}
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
function Shell() {
  return (
    <SidebarProvider>
      <ShellLayout />
    </SidebarProvider>
  );
}

function NotFoundPage() {
  return (
    <div className="not-found-page">
      <p className="eyebrow">NOT FOUND</p>
      <h1>This tool is not in the hub.</h1>
      <p className="subtitle">The link may be outdated or the tool was removed.</p>
      <Link to="/" className="back-link">
        Return to the tool hub
      </Link>
    </div>
  );
}

const root = createRootRoute({ component: Shell, notFoundComponent: NotFoundPage });
const index = createRoute({ getParentRoute: () => root, path: '/', component: ToolHub });
const requestTool = createRoute({
  getParentRoute: () => root,
  path: toolRequestPath,
  component: () => <ToolRequestPage back={<Link className="back-link" to="/">← All tools</Link>} openDraft={window.toolkit.openToolRequest} />,
});
const counter = createRoute({ getParentRoute: () => root, path: '/tools/counter', component: CounterPage });
const pallet = createRoute({ getParentRoute: () => root, path: '/tools/pallet', component: PalletPage });
const raffle = createRoute({ getParentRoute: () => root, path: '/tools/raffle', component: RafflePage });
const pickerWater = createRoute({ getParentRoute: () => root, path: '/tools/picker-water', component: PickerWaterPage });
const freight = createRoute({ getParentRoute: () => root, path: '/tools/freight-pictures', component: FreightPage });
const palletvision = createRoute({ getParentRoute: () => root, path: '/tools/palletvision-collector', component: PalletVisionCollectorPage });
const library = createRoute({ getParentRoute: () => root, path: '/tools/library', component: LibraryPage });
const connectPwa = createRoute({ getParentRoute: () => root, path: '/tools/connect-pwa', component: ConnectPwaPage });
const inventory = createRoute({ getParentRoute: () => root, path: '/tools/inventory', component: InventoryPage });
const remoteAccess = createRoute({ getParentRoute: () => root, path: '/remote-access', component: RemoteAccessPage });
const administration = createRoute({ getParentRoute: () => root, path: '/administration', component: AdministrationPage });
export const router = createRouter({
  routeTree: root.addChildren([index, requestTool, counter, pallet, raffle, pickerWater, freight, palletvision, library, connectPwa, inventory, remoteAccess, administration]),
  history: createHashHistory(),
});
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}