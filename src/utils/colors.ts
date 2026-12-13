import type { TopologyNode } from '../engine/types';

export const NODE_COLORS_DARK: Record<string, string> = {
  driver: '#38BDF8',
  rx0: '#10B981',
  rx1: '#F59E0B',
  rx2: '#A78BFA',
  rx3: '#F472B6',
  junction: '#94A3B8',
};

export const NODE_COLORS_LIGHT: Record<string, string> = {
  driver: '#0284C7',
  rx0: '#16A34A',
  rx1: '#D97706',
  rx2: '#7C3AED',
  rx3: '#DB2777',
  junction: '#64748B',
};

const RX_DARK = ['#10B981', '#F59E0B', '#A78BFA', '#F472B6', '#2DD4BF'];
const RX_LIGHT = ['#16A34A', '#D97706', '#7C3AED', '#DB2777', '#0D9488'];

export function buildNodeColorMap(nodes: TopologyNode[], isDark: boolean): Record<string, string> {
  const map: Record<string, string> = {};
  const rxPalette = isDark ? RX_DARK : RX_LIGHT;
  let rxIdx = 0;

  for (const node of nodes) {
    if (node.type === 'driver') {
      map[node.id] = isDark ? '#38BDF8' : '#0284C7';
    } else if (node.type === 'receiver') {
      map[node.id] = rxPalette[rxIdx % rxPalette.length];
      rxIdx++;
    } else {
      map[node.id] = isDark ? '#94A3B8' : '#64748B';
    }
  }
  return map;
}
