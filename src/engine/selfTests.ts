import { calculateImpedance } from './impedance';
import { runSimulation } from './simulator';
import type { SimulationResult, StackupConfig, TopologyIR } from './types';
import { milToMm, nsToS, ozToMm, pfToF, sToNs, sToPs } from './units';

export interface SelfTestWaveformCase {
  label: string;
  txNodeId: string;
  rxNodeId: string;
  extraNodeIds?: string[];
  result: SimulationResult;
}

export interface SelfTestReportItem {
  id: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I';
  title: string;
  description: string;
  expectedSummary: string;
  measuredSummary: string;
  errorSummary: string;
  passed: boolean;
  durationMs: number;
  waveforms: SelfTestWaveformCase[];
}

export interface SelfTestSuiteReport {
  total: number;
  passedCount: number;
  failedCount: number;
  totalDurationMs: number;
  items: SelfTestReportItem[];
}

const FR4_50_MICROSTRIP: StackupConfig = {
  model: 'microstrip',
  er: 4.3,
  h_mm: 0.2,
  w_mm: 0.335,
  t_mm: ozToMm(1), // 0.0348 mm
};

function makeP2PTopology(options: {
  name: string;
  stackup?: StackupConfig;
  length_mm?: number;
  z0Override?: number | null;
  vHigh?: number;
  tr_ns?: number;
  rOut?: number;
  rSeries?: number;
  cIn_pf?: number;
  rTerm_ohm?: number | null;
}): TopologyIR {
  return {
    schemaVersion: '1.2',
    name: options.name,
    stackup: options.stackup ?? FR4_50_MICROSTRIP,
    driver: {
      waveformType: 'step',
      vHigh: options.vHigh ?? 3.3,
      tr_ns: options.tr_ns ?? 0.1,
      tf_ns: options.tr_ns ?? 0.1,
      pulseWidth_ns: 2.0,
      rOut: options.rOut ?? 50,
      rSeries: options.rSeries ?? 0,
    },
    nodes: [
      { id: 'TX', label: 'Driver', type: 'driver', cIn_pf: 0, rTerm_ohm: null, x: 100, y: 150 },
      {
        id: 'RX',
        label: 'Receiver',
        type: 'receiver',
        cIn_pf: options.cIn_pf ?? 0,
        rTerm_ohm: options.rTerm_ohm === undefined ? null : options.rTerm_ohm,
        x: 420,
        y: 150,
      },
    ],
    segments: [
      {
        id: 'SEG1',
        from: 'TX',
        to: 'RX',
        length_mm: options.length_mm ?? 50,
        z0Override: options.z0Override ?? null,
      },
    ],
  };
}

function findCrossingTime(time_s: number[], v: number[], target: number): number | null {
  for (let i = 1; i < v.length; i++) {
    if (v[i - 1] < target && v[i] >= target) {
      const dv = v[i] - v[i - 1];
      const frac = dv > 1e-18 ? (target - v[i - 1]) / dv : 0;
      return time_s[i - 1] + frac * (time_s[i] - time_s[i - 1]);
    }
  }
  return null;
}

function sampleVoltageAtTime(time_s: number[], v: number[], targetTime_s: number): number {
  if (targetTime_s <= time_s[0]) return v[0];
  const last = time_s.length - 1;
  if (targetTime_s >= time_s[last]) return v[last];
  for (let i = 1; i <= last; i++) {
    if (time_s[i] >= targetTime_s) {
      const dt = time_s[i] - time_s[i - 1];
      const frac = dt > 0 ? (targetTime_s - time_s[i - 1]) / dt : 0;
      return v[i - 1] + frac * (v[i] - v[i - 1]);
    }
  }
  return v[last];
}

function runTestA(): SelfTestReportItem {
  const t0 = performance.now();
  const unitOk =
    Math.abs(milToMm(10) - 0.254) < 1e-12 &&
    Math.abs(ozToMm(1) - 0.0348) < 1e-12 &&
    Math.abs(pfToF(10) - 1e-11) < 1e-22 &&
    Math.abs(nsToS(1) - 1e-9) < 1e-18;

  const ms = calculateImpedance(FR4_50_MICROSTRIP);
  const sl = calculateImpedance({
    model: 'stripline',
    er: 4.3,
    h_mm: 0.2,
    w_mm: 0.14,
    t_mm: ozToMm(1),
  });

  const invalidLn = calculateImpedance({
    model: 'microstrip',
    er: 4.3,
    h_mm: 0.2,
    w_mm: 5.0,
    t_mm: ozToMm(1),
  });
  const outOfRangeWarn = calculateImpedance({
    model: 'microstrip',
    er: 4.3,
    h_mm: 2.0,
    w_mm: 0.02,
    t_mm: ozToMm(1),
  });

  const msTheoryZ0 =
    (87 / Math.sqrt(4.3 + 1.41)) * Math.log((5.98 * 0.2) / (0.8 * 0.335 + 0.0348));
  const slTheoryZ0 =
    (60 / Math.sqrt(4.3)) * Math.log((1.9 * (2 * 0.2 + 0.0348)) / (0.8 * 0.14 + 0.0348));

  const sim = runSimulation(
    makeP2PTopology({
      name: 'Test A FR4 50Ω 微带线验证',
      rOut: 50,
      rTerm_ohm: 50,
      length_mm: 50,
      tr_ns: 0.1,
    })
  );

  const errMs = Math.abs(ms.z0_ohm - msTheoryZ0);
  const errSl = Math.abs(sl.z0_ohm - slTheoryZ0);

  const passed =
    unitOk &&
    ms.errors.length === 0 &&
    sl.errors.length === 0 &&
    errMs < 1e-6 &&
    errSl < 1e-6 &&
    Math.abs(ms.z0_ohm - 50.0) < 0.1 &&
    Math.abs(sl.z0_ohm - 50.0) < 0.1 &&
    invalidLn.errors.length > 0 &&
    outOfRangeWarn.warnings.length > 0;

  return {
    id: 'A',
    title: '单位换算与微带/带状线 Z0、Tpd 校验',
    description: '验证 mil/oz/pF/ns 换算、FR4 50Ω 微带与对称带状线阻抗/延时及非法几何告警。',
    expectedSummary: `微带 ${msTheoryZ0.toFixed(2)} Ω (${sToPs(ms.tpd_s_per_mm).toFixed(3)} ps/mm) · 带状线 ${slTheoryZ0.toFixed(2)} Ω`,
    measuredSummary: `微带 ${ms.z0_ohm.toFixed(2)} Ω (${sToPs(ms.tpd_s_per_mm).toFixed(3)} ps/mm) · 带状线 ${sl.z0_ohm.toFixed(2)} Ω`,
    errorSummary: `ΔZ0 = ${Math.max(errMs, errSl).toExponential(2)} Ω · 边界校验 ${invalidLn.errors.length > 0 && outOfRangeWarn.warnings.length > 0 ? '已触发' : '未触发'}`,
    passed,
    durationMs: performance.now() - t0,
    waveforms: [{ label: 'FR4 50Ω 匹配参考波形', txNodeId: 'TX', rxNodeId: 'RX', result: sim }],
  };
}

function runTestB(): SelfTestReportItem {
  const t0 = performance.now();
  const sim = runSimulation(
    makeP2PTopology({
      name: 'Test B 匹配负载',
      z0Override: 50,
      length_mm: 50,
      vHigh: 3.3,
      tr_ns: 0.1,
      rOut: 50,
      rSeries: 0,
      rTerm_ohm: 50,
      cIn_pf: 0,
    })
  );

  const rxM = sim.metrics['RX'];
  const vSteady = rxM.vSteady ?? NaN;
  const errV = Math.abs(vSteady - 1.65);
  const overshoot = rxM.overshootPct ?? NaN;
  const ringing = rxM.ringingVpp ?? NaN;

  const passed =
    rxM.isSettled &&
    errV < 1e-4 &&
    overshoot < 0.05 &&
    ringing < 1e-3 &&
    rxM.isMonotonic;

  return {
    id: 'B',
    title: '匹配负载点对点传输',
    description: 'Z0=50Ω, Rsource=50Ω, Rterm=50Ω，验证戴维南分压稳态 1.65V 与零反射。',
    expectedSummary: 'Vsteady = 1.6500 V · 过冲 0.00% · 振铃 0.000 V',
    measuredSummary: `Vsteady = ${vSteady.toFixed(4)} V · 过冲 ${overshoot.toFixed(3)}% · 振铃 ${ringing.toFixed(4)} V`,
    errorSummary: `|ΔVsteady| = ${errV.toExponential(2)} V`,
    passed,
    durationMs: performance.now() - t0,
    waveforms: [{ label: '匹配负载 (50Ω/50Ω)', txNodeId: 'TX', rxNodeId: 'RX', result: sim }],
  };
}

function runTestC(): SelfTestReportItem {
  const t0 = performance.now();
  const topo = makeP2PTopology({
    name: 'Test C 开路过冲',
    z0Override: 50,
    length_mm: 50,
    vHigh: 3.3,
    tr_ns: 0.02,
    rOut: 15,
    rSeries: 0,
    rTerm_ohm: null,
    cIn_pf: 0,
  });
  const imp = calculateImpedance(topo.stackup);
  const td_s = 50 * imp.tpd_s_per_mm;
  const sim = runSimulation(topo, { tSim_s: 24 * td_s });

  const rxM = sim.metrics['RX'];
  const theoreticalPeak = 3.3 * (50 / (50 + 15)) * 2; // 5.076923 V
  const errPeak = Math.abs(rxM.vMax - theoreticalPeak);
  const vSteady = rxM.vSteady ?? NaN;

  const passed =
    rxM.isSettled &&
    errPeak < 0.01 &&
    Math.abs(vSteady - 3.3) < 0.01 &&
    (rxM.overshootPct ?? 0) > 50;

  return {
    id: 'C',
    title: '欠阻尼开路强过冲',
    description: 'Z0=50Ω, Rsource=15Ω, 开路无电容, Tr=20ps，验证首次到达倍压过冲峰值与多周期衰减。',
    expectedSummary: `Vpeak = ${theoreticalPeak.toFixed(4)} V · Vsteady = 3.300 V`,
    measuredSummary: `Vpeak = ${rxM.vMax.toFixed(4)} V · Vsteady = ${vSteady.toFixed(3)} V`,
    errorSummary: `|ΔVpeak| = ${errPeak.toFixed(5)} V`,
    passed,
    durationMs: performance.now() - t0,
    waveforms: [{ label: '开路过冲 (Rs=15Ω, 24·Td)', txNodeId: 'TX', rxNodeId: 'RX', result: sim }],
  };
}

function runTestD(): SelfTestReportItem {
  const t0 = performance.now();
  const sim = runSimulation(
    makeP2PTopology({
      name: 'Test D 短路负反射',
      z0Override: 50,
      length_mm: 50,
      vHigh: 3.3,
      tr_ns: 0.05,
      rOut: 50,
      rSeries: 0,
      rTerm_ohm: 0.001,
      cIn_pf: 0,
    })
  );

  const rxM = sim.metrics['RX'];
  const txM = sim.metrics['TX'];
  const txSteady = txM.vSteady ?? NaN;
  const rxSteady = rxM.vSteady ?? NaN;
  const expectedRxSteady = 3.3 * (0.001 / 50.001);

  const passed =
    rxM.isSettled &&
    txM.isSettled &&
    rxM.vMax < 0.001 &&
    Math.abs(rxSteady - expectedRxSteady) < 0.0005 &&
    txM.vMax > 1.6 &&
    txM.vMax < 1.7 &&
    txSteady < 0.001;

  return {
    id: 'D',
    title: '终端近似短路负反射',
    description: 'Z0=50Ω, Rsource=50Ω, Rterm=0.001Ω，验证终端钳位 ~0V 与 TX 经 2*Td 回落至 ~0V。',
    expectedSummary: 'RX_max < 0.001 V · TX_peak ≈ 1.650 V · TX_steady ≈ 0.000 V',
    measuredSummary: `RX_max = ${rxM.vMax.toFixed(6)} V · TX_peak = ${txM.vMax.toFixed(4)} V · TX_steady = ${txSteady.toFixed(6)} V`,
    errorSummary: `TX 稳态残余 ${txSteady.toExponential(2)} V`,
    passed,
    durationMs: performance.now() - t0,
    waveforms: [{ label: '短路负反射 (Rt=1mΩ)', txNodeId: 'TX', rxNodeId: 'RX', result: sim }],
  };
}

function runTestE(): SelfTestReportItem {
  const t0 = performance.now();
  const sim0pf = runSimulation(
    makeP2PTopology({
      name: 'Test E 源端匹配 (0 pF)',
      z0Override: 50,
      length_mm: 60,
      vHigh: 3.3,
      tr_ns: 0.05,
      rOut: 15,
      rSeries: 35,
      rTerm_ohm: null,
      cIn_pf: 0,
    })
  );

  const sim3pf = runSimulation(
    makeP2PTopology({
      name: 'Test E 源端匹配 (3 pF)',
      z0Override: 50,
      length_mm: 60,
      vHigh: 3.3,
      tr_ns: 0.05,
      rOut: 15,
      rSeries: 35,
      rTerm_ohm: null,
      cIn_pf: 3,
    })
  );

  const td = sim0pf.segments[0].td_s;
  const tr_s = nsToS(0.05);
  const tLead_s = 0.5 * tr_s;
  const txMidTime_s = tLead_s + tr_s + td;
  const txMid0pf = sampleVoltageAtTime(sim0pf.time_s, sim0pf.nodeVoltages_V['TX'], txMidTime_s);
  const txMid3pf = sampleVoltageAtTime(sim3pf.time_s, sim3pf.nodeVoltages_V['TX'], txMidTime_s);

  const txCrossLow = findCrossingTime(sim0pf.time_s, sim0pf.nodeVoltages_V['TX'], 0.825);
  const txCrossHigh = findCrossingTime(sim0pf.time_s, sim0pf.nodeVoltages_V['TX'], 2.475);
  const plateauWidth_s =
    txCrossLow !== null && txCrossHigh !== null ? txCrossHigh - txCrossLow : NaN;
  const plateauErr_ps = sToPs(Math.abs(plateauWidth_s - 2 * td));

  const rx0 = sim0pf.metrics['RX'];
  const rx3 = sim3pf.metrics['RX'];

  const passed =
    rx0.isSettled &&
    rx3.isSettled &&
    (rx0.overshootPct ?? 100) < 1.0 &&
    (rx3.overshootPct ?? 100) < 1.0 &&
    (rx0.ringingVpp ?? 100) < 0.01 &&
    (rx3.ringingVpp ?? 100) < 0.01 &&
    rx0.isMonotonic &&
    rx3.isMonotonic &&
    Math.abs(txMid0pf - 1.65) < 0.02 &&
    Math.abs(txMid3pf - 1.65) < 0.02 &&
    plateauErr_ps < 5;

  return {
    id: 'E',
    title: '点对点源端串联匹配 (0 pF / 3 pF)',
    description: 'Rout=15Ω+Rs=35Ω 匹配 50Ω 线，验证 RX 零过冲与 TX 持续 2*Td 的 1.65V 半幅台阶。',
    expectedSummary: `RX 过冲 < 1% · TX 台阶 1.650 V (脉宽 2Td = ${sToPs(2 * td).toFixed(1)} ps)`,
    measuredSummary: `0pF 过冲 ${(rx0.overshootPct ?? 0).toFixed(3)}% · 3pF 过冲 ${(rx3.overshootPct ?? 0).toFixed(3)}% · TX 台阶 ${txMid0pf.toFixed(3)} V (${sToPs(plateauWidth_s).toFixed(1)} ps)`,
    errorSummary: `台阶宽度误差 ${plateauErr_ps.toFixed(2)} ps`,
    passed,
    durationMs: performance.now() - t0,
    waveforms: [
      { label: '0 pF 开路负载', txNodeId: 'TX', rxNodeId: 'RX', result: sim0pf },
      { label: '3 pF 容性负载', txNodeId: 'TX', rxNodeId: 'RX', result: sim3pf },
    ],
  };
}

function runTestF(): SelfTestReportItem {
  const t0 = performance.now();
  const topology: TopologyIR = {
    schemaVersion: '1.2',
    name: 'Test F 星形等长分支反射',
    stackup: FR4_50_MICROSTRIP,
    driver: {
      waveformType: 'step',
      vHigh: 3.3,
      tr_ns: 0.05,
      tf_ns: 0.05,
      pulseWidth_ns: 2.0,
      rOut: 50,
      rSeries: 0,
    },
    nodes: [
      { id: 'TX', label: 'Driver', type: 'driver', cIn_pf: 0, rTerm_ohm: null, x: 80, y: 180 },
      { id: 'J1', label: 'Star Junction', type: 'junction', cIn_pf: 0, rTerm_ohm: null, x: 240, y: 180 },
      { id: 'RX1', label: 'Receiver 1', type: 'receiver', cIn_pf: 0, rTerm_ohm: null, x: 420, y: 100 },
      { id: 'RX2', label: 'Receiver 2', type: 'receiver', cIn_pf: 0, rTerm_ohm: null, x: 420, y: 260 },
    ],
    segments: [
      { id: 'TRUNK', from: 'TX', to: 'J1', length_mm: 40, z0Override: 50 },
      { id: 'BR1', from: 'J1', to: 'RX1', length_mm: 40, z0Override: 50 },
      { id: 'BR2', from: 'J1', to: 'RX2', length_mm: 40, z0Override: 50 },
    ],
  };

  const sim = runSimulation(topology);
  const rx1M = sim.metrics['RX1'];
  const tdBranch = sim.segments[1].td_s;
  const tr_s = nsToS(0.05);
  const samplePlateauTime = 0.5 * tr_s + tr_s + sim.segments[0].td_s + tdBranch + tdBranch;
  const rx1Plateau = sampleVoltageAtTime(sim.time_s, sim.nodeVoltages_V['RX1'], samplePlateauTime);
  const riseRatio = (rx1M.riseTime10_90_s ?? 0) / tr_s;

  const passed =
    rx1M.isSettled &&
    !rx1M.isMonotonic &&
    Math.abs(rx1Plateau - 2.2) < 0.05 &&
    riseRatio > 4.0;

  return {
    id: 'F',
    title: '星形等长分支失配反射',
    description: '50Ω 主干分两条 50Ω 分支（节点等效 25Ω），验证即便源端匹配仍出现 2/3 Vhigh 台阶。',
    expectedSummary: '首阶平台 2.200 V · 非单调台阶 (isMonotonic = false)',
    measuredSummary: `首阶平台 ${rx1Plateau.toFixed(3)} V · 单调性 ${rx1M.isMonotonic ? '单调' : '非单调'} · Tr10-90 恶化 ${riseRatio.toFixed(1)}x`,
    errorSummary: `平台电压误差 ${Math.abs(rx1Plateau - 2.2).toFixed(4)} V`,
    passed,
    durationMs: performance.now() - t0,
    waveforms: [
      {
        label: '星形等长分支 (RX1 / J1)',
        txNodeId: 'TX',
        rxNodeId: 'RX1',
        extraNodeIds: ['J1', 'RX2'],
        result: sim,
      },
    ],
  };
}

function runTestG(): SelfTestReportItem {
  const t0 = performance.now();
  const baseTopo = makeP2PTopology({
    name: 'Test G 分数延迟精度',
    z0Override: 50,
    length_mm: 50,
    vHigh: 3.3,
    tr_ns: 0.25,
    rOut: 50,
    rSeries: 0,
    rTerm_ohm: 50,
    cIn_pf: 0,
  });

  // Compute exact Td from stackup
  const imp = calculateImpedance(baseTopo.stackup);
  const td_s = 50 * imp.tpd_s_per_mm;
  const dtInt = td_s / 8.0;
  const dtFrac = td_s / 7.35;

  const simInt = runSimulation(baseTopo, { dt_s: dtInt });
  const simFrac = runSimulation(baseTopo, { dt_s: dtFrac });

  const delayInt =
    (simInt.metrics['RX'].tArrival50_s ?? NaN) - (simInt.metrics['TX'].tArrival50_s ?? NaN);
  const delayFrac =
    (simFrac.metrics['RX'].tArrival50_s ?? NaN) - (simFrac.metrics['TX'].tArrival50_s ?? NaN);

  const errInt = Math.abs(delayInt - td_s);
  const errFrac = Math.abs(delayFrac - td_s);

  const passed =
    errInt < 0.5 * dtInt &&
    errFrac < 0.5 * dtFrac;

  return {
    id: 'G',
    title: '分数延迟插值精度验证',
    description: '对比整数延迟步数 q=8.0 与分数步数 q=7.35，验证 50% 到达延时误差 < 0.5*dt。',
    expectedSummary: `理论延时 Td = ${sToPs(td_s).toFixed(2)} ps (误差 < ${sToPs(0.5 * dtFrac).toFixed(2)} ps)`,
    measuredSummary: `整数 q=8.0: ${sToPs(delayInt).toFixed(2)} ps · 分数 q=7.35: ${sToPs(delayFrac).toFixed(2)} ps`,
    errorSummary: `分数误差 ${sToPs(errFrac).toFixed(3)} ps (${(errFrac / dtFrac).toFixed(3)} dt)`,
    passed,
    durationMs: performance.now() - t0,
    waveforms: [
      { label: '分数步长 q = 7.35', txNodeId: 'TX', rxNodeId: 'RX', result: simFrac },
      { label: '整数步长 q = 8.00', txNodeId: 'TX', rxNodeId: 'RX', result: simInt },
    ],
  };
}

function runTestH(): SelfTestReportItem {
  const t0 = performance.now();
  const sim = runSimulation(
    makeP2PTopology({
      name: 'Test H 电容梯形积分单调性',
      z0Override: 50,
      length_mm: 30,
      vHigh: 3.3,
      tr_ns: 0.02,
      rOut: 50,
      rSeries: 0,
      rTerm_ohm: null,
      cIn_pf: 5,
    }),
    { tSim_s: 2.5e-9 }
  );

  const rxM = sim.metrics['RX'];
  const vRx = sim.nodeVoltages_V['RX'];
  const t50 = findCrossingTime(sim.time_s, vRx, 0.5 * 3.3);
  const t816 = findCrossingTime(sim.time_s, vRx, (1 - 0.5 * Math.exp(-1)) * 3.3);
  const measuredTau_s = t50 !== null && t816 !== null ? t816 - t50 : NaN;
  const theoreticalTau_s = 50 * pfToF(5); // 250 ps
  const tauErr_ps = sToPs(Math.abs(measuredTau_s - theoreticalTau_s));

  const passed =
    rxM.isSettled &&
    rxM.isMonotonic &&
    (rxM.overshootPct ?? 100) < 0.1 &&
    tauErr_ps < 10;

  return {
    id: 'H',
    title: '电容梯形积分单调性与 RC 时间常数',
    description: '源端 50Ω 匹配驱动 5 pF 容性负载，验证 τ = Z0·Cin = 250 ps 且无梯形数值振荡。',
    expectedSummary: 'τ = 250.0 ps · 单调无振铃 · 过冲 < 0.1%',
    measuredSummary: `实测 τ = ${sToPs(measuredTau_s).toFixed(2)} ps · 单调性 ${rxM.isMonotonic ? '单调' : '异常'} · 过冲 ${(rxM.overshootPct ?? 0).toFixed(3)}%`,
    errorSummary: `|Δτ| = ${tauErr_ps.toFixed(2)} ps`,
    passed,
    durationMs: performance.now() - t0,
    waveforms: [{ label: 'RC 充电响应 (5 pF)', txNodeId: 'TX', rxNodeId: 'RX', result: sim }],
  };
}

function runTestI(): SelfTestReportItem {
  const t0 = performance.now();
  const topo = makeP2PTopology({
    name: 'Test I 时间步长收敛测试',
    z0Override: 50,
    length_mm: 50,
    vHigh: 3.3,
    tr_ns: 0.05,
    rOut: 15,
    rSeries: 0,
    rTerm_ohm: null,
    cIn_pf: 2,
  });

  const baseSim = runSimulation(topo);
  const dt1 = baseSim.dt_s;
  const dt2 = dt1 / 2;
  const dt4 = dt1 / 4;
  const dtRef = dt1 / 16;

  const sim2 = runSimulation(topo, { dt_s: dt2 });
  const sim4 = runSimulation(topo, { dt_s: dt4 });
  const simRef = runSimulation(topo, { dt_s: dtRef });

  const vRef = simRef.metrics['RX'].vMax;
  const tRef = simRef.metrics['RX'].tArrival50_s ?? 0;

  const errV1 = Math.abs(baseSim.metrics['RX'].vMax - vRef);
  const errV2 = Math.abs(sim2.metrics['RX'].vMax - vRef);
  const errV4 = Math.abs(sim4.metrics['RX'].vMax - vRef);

  const errT1 = Math.abs((baseSim.metrics['RX'].tArrival50_s ?? 0) - tRef);
  const errT2 = Math.abs((sim2.metrics['RX'].tArrival50_s ?? 0) - tRef);
  const errT4 = Math.abs((sim4.metrics['RX'].tArrival50_s ?? 0) - tRef);

  const vConverging = errV4 <= errV2 + 1e-6 && errV2 <= errV1 + 1e-6 && errV4 < 0.01;
  const tConverging = errT4 <= errT2 + 1e-13 && errT2 <= errT1 + 1e-13;

  const passed = vConverging && tConverging;

  return {
    id: 'I',
    title: '时间步长数值收敛性测试',
    description: '以 dt/16 为参考解，对比 dt、dt/2、dt/4 三组步长的峰值电压与 50% 到达时间误差。',
    expectedSummary: '误差随 dt 加密单调收敛且 |ΔV(dt/4)| < 0.010 V',
    measuredSummary: `ΔV: ${(errV1 * 1e3).toFixed(2)} → ${(errV2 * 1e3).toFixed(2)} → ${(errV4 * 1e3).toFixed(2)} mV`,
    errorSummary: `Δt50: ${sToPs(errT1).toFixed(3)} → ${sToPs(errT2).toFixed(3)} → ${sToPs(errT4).toFixed(3)} ps`,
    passed,
    durationMs: performance.now() - t0,
    waveforms: [
      { label: `dt/4 (${sToPs(dt4).toFixed(2)} ps)`, txNodeId: 'TX', rxNodeId: 'RX', result: sim4 },
      { label: `dt/2 (${sToPs(dt2).toFixed(2)} ps)`, txNodeId: 'TX', rxNodeId: 'RX', result: sim2 },
      { label: `dt (${sToPs(dt1).toFixed(2)} ps)`, txNodeId: 'TX', rxNodeId: 'RX', result: baseSim },
    ],
  };
}

export function runAllSelfTests(): SelfTestSuiteReport {
  const suiteStart = performance.now();
  const items: SelfTestReportItem[] = [
    runTestA(),
    runTestB(),
    runTestC(),
    runTestD(),
    runTestE(),
    runTestF(),
    runTestG(),
    runTestH(),
    runTestI(),
  ];

  const passedCount = items.filter((item) => item.passed).length;
  const failedCount = items.length - passedCount;

  return {
    total: items.length,
    passedCount,
    failedCount,
    totalDurationMs: performance.now() - suiteStart,
    items,
  };
}

export function formatTimeShort(s: number): string {
  const ns = sToNs(s);
  if (Math.abs(ns) < 1) {
    return `${sToPs(s).toFixed(1)} ps`;
  }
  return `${ns.toFixed(3)} ns`;
}
