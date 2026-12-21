import { BookOpen, Camera, Forklift, Grid2X2, MessageCircle, Package, Printer, Shuffle, Smartphone, Tally5, Video, type LucideIcon } from 'lucide-react';

const icons: Record<string, LucideIcon> = {
  BookOpen,
  Smartphone,
  Camera,
  Video,
  Shuffle,
  Tally5,
  Printer,
  Forklift,
  Package,
  MessageCircle
};

export function toolIcon(name: string): LucideIcon {
  return icons[name] ?? Grid2X2;
}
