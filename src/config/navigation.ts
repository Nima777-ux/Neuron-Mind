import {
  BatteryCharging,
  Bot,
  Box,
  Briefcase,
  CheckSquare,
  Code2,
  FileSpreadsheet,
  FolderOpen,
  Globe,
  Settings,
  Wifi,
  type LucideIcon,
} from 'lucide-react';
import type { NavigationSection } from '../types/assistant';

export interface NavigationItem {
  id: NavigationSection;
  label: string;
  icon: LucideIcon;
  group: 'core' | 'modules' | 'system';
}

export const NAVIGATION_ITEMS: NavigationItem[] = [
  {
    id: 'assistant',
    label: 'Assistant',
    icon: Bot,
    group: 'core',
  },
  {
    id: 'tasks',
    label: 'Tasks',
    icon: CheckSquare,
    group: 'modules',
  },
  {
    id: 'files',
    label: 'Files',
    icon: FolderOpen,
    group: 'modules',
  },
  {
    id: 'office',
    label: 'Office & PDF Studio',
    icon: FileSpreadsheet,
    group: 'modules',
  },
  {
    id: 'model3d',
    label: '3D Model Generator',
    icon: Box,
    group: 'modules',
  },
  {
    id: 'research',
    label: 'Research & Web',
    icon: Globe,
    group: 'modules',
  },
  {
    id: 'workbench',
    label: 'Dev & Data',
    icon: Code2,
    group: 'modules',
  },
  {
    id: 'network',
    label: 'Internet & Speed',
    icon: Wifi,
    group: 'modules',
  },
  {
    id: 'battery',
    label: 'Battery Health',
    icon: BatteryCharging,
    group: 'modules',
  },
  {
    id: 'hub',
    label: 'Vault & Finance',
    icon: Briefcase,
    group: 'modules',
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: Settings,
    group: 'system',
  },
];

export function getSectionLabel(section: NavigationSection): string {
  return NAVIGATION_ITEMS.find((item) => item.id === section)?.label ?? 'Assistant';
}
