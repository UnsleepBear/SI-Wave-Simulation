import { calculateImpedance } from './impedance';
import type {
  SegmentResolvedInfo,
  SimulationConfig,
  TopologyIR,
  ValidationResult,
} from './types';
import { nsToS } from './units';

export const MAX_SIM_STEPS = 500_000;

export function validateTopology(
  topology: TopologyIR,
  config?: SimulationConfig
): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (topology.schemaVersion !== '1.2') {
    errors.push(`不支持的拓扑 Schema 版本 "${topology.schemaVersion}"，当前仅支持 "1.2"。`);
  }

  const impedance = calculateImpedance(topology.stackup);
  errors.push(...impedance.errors);
  warnings.push(...impedance.warnings);

  const { driver, nodes, segments } = topology;

  if (!Number.isFinite(driver.vHigh) || driver.vHigh <= 0) {
    errors.push(`驱动高电平 vHigh 必须大于 0 V（当前: ${driver.vHigh}）。`);
  }
  if (!Number.isFinite(driver.tr_ns) || driver.tr_ns <= 0) {
    errors.push(`上升时间 tr_ns 必须大于 0 ns（当前: ${driver.tr_ns}）。`);
  }
  if (driver.waveformType === 'pulse') {
    if (!Number.isFinite(driver.tf_ns) || driver.tf_ns <= 0) {
      errors.push(`脉冲模式下下降时间 tf_ns 必须大于 0 ns（当前: ${driver.tf_ns}）。`);
    }
    if (!Number.isFinite(driver.pulseWidth_ns) || driver.pulseWidth_ns <= 0) {
      errors.push(`脉冲模式下脉宽 pulseWidth_ns 必须大于 0 ns（当前: ${driver.pulseWidth_ns}）。`);
    }
  } else {
    if (!Number.isFinite(driver.tf_ns) || driver.tf_ns < 0) {
      errors.push(`下降时间 tf_ns 不能为负值（当前: ${driver.tf_ns}）。`);
    }
    if (!Number.isFinite(driver.pulseWidth_ns) || driver.pulseWidth_ns < 0) {
      errors.push(`脉宽 pulseWidth_ns 不能为负值（当前: ${driver.pulseWidth_ns}）。`);
    }
  }
  if (!Number.isFinite(driver.rOut) || driver.rOut < 0) {
    errors.push(`驱动内阻 rOut 不能为负值（当前: ${driver.rOut}）。`);
  }
  if (!Number.isFinite(driver.rSeries) || driver.rSeries < 0) {
    errors.push(`串联端接电阻 rSeries 不能为负值（当前: ${driver.rSeries}）。`);
  }
  if (
    Number.isFinite(driver.rOut) &&
    driver.rOut >= 0 &&
    Number.isFinite(driver.rSeries) &&
    driver.rSeries >= 0 &&
    driver.rOut + driver.rSeries < 0.1
  ) {
    errors.push(
      `总源阻抗 Rsource = Rout + Rs = ${(driver.rOut + driver.rSeries).toFixed(3)} Ω 必须 >= 0.1 Ω（允许单独设为 0 Ω，但两者之和不得低于 0.1 Ω）。`
    );
  }

  const nodeIds = new Set<string>();
  const driverNodes: string[] = [];
  const degreeMap = new Map<string, number>();

  for (const node of nodes) {
    if (!node.id || typeof node.id !== 'string') {
      errors.push('存在无效或空的节点 ID。');
      continue;
    }
    if (nodeIds.has(node.id)) {
      errors.push(`存在重复的节点 ID: "${node.id}"。`);
    } else {
      nodeIds.add(node.id);
      degreeMap.set(node.id, 0);
    }

    if (!Number.isFinite(node.cIn_pf) || node.cIn_pf < 0) {
      errors.push(`节点 "${node.id}" 的寄生电容 cIn_pf 不能为负值（当前: ${node.cIn_pf} pF）。`);
    }
    if (node.rTerm_ohm !== null && (!Number.isFinite(node.rTerm_ohm) || node.rTerm_ohm < 0)) {
      errors.push(`节点 "${node.id}" 的端接电阻 rTerm_ohm 不能为负值（当前: ${node.rTerm_ohm} Ω）。`);
    }
    if (node.type === 'driver') {
      driverNodes.push(node.id);
    }
  }

  if (driverNodes.length === 0) {
    errors.push('拓扑缺少驱动源节点（必须包含且仅包含 1 个 driver 节点）。');
  } else if (driverNodes.length > 1) {
    errors.push(`拓扑包含多个驱动源节点（${driverNodes.join(', ')}），当前仅支持单驱动源。`);
  }

  const segmentIds = new Set<string>();
  const adj = new Map<string, Array<{ neighbor: string; td_s: number }>>();
  for (const id of nodeIds) {
    adj.set(id, []);
  }

  const resolvedSegments: SegmentResolvedInfo[] = [];

  for (const seg of segments) {
    if (!seg.id || typeof seg.id !== 'string') {
      errors.push('存在无效或空的线段 ID。');
      continue;
    }
    if (segmentIds.has(seg.id)) {
      errors.push(`存在重复的线段 ID: "${seg.id}"。`);
    } else {
      segmentIds.add(seg.id);
    }

    if (!Number.isFinite(seg.length_mm) || seg.length_mm < 0.1) {
      errors.push(
        `线段 "${seg.id}" 长度 length_mm 必须 >= 0.1 mm（当前: ${seg.length_mm}），以防止极短支线导致采样步数暴涨。`
      );
    }

    const hasZ0Override = seg.z0Override !== undefined && seg.z0Override !== null;
    if (hasZ0Override && (!Number.isFinite(seg.z0Override!) || seg.z0Override! <= 0)) {
      errors.push(`线段 "${seg.id}" 的覆写阻抗 z0Override 必须大于 0 Ω（当前: ${seg.z0Override}）。`);
    }

    const fromExists = nodeIds.has(seg.from);
    const toExists = nodeIds.has(seg.to);
    if (!fromExists || !toExists) {
      errors.push(
        `悬空线段 "${seg.id}"：端点 (${seg.from} -> ${seg.to}) 未在节点列表中定义。`
      );
      continue;
    }
    if (seg.from === seg.to) {
      errors.push(`线段 "${seg.id}" 不能首尾自环连接到同一节点 "${seg.from}"。`);
      continue;
    }

    degreeMap.set(seg.from, (degreeMap.get(seg.from) ?? 0) + 1);
    degreeMap.set(seg.to, (degreeMap.get(seg.to) ?? 0) + 1);

    const z0_ohm = hasZ0Override ? seg.z0Override! : impedance.z0_ohm;
    const td_s = Number.isFinite(impedance.tpd_s_per_mm)
      ? seg.length_mm * impedance.tpd_s_per_mm
      : Number.NaN;

    resolvedSegments.push({
      id: seg.id,
      from: seg.from,
      to: seg.to,
      length_mm: seg.length_mm,
      z0_ohm,
      td_s,
      qSteps: 0,
    });

    if (Number.isFinite(td_s)) {
      adj.get(seg.from)!.push({ neighbor: seg.to, td_s });
      adj.get(seg.to)!.push({ neighbor: seg.from, td_s });
    }
  }

  if (segments.length === 0) {
    errors.push('拓扑中没有任何传输线段。');
  }

  for (const [nodeId, deg] of degreeMap.entries()) {
    if (deg === 0) {
      errors.push(`存在孤立节点 "${nodeId}"（未连接任何传输线段）。`);
    }
  }

  const driverNodeId = driverNodes.length === 1 ? driverNodes[0] : null;
  let tPathMax_s = 0;

  if (driverNodeId && nodeIds.has(driverNodeId)) {
    // Check connectivity via BFS
    const reachable = new Set<string>([driverNodeId]);
    const queue = [driverNodeId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const edge of adj.get(curr) ?? []) {
        if (!reachable.has(edge.neighbor)) {
          reachable.add(edge.neighbor);
          queue.push(edge.neighbor);
        }
      }
    }

    for (const nodeId of nodeIds) {
      if (!reachable.has(nodeId) && (degreeMap.get(nodeId) ?? 0) > 0) {
        errors.push(`节点 "${nodeId}" 与驱动端 "${driverNodeId}" 不连通。`);
      }
    }

    // Longest simple (acyclic) path from driverNodeId via DFS
    if (errors.length === 0) {
      const visitedOnPath = new Set<string>([driverNodeId]);
      const dfs = (curr: string, accTd: number) => {
        if (accTd > tPathMax_s) {
          tPathMax_s = accTd;
        }
        for (const edge of adj.get(curr) ?? []) {
          if (!visitedOnPath.has(edge.neighbor)) {
            visitedOnPath.add(edge.neighbor);
            dfs(edge.neighbor, accTd + edge.td_s);
            visitedOnPath.delete(edge.neighbor);
          }
        }
      };
      dfs(driverNodeId, 0);
    }
  }

  let tdMin_s = Infinity;
  let minSegId = '';
  let minSegLength_mm = Infinity;
  for (const seg of resolvedSegments) {
    if (Number.isFinite(seg.td_s) && seg.td_s > 0 && seg.td_s < tdMin_s) {
      tdMin_s = seg.td_s;
      minSegId = seg.id;
      minSegLength_mm = seg.length_mm;
    }
  }

  const tr_s = nsToS(driver.tr_ns);
  const recommendedDt_s =
    Number.isFinite(tdMin_s) && tdMin_s < Infinity && Number.isFinite(tr_s) && tr_s > 0
      ? Math.min(tr_s / 20, tdMin_s / 5)
      : Number.NaN;

  const dt_s = config?.dt_s !== undefined ? config.dt_s : recommendedDt_s;

  if (errors.length === 0) {
    if (!Number.isFinite(dt_s) || dt_s <= 0) {
      errors.push(`仿真步长 dt_s 必须大于 0 s（当前: ${dt_s}）。`);
    } else if (dt_s > (tdMin_s / 2) * (1 + 1e-12)) {
      errors.push(
        `时间步长 dt = ${(dt_s * 1e12).toFixed(3)} ps 违反因果律约束：必须满足 dt <= Td_min / 2 = ${((tdMin_s / 2) * 1e12).toFixed(3)} ps。`
      );
    }

    for (const seg of resolvedSegments) {
      seg.qSteps = seg.td_s / dt_s;
      if (seg.qSteps < 2 - 1e-9) {
        errors.push(
          `线段 "${seg.id}" 延迟步数 q = ${seg.qSteps.toFixed(3)} < 2，无法满足因果律。`
        );
      }
    }
  }

  const defaultTSim_s =
    6 * tPathMax_s +
    tr_s +
    (driver.waveformType === 'pulse' ? nsToS(driver.pulseWidth_ns) + nsToS(driver.tf_ns) : 0);

  const tSim_s = config?.tSim_s !== undefined ? config.tSim_s : defaultTSim_s;
  if (errors.length === 0 && (!Number.isFinite(tSim_s) || tSim_s <= 0)) {
    errors.push(`总仿真时长 tSim_s 必须大于 0 s（当前: ${tSim_s}）。`);
  }

  if (errors.length === 0) {
    const estimatedSteps = Math.ceil(tSim_s / dt_s);
    if (!Number.isFinite(estimatedSteps) || estimatedSteps > MAX_SIM_STEPS) {
      const dtPs = (dt_s * 1e12).toFixed(3);
      const minLenStr = Number.isFinite(minSegLength_mm) ? `${minSegLength_mm}` : '未知';
      errors.push(
        `预计采样步数约 ${
          Number.isFinite(estimatedSteps) ? estimatedSteps.toLocaleString() : '∞'
        } 步，超出熔断上限 ${MAX_SIM_STEPS.toLocaleString()} 步。最短线段 "${
          minSegId || '未知'
        }"（${minLenStr} mm）等约束导致时间步长 dt = ${dtPs} ps，建议增大最短线段长度（或上升时间 Tr）或缩短仿真时长。`
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    driverNodeId,
    tPathMax_s,
    tdMin_s: tdMin_s === Infinity ? Number.NaN : tdMin_s,
    recommendedDt_s,
    dt_s,
    tSim_s,
    impedance,
    segments: resolvedSegments,
  };
}
