import { computeAllMetrics } from './metrics';
import type { SimulationConfig, SimulationResult, TopologyIR } from './types';
import { pfToF } from './units';
import { validateTopology } from './validation';
import { generateDriverWaveform } from './waveform';

interface SegmentRuntime {
  id: string;
  fromIdx: number;
  toIdx: number;
  y: number;
  k: number;
  alpha: number;
  aA: number;
  aB: number;
  bA: Float64Array;
  bB: Float64Array;
}

interface NodeRuntime {
  idx: number;
  id: string;
  gS: number;
  gT: number;
  gC: number;
  gTotal: number;
  isIdealSource: boolean;
  isIdealShort: boolean;
  iHist: number;
  incidentSegs: Array<{ segIdx: number; isFromEnd: boolean }>;
}

/**
 * Lossless 1D Branin / Bergeron transmission line transient solver.
 * Executes strictly synchronized time steps:
 *   Step 1: Snapshot incident waves a_A[n], a_B[n] via fractional delay linear interpolation.
 *   Step 2: Solve nodal voltages V[n] simultaneously for all nodes.
 *   Step 3: Compute outgoing waves b_A[n], b_B[n] and update trapezoidal capacitor history I_hist[n].
 */
export function runSimulation(
  topology: TopologyIR,
  config?: SimulationConfig
): SimulationResult {
  const validation = validateTopology(topology, config);
  if (!validation.valid) {
    throw new Error(`拓扑或参数校验失败: ${validation.errors.join(' | ')}`);
  }

  const { dt_s, tSim_s, tPathMax_s, tdMin_s, impedance, segments } = validation;
  const numSteps = Math.max(2, Math.floor(tSim_s / dt_s) + 1);

  const { time_s, vs_V } = generateDriverWaveform(topology.driver, dt_s, numSteps);

  const nodeIndexMap = new Map<string, number>();
  topology.nodes.forEach((node, idx) => {
    nodeIndexMap.set(node.id, idx);
  });

  const nodeRuntimes: NodeRuntime[] = topology.nodes.map((node, idx) => {
    let gS = 0;
    let isIdealSource = false;
    if (node.type === 'driver') {
      const rSource = topology.driver.rOut + topology.driver.rSeries;
      if (rSource === 0) {
        isIdealSource = true;
      } else {
        gS = 1 / rSource;
      }
    }

    let gT = 0;
    let isIdealShort = false;
    if (node.rTerm_ohm !== null) {
      if (node.rTerm_ohm === 0) {
        isIdealShort = true;
      } else {
        gT = 1 / node.rTerm_ohm;
      }
    }

    const gC = (2 * pfToF(node.cIn_pf)) / dt_s;

    return {
      idx,
      id: node.id,
      gS,
      gT,
      gC,
      gTotal: gS + gT + gC,
      isIdealSource,
      isIdealShort,
      iHist: 0,
      incidentSegs: [],
    };
  });

  const segRuntimes: SegmentRuntime[] = segments.map((seg, segIdx) => {
    const fromIdx = nodeIndexMap.get(seg.from)!;
    const toIdx = nodeIndexMap.get(seg.to)!;
    const y = 1 / seg.z0_ohm;
    const q = seg.td_s / dt_s;
    const k = Math.max(1, Math.floor(q));
    const alpha = q - k;

    nodeRuntimes[fromIdx].gTotal += y;
    nodeRuntimes[fromIdx].incidentSegs.push({ segIdx, isFromEnd: true });

    nodeRuntimes[toIdx].gTotal += y;
    nodeRuntimes[toIdx].incidentSegs.push({ segIdx, isFromEnd: false });

    return {
      id: seg.id,
      fromIdx,
      toIdx,
      y,
      k,
      alpha,
      aA: 0,
      aB: 0,
      bA: new Float64Array(numSteps),
      bB: new Float64Array(numSteps),
    };
  });

  const nodeVoltages_V: Record<string, number[]> = {};
  for (const node of topology.nodes) {
    nodeVoltages_V[node.id] = new Array<number>(numSteps);
  }
  const currentV = new Float64Array(topology.nodes.length);

  for (let n = 0; n < numSteps; n++) {
    const vs = vs_V[n];

    // Step 1: Snapshot incident waves for all segments from history queues
    for (let sIdx = 0; sIdx < segRuntimes.length; sIdx++) {
      const s = segRuntimes[sIdx];
      const idx1 = n - s.k;
      const idx2 = n - s.k - 1;

      const bOppA1 = idx1 >= 0 ? s.bB[idx1] : 0;
      const bOppA2 = idx2 >= 0 ? s.bB[idx2] : 0;
      s.aA = (1 - s.alpha) * bOppA1 + s.alpha * bOppA2;

      const bOppB1 = idx1 >= 0 ? s.bA[idx1] : 0;
      const bOppB2 = idx2 >= 0 ? s.bA[idx2] : 0;
      s.aB = (1 - s.alpha) * bOppB1 + s.alpha * bOppB2;
    }

    // Step 2: Solve nodal voltages across all nodes simultaneously
    for (let uIdx = 0; uIdx < nodeRuntimes.length; uIdx++) {
      const u = nodeRuntimes[uIdx];
      let v = 0;
      if (u.isIdealShort) {
        v = 0;
      } else if (u.isIdealSource) {
        v = vs;
      } else {
        let sum2Ya = 0;
        for (let j = 0; j < u.incidentSegs.length; j++) {
          const ref = u.incidentSegs[j];
          const seg = segRuntimes[ref.segIdx];
          const a = ref.isFromEnd ? seg.aA : seg.aB;
          sum2Ya += 2 * seg.y * a;
        }
        v = (sum2Ya + u.gS * vs + u.iHist) / u.gTotal;
      }
      currentV[uIdx] = v;
      nodeVoltages_V[u.id][n] = v;
    }

    // Step 3: Compute outgoing waves and update capacitor trapezoidal history current
    for (let sIdx = 0; sIdx < segRuntimes.length; sIdx++) {
      const s = segRuntimes[sIdx];
      s.bA[n] = currentV[s.fromIdx] - s.aA;
      s.bB[n] = currentV[s.toIdx] - s.aB;
    }

    for (let uIdx = 0; uIdx < nodeRuntimes.length; uIdx++) {
      const u = nodeRuntimes[uIdx];
      if (u.gC > 0) {
        u.iHist = 2 * u.gC * currentV[uIdx] - u.iHist;
      }
    }
  }

  const metrics = computeAllMetrics(
    topology.nodes,
    nodeVoltages_V,
    time_s,
    topology.driver,
    dt_s
  );

  return {
    time_s,
    vs_V,
    nodeVoltages_V,
    dt_s,
    tSim_s,
    tPathMax_s,
    tdMin_s,
    computedZ0_ohm: impedance.z0_ohm,
    computedTpd_s_per_mm: impedance.tpd_s_per_mm,
    segments,
    metrics,
    warnings: validation.warnings,
  };
}
