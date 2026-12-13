import type { SimulationConfig, TopologyIR, ValidationResult } from '../engine/types';
import { validateTopology } from '../engine/validation';

export interface FreeDrawCheckResult {
  canSimulate: boolean;
  errors: string[];
  warnings: string[];
  invalidNodeIds: string[];
  invalidSegmentIds: string[];
  hasCycle: boolean;
  cycleNodeIds: string[];
  cycleSegmentIds: string[];
  engineValidation: ValidationResult | null;
}

/**
 * O(V + E) structural & cycle pre-check before calling engine's validateTopology,
 * preventing O(N!) DFS hangs on large cyclic meshes while enforcing strict rules.
 */
export function checkFreeDrawTopology(
  topology: TopologyIR,
  simConfig?: SimulationConfig
): FreeDrawCheckResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const invalidNodeIds = new Set<string>();
  const invalidSegmentIds = new Set<string>();
  const cycleNodeIds = new Set<string>();
  const cycleSegmentIds = new Set<string>();

  const nodeMap = new Map(topology.nodes.map((n) => [n.id, n]));
  const driverNodes = topology.nodes.filter((n) => n.type === 'driver');
  if (driverNodes.length !== 1) {
    errors.push(
      driverNodes.length === 0
        ? '缺少唯一驱动源节点（TX）：请确保画布中包含 1 个驱动端。'
        : `检测到 ${driverNodes.length} 个驱动源节点，全网仅允许存在 1 个唯一驱动源。`
    );
  }

  // Adjacency & degree tracking
  const adj = new Map<string, Array<{ neighbor: string; segId: string }>>();
  for (const n of topology.nodes) {
    adj.set(n.id, []);
  }

  const pairSeen = new Set<string>();
  for (const seg of topology.segments) {
    if (seg.from === seg.to) {
      errors.push(`线段 "${seg.id}" 存在自环连接 (${seg.from} -> ${seg.to})。`);
      invalidSegmentIds.add(seg.id);
      continue;
    }
    if (!nodeMap.has(seg.from) || !nodeMap.has(seg.to)) {
      errors.push(`悬空线段 "${seg.id}" 引用了不存在的节点。`);
      invalidSegmentIds.add(seg.id);
      continue;
    }
    const pairKey = [seg.from, seg.to].sort().join('::');
    if (pairSeen.has(pairKey)) {
      errors.push(`节点 ${seg.from} 与 ${seg.to} 之间存在重复平行连线 ("${seg.id}")。`);
      invalidSegmentIds.add(seg.id);
    } else {
      pairSeen.add(pairKey);
    }

    if (!Number.isFinite(seg.length_mm) || seg.length_mm < 0.1) {
      errors.push(`线段 "${seg.id}" 长度必须 >= 0.1 mm。`);
      invalidSegmentIds.add(seg.id);
    }
    if (seg.z0Override != null && (!Number.isFinite(seg.z0Override) || seg.z0Override <= 0)) {
      errors.push(`线段 "${seg.id}" 自定义阻抗 Z0 必须大于 0 Ω。`);
      invalidSegmentIds.add(seg.id);
    }

    adj.get(seg.from)!.push({ neighbor: seg.to, segId: seg.id });
    adj.get(seg.to)!.push({ neighbor: seg.from, segId: seg.id });
  }

  if (topology.segments.length === 0) {
    errors.push('当前画布尚无任何走线连接，请至少连接一个接收端后再运行仿真。');
  }

  // Isolated nodes & reachability from driver
  for (const n of topology.nodes) {
    if ((adj.get(n.id)?.length ?? 0) === 0) {
      errors.push(`节点 "${n.id}" 未连接任何走线（孤立节点）。`);
      invalidNodeIds.add(n.id);
    }
  }

  const driverId = driverNodes.length === 1 ? driverNodes[0].id : null;
  if (driverId) {
    const visited = new Set<string>([driverId]);
    const queue = [driverId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const edge of adj.get(curr) ?? []) {
        if (!visited.has(edge.neighbor)) {
          visited.add(edge.neighbor);
          queue.push(edge.neighbor);
        }
      }
    }
    for (const n of topology.nodes) {
      if (!visited.has(n.id) && (adj.get(n.id)?.length ?? 0) > 0) {
        errors.push(`节点 "${n.id}" 未与驱动源 "${driverId}" 连通。`);
        invalidNodeIds.add(n.id);
      }
    }
  }

  // O(V + E) cycle detection on undirected graph
  let hasCycle = false;
  const color = new Map<string, number>(); // 0=unvisited, 1=visiting, 2=done
  const parent = new Map<string, { node: string; segId: string } | null>();

  const dfsCycle = (u: string) => {
    color.set(u, 1);
    for (const edge of adj.get(u) ?? []) {
      const p = parent.get(u);
      if (p && p.segId === edge.segId) continue;
      const c = color.get(edge.neighbor) ?? 0;
      if (c === 0) {
        parent.set(edge.neighbor, { node: u, segId: edge.segId });
        dfsCycle(edge.neighbor);
      } else if (c === 1) {
        hasCycle = true;
        cycleSegmentIds.add(edge.segId);
        cycleNodeIds.add(u);
        cycleNodeIds.add(edge.neighbor);
        // Trace back parent chain to mark cycle segments
        let cur: string | undefined = u;
        while (cur && cur !== edge.neighbor) {
          const par = parent.get(cur);
          if (!par) break;
          cycleSegmentIds.add(par.segId);
          cycleNodeIds.add(par.node);
          cur = par.node;
        }
      }
    }
    color.set(u, 2);
  };

  for (const n of topology.nodes) {
    if ((color.get(n.id) ?? 0) === 0) {
      parent.set(n.id, null);
      dfsCycle(n.id);
    }
  }

  if (hasCycle) {
    if (topology.nodes.length > 10) {
      errors.push(
        '检测到大规模闭合环路网格（节点 > 10）：超出当前 1D 树状路径最长延时评估边界，请先断开部分环路或精简节点。'
      );
    } else {
      warnings.push(
        '检测到闭合环路拓扑（Ring/Mesh）：当前 1D Branin 求解器支持环路多径反射计算，但 Tpath_max 与树状 SI 工程建议仅供参考。'
      );
    }
  }

  // Only invoke engine's validateTopology if safe from exponential cycle DFS
  let engineValidation: ValidationResult | null = null;
  if (!(hasCycle && topology.nodes.length > 10)) {
    engineValidation = validateTopology(topology, simConfig);
    for (const err of engineValidation.errors) {
      if (!errors.includes(err)) {
        errors.push(err);
      }
    }
    for (const warn of engineValidation.warnings) {
      if (!warnings.includes(warn)) {
        warnings.push(warn);
      }
    }
  }

  return {
    canSimulate: errors.length === 0 && (engineValidation?.valid ?? false),
    errors,
    warnings,
    invalidNodeIds: Array.from(invalidNodeIds),
    invalidSegmentIds: Array.from(invalidSegmentIds),
    hasCycle,
    cycleNodeIds: Array.from(cycleNodeIds),
    cycleSegmentIds: Array.from(cycleSegmentIds),
    engineValidation,
  };
}
