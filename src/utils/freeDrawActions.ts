import type {
  DriverConfig,
  StackupConfig,
  TopologyIR,
  TopologyNode,
  TopologySegment,
} from '../engine/types';

export function createBlankFreeDrawTopology(
  stackup: StackupConfig,
  driver: DriverConfig
): TopologyIR {
  return {
    schemaVersion: '1.2',
    name: 'Custom_FreeDraw_Net',
    stackup: { ...stackup },
    driver: { ...driver },
    nodes: [
      {
        id: 'TX',
        label: 'Driver',
        type: 'driver',
        cIn_pf: 0,
        rTerm_ohm: null,
        x: 100,
        y: 205,
      },
    ],
    segments: [],
  };
}

export function cloneTopologyForFreeDraw(source: TopologyIR): TopologyIR {
  return {
    schemaVersion: '1.2',
    name: source.name?.startsWith('Custom_')
      ? source.name
      : `Custom_${source.name ?? 'FreeDraw'}`,
    stackup: { ...source.stackup },
    driver: { ...source.driver },
    nodes: source.nodes.map((n) => ({ ...n })),
    segments: source.segments.map((s) => ({ ...s })),
  };
}

export function nextUniqueNodeId(
  nodes: TopologyNode[],
  type: 'junction' | 'receiver'
): string {
  const prefix = type === 'junction' ? 'J' : 'RX';
  const existing = new Set(nodes.map((n) => n.id));
  let idx = 1;
  while (existing.has(`${prefix}${idx}`)) {
    idx++;
  }
  return `${prefix}${idx}`;
}

export function nextUniqueSegmentId(segments: TopologySegment[]): string {
  const existing = new Set(segments.map((s) => s.id));
  let idx = 1;
  while (existing.has(`SEG${idx}`)) {
    idx++;
  }
  return `SEG${idx}`;
}

export function addFreeDrawNode(
  topology: TopologyIR,
  type: 'junction' | 'receiver',
  x: number,
  y: number,
  defaultCin_pf: number
): { topology: TopologyIR; addedNodeId: string } {
  const id = nextUniqueNodeId(topology.nodes, type);
  const newNode: TopologyNode = {
    id,
    label: type === 'junction' ? `Junction ${id.slice(1)}` : `Receiver ${id.slice(2)}`,
    type,
    cIn_pf: type === 'receiver' ? Math.max(0, defaultCin_pf) : 0,
    rTerm_ohm: null,
    x: Math.round(x),
    y: Math.round(y),
  };
  return {
    topology: {
      ...topology,
      nodes: [...topology.nodes, newNode],
    },
    addedNodeId: id,
  };
}

export function addFreeDrawSegment(
  topology: TopologyIR,
  fromId: string,
  toId: string,
  defaultLength_mm = 25
): { ok: true; topology: TopologyIR; addedSegmentId: string } | { ok: false; reason: string } {
  if (fromId === toId) {
    return { ok: false, reason: '禁止将节点连接到自身（不允许自环线段）。' };
  }

  const fromExists = topology.nodes.some((n) => n.id === fromId);
  const toExists = topology.nodes.some((n) => n.id === toId);
  if (!fromExists || !toExists) {
    return { ok: false, reason: '起点或终点节点不存在。' };
  }

  const duplicate = topology.segments.some(
    (s) =>
      (s.from === fromId && s.to === toId) || (s.from === toId && s.to === fromId)
  );
  if (duplicate) {
    return { ok: false, reason: `节点 ${fromId} 与 ${toId} 之间已存在连线，禁止重复平行连接。` };
  }

  const segId = nextUniqueSegmentId(topology.segments);
  const newSeg: TopologySegment = {
    id: segId,
    from: fromId,
    to: toId,
    length_mm: defaultLength_mm,
    z0Override: null,
  };

  return {
    ok: true,
    topology: {
      ...topology,
      segments: [...topology.segments, newSeg],
    },
    addedSegmentId: segId,
  };
}

export function deleteFreeDrawSegment(topology: TopologyIR, segId: string): TopologyIR {
  return {
    ...topology,
    segments: topology.segments.filter((s) => s.id !== segId),
  };
}

export function deleteFreeDrawNodeCascade(
  topology: TopologyIR,
  nodeId: string
): { ok: true; topology: TopologyIR } | { ok: false; reason: string } {
  const target = topology.nodes.find((n) => n.id === nodeId);
  if (!target) {
    return { ok: false, reason: `节点 "${nodeId}" 不存在。` };
  }
  if (target.type === 'driver') {
    return { ok: false, reason: '唯一驱动源节点 TX 不可删除。' };
  }

  return {
    ok: true,
    topology: {
      ...topology,
      nodes: topology.nodes.filter((n) => n.id !== nodeId),
      segments: topology.segments.filter((s) => s.from !== nodeId && s.to !== nodeId),
    },
  };
}

export function moveNodeVisualPosition(
  topology: TopologyIR,
  nodeId: string,
  x: number,
  y: number
): TopologyIR {
  const clampedX = Math.max(36, Math.min(544, Math.round(x)));
  const clampedY = Math.max(40, Math.min(368, Math.round(y)));
  return {
    ...topology,
    nodes: topology.nodes.map((n) =>
      n.id === nodeId ? { ...n, x: clampedX, y: clampedY } : n
    ),
  };
}
