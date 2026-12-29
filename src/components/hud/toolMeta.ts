import { ToolMode } from '../../sim/types';

export const TOOL_META: Record<ToolMode, { label: string; icon: string; hint: string }> = {
  dig: {
    label: 'Sculpt',
    icon: 'construction',
    hint: 'Click or drag soil to carve tunnels & chambers · Right-drag to orbit 3D',
  },
  feed: {
    label: 'Feed',
    icon: 'water_drop',
    hint: 'Click surface or chambers to place food · Workers recruit via pheromones',
  },
  mist: {
    label: 'Mist',
    icon: 'humidity_percentage',
    hint: 'Click to spray moisture onto topsoil · Dampens & stabilizes sandy arches',
  },
  inspect: {
    label: 'Inspect',
    icon: 'biotech',
    hint: 'Click near any ant to track specimen & unlock Macro Follow camera',
  },
};
