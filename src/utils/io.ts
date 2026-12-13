import type { SimulationConfig, SimulationResult, TopologyIR } from '../engine/types';
import { sToNs } from '../engine/units';
import { checkFreeDrawTopology } from './freeDrawValidation';

export interface WaveSIExportPayload {
  schemaVersion: '1.2';
  exportedAt: string;
  stackup: TopologyIR['stackup'];
  driver: TopologyIR['driver'];
  nodes: TopologyIR['nodes'];
  segments: TopologyIR['segments'];
  simulationConfig: SimulationConfig;
  summary: {
    computedZ0_ohm: number;
    tpd_ps_per_mm: number;
    dt_ps: number;
    tSim_ns: number;
    metrics: SimulationResult['metrics'];
  } | null;
}

export function buildExportPayload(
  topology: TopologyIR,
  simConfig: SimulationConfig,
  result: SimulationResult | null
): WaveSIExportPayload {
  return {
    schemaVersion: topology.schemaVersion,
    exportedAt: new Date().toISOString(),
    stackup: topology.stackup,
    driver: topology.driver,
    nodes: topology.nodes,
    segments: topology.segments,
    simulationConfig: {
      dt_s: result?.dt_s ?? simConfig.dt_s,
      tSim_s: result?.tSim_s ?? simConfig.tSim_s,
    },
    summary: result
      ? {
          computedZ0_ohm: result.computedZ0_ohm,
          tpd_ps_per_mm: result.computedTpd_s_per_mm * 1e12,
          dt_ps: result.dt_s * 1e12,
          tSim_ns: sToNs(result.tSim_s),
          metrics: result.metrics,
        }
      : null,
  };
}

export function parseAndValidateImportedJson(rawText: string): {
  ok: true;
  topology: TopologyIR;
  simulationConfig: SimulationConfig;
} | {
  ok: false;
  error: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'JSON 解析失败：文件不是合法的 JSON 格式。' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'JSON 结构无效：根节点必须是对象。' };
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== '1.2') {
    return {
      ok: false,
      error: `不支持的 schemaVersion "${String(obj.schemaVersion ?? '未定义')}"，仅支持 "1.2"。`,
    };
  }

  if (
    !obj.stackup ||
    typeof obj.stackup !== 'object' ||
    !obj.driver ||
    typeof obj.driver !== 'object' ||
    !Array.isArray(obj.nodes) ||
    !Array.isArray(obj.segments) ||
    !obj.nodes.every((n) => n && typeof n === 'object') ||
    !obj.segments.every((s) => s && typeof s === 'object')
  ) {
    return {
      ok: false,
      error: '缺少必要字段或元素格式非法：必须包含 stackup、driver、nodes 对象数组与 segments 对象数组。',
    };
  }

  const candidate: TopologyIR = {
    schemaVersion: '1.2',
    name: typeof obj.name === 'string' ? obj.name : 'Imported_Scenario',
    stackup: obj.stackup as TopologyIR['stackup'],
    driver: obj.driver as TopologyIR['driver'],
    nodes: obj.nodes as TopologyIR['nodes'],
    segments: obj.segments as TopologyIR['segments'],
  };

  const simCfgRaw =
    obj.simulationConfig && typeof obj.simulationConfig === 'object'
      ? (obj.simulationConfig as SimulationConfig)
      : {};

  const check = checkFreeDrawTopology(candidate, {
    dt_s: typeof simCfgRaw.dt_s === 'number' ? simCfgRaw.dt_s : undefined,
    tSim_s: typeof simCfgRaw.tSim_s === 'number' ? simCfgRaw.tSim_s : undefined,
  });

  if (!check.canSimulate) {
    return {
      ok: false,
      error: `拓扑参数校验未通过：${check.errors.join('；')}`,
    };
  }

  return {
    ok: true,
    topology: candidate,
    simulationConfig: {
      dt_s: typeof simCfgRaw.dt_s === 'number' ? simCfgRaw.dt_s : undefined,
      tSim_s: typeof simCfgRaw.tSim_s === 'number' ? simCfgRaw.tSim_s : undefined,
    },
  };
}

export function buildSimulationCsv(topology: TopologyIR, result: SimulationResult): string {
  const nodeIds = topology.nodes.map((n) => n.id);
  const header = ['time_ns', 'Vs_V', ...nodeIds.map((id) => `${id}_V`)].join(',');
  const lines = [header];

  const len = result.time_s.length;
  for (let i = 0; i < len; i++) {
    const tNs = sToNs(result.time_s[i]).toFixed(6);
    const vs = result.vs_V[i].toFixed(6);
    const vals = nodeIds.map((id) => (result.nodeVoltages_V[id]?.[i] ?? 0).toFixed(6));
    lines.push([tNs, vs, ...vals].join(','));
  }

  return `\uFEFF${lines.join('\n')}`;
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
