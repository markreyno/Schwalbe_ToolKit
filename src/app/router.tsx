import { FreightPage } from '../tools/freight/FreightPage';
import { PalletVisionCollectorPage } from '../tools/palletvisionCollector/PalletVisionCollectorPage';
import { LibraryPage } from '../tools/library/LibraryPage';
import { ConnectPwaPage } from '../tools/connectPwa/ConnectPwaPage';
import { createRootRoute, createRoute, createRouter, createHashHistory, Link, Outlet, useRouterState } from '@tanstack/react-router';
import { Grid2X2, ArrowUpRight, Command, Forklift, Globe, Shield } from 'lucide-react';
import { RemoteAccessPage } from '../tools/remoteAccess/RemoteAccessPage';
import { AdministrationPage } from '../tools/administration/AdministrationPage';
import { ToolHub } from '../pages/ToolHub';
import { CounterPage } from '../tools/counter/CounterPage';
import { PalletPage } from '../tools/pallet/PalletPage';
import { RafflePage } from '../tools/raffle/RafflePage';
import { AppUpdates } from '../components/AppUpdates';
import { PickerWaterPage } from '../tools/pickerWater/PickerWaterPage';
import { InventoryPage } from '../tools/inventory/InventoryPage';
import { duePickers, usePickers, useToday } from '../tools/pickerWater/store';
import supersign from '../assets/schwalbe-supersign.png';
function Shell() {
  const dueCount = duePickers(usePickers(), useToday()).length;
  const pathname = useRouterState({ select: state => state.location.pathname });
  const isHome = useRouterState({ select: state => state.location.pathname === '/' });
  const toolTitle = isHome ? 'Tool hub'
    : pathname === '/tools/library' ? 'Library'
    : pathname === '/tools/connect-pwa' ? 'Connect PWA'
    : pathname === '/tools/freight-pictures' ? 'Freight Pictures'
    : pathname === '/tools/palletvision-collector' ? 'PalletVision Data Collector'
    : pathname === '/tools/raffle' ? 'Uline Raffle'
    : pathname === '/tools/pallet' ? 'Pallet Label Printer'
    : pathname === '/tools/picker-water' ? 'Picker Water Scheduler'
    : pathname === '/tools/inventory' ? 'Inventory Management'
    : pathname === '/remote-access' ? 'Remote access'
    : pathname === '/administration' ? 'Administration'
    : 'Counter';
  return <div className="app-shell"><aside className="sidebar"><Link to="/" className="brand" aria-label="Schwalbe ToolKit home"><img className="brand-logo" src={supersign} alt=""/><div>SCHWALBE<small>TOOLKIT</small></div></Link><div className="sidebar-section">WORKSPACE</div><Link to="/" className={`nav-item ${isHome ? 'selected' : ''}`}><Grid2X2 size={19}/> Tool hub <span>01</span></Link><Link to="/remote-access" className={`nav-item ${pathname === '/remote-access' ? 'selected' : ''}`}><Globe size={19}/> Remote access</Link><Link to="/administration" className={`nav-item ${pathname === '/administration' ? 'selected' : ''}`}><Shield size={19}/> Administration</Link><div className="sidebar-bottom"><div className="mini-brand"><Command size={19}/><span>Your everyday workspace</span></div><AppUpdates/></div></aside><div className="main-shell"><div className="topbar"><div>Workspace <span>/</span> <strong>{toolTitle}</strong></div><span className="local-badge"><span/> Local workspace</span></div>{dueCount > 0 && isHome && <Link to="/tools/picker-water" className="global-water-banner" role="status"><Forklift size={17}/><span>{dueCount} picker{dueCount === 1 ? '' : 's'} need{dueCount === 1 ? 's' : ''} water</span><strong>View schedule →</strong></Link>}<main><Outlet/></main><footer><span>MADE FOR A SMOOTHER WORKDAY</span><span>SCHWALBE <ArrowUpRight size={13}/></span></footer></div></div>;
}
function NotFoundPage() {
  return <div className="not-found-page">
    <p className="eyebrow">NOT FOUND</p>
    <h1>This tool is not in the hub.</h1>
    <p className="subtitle">The link may be outdated or the tool was removed.</p>
    <Link to="/" className="back-link">Return to the tool hub</Link>
  </div>;
}
const root = createRootRoute({ component: Shell, notFoundComponent: NotFoundPage });
const index = createRoute({ getParentRoute: () => root, path: '/', component: ToolHub });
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
export const router = createRouter({ routeTree: root.addChildren([index, counter, pallet, raffle, pickerWater, freight, palletvision, library, connectPwa, inventory, remoteAccess, administration]), history: createHashHistory() });
declare module '@tanstack/react-router' { interface Register { router: typeof router } }
