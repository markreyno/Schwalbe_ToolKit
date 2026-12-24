import { Camera, Tally5, Printer, Shuffle, Forklift, Video, BookOpen, Smartphone, Package, Globe, Shield, type LucideIcon } from 'lucide-react';

export const toolRequestPath = '/request-tool' as const;

export type ToolRoute =
  | '/tools/freight-pictures'
  | '/tools/counter'
  | '/tools/pallet'
  | '/tools/raffle'
  | '/tools/picker-water'
  | '/tools/palletvision-collector'
  | '/tools/library'
  | '/tools/connect-pwa'
  | '/tools/inventory';

export type Tool = {
  id: string;
  name: string;
  description: string;
  icon: LucideIcon;
  route?: ToolRoute;
  available: boolean;
  category: string;
};

export type ShellNavItem = {
  id: string;
  name: string;
  icon: LucideIcon;
  to: string;
};

export const hubNavTools = (): Tool[] => tools.filter(tool => tool.available && tool.route);
export const tools: Tool[] = [
  { id: 'library', name: 'Library', description: 'Searchable in-app guides for every tool, phone setup, and troubleshooting.', icon: BookOpen, route: '/tools/library', available: true, category: 'Help' },
  { id: 'connect-pwa', name: 'Connect PWA', description: 'QR code to a phone hub linking Freight Pictures and PalletVision.', icon: Smartphone, route: '/tools/connect-pwa', available: true, category: 'Phone access' },
  { id: 'freight-pictures', name: 'Freight Pictures', description: 'Collect one picture per pallet from your phone over the local network.', icon: Camera, route: '/tools/freight-pictures', available: true, category: 'Shipping & warehouse' },
  { id: 'palletvision-collector', name: 'PalletVision Data Collector', description: 'Collect training data: record pallet videos and enter measured dimensions.', icon: Video, route: '/tools/palletvision-collector', available: true, category: 'Data collection' },
  { id: 'uline-raffle', name: 'Uline Raffle', description: 'Keep your list of names and pick a winner at random.', icon: Shuffle, route: '/tools/raffle', available: true, category: 'Everyday essentials' },
  { id: 'counter', name: 'Counter', description: 'Keep a tally with a single tap. A fresh start, every time.', icon: Tally5, route: '/tools/counter', available: true, category: 'Everyday essentials' },
  { id: 'pallet-label-printer', name: 'Pallet Label Printer', description: 'Create clear, consistent labels for your next shipment.', icon: Printer, route: '/tools/pallet', available: true, category: 'Shipping & warehouse' },
  { id: 'picker-water', name: 'Picker Water Scheduler', description: 'Keep picker watering dates visible and on schedule.', icon: Forklift, route: '/tools/picker-water', available: true, category: 'Shipping & warehouse' },
  { id: 'inventory', name: 'Inventory Management', description: 'Import AP+ stock, manage products and count lists, and review warehouse counts.', icon: Package, route: '/tools/inventory', available: true, category: 'Shipping & warehouse' }
];

export const shellNavItems: ShellNavItem[] = [
  { id: 'remote-access', name: 'Remote access', icon: Globe, to: '/remote-access' },
  { id: 'administration', name: 'Administration', icon: Shield, to: '/administration' },
];
