import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateImpedance } from './impedance';
import { computeNodeMetrics } from './metrics';
import { runAllSelfTests } from './selfTests';
import { runSimulation } from './simulator';
import type { TopologyIR } from './types';
import { ozToMm } from './units';
import { MAX_SIM_STEPS, validateTopology } from './validation';

const baseStackup = {
  model: 'microstrip' as const,
  er: 4.3,
  h_mm: 0.2,
  w_mm: 0.335,
  t_mm: ozToMm(1),
};

function validTopology(): TopologyIR {
  return {
    schemaVersion: '1.2',
    name: 'Valid P2P',
    stackup: baseStackup,
    driver: {
      waveformType: 'pulse',
      vHigh: 3.3,
      tr_ns: 0.1,
      tf_ns: 0.1,
      pulseWidth_ns: 1.0,
      rOut: 50,
      rSeries: 0,
    },
    nodes: [
      { id: 'TX', type: 'driver', cIn_pf: 0, rTerm_ohm: null, x: 0, y: 0 },
      { id: 'RX', type: 'receiver', cIn_pf: 0, rTerm_ohm: 50, x: 100, y: 0 },
    ],
    segments: [{ id: 'S1', from: 'TX', to: 'RX', length_mm: 50 }],
  };
}

test('all 9 WaveSI self-tests pass strictly', () => {
  const report = runAllSelfTests();
  for (const item of report.items) {
    assert.equal(
      item.passed,
      true,
      `Self-test ${item.id} (${item.title}) failed: measured=${item.measuredSummary}, err=${item.errorSummary}`
    );
  }
  assert.equal(report.passedCount, 9);
  assert.equal(report.failedCount, 0);
});

test('validation rejects negative/short lengths (<0.1mm), negative Z0, er<=1, negative C/R, Rsource<0.1, pulseWidth<=0, duplicate IDs, dangling segs, missing/multi driver, isolated nodes, and dt > Td_min/2', () => {
  // 1. er <= 1
  const badEr = validTopology();
  badEr.stackup = { ...baseStackup, er: 1.0 };
  assert.equal(validateTopology(badEr).valid, false);

  // 2. non-positive or < 0.1 mm length
  const badLen = validTopology();
  badLen.segments[0].length_mm = 0;
  assert.equal(validateTopology(badLen).valid, false);

  const subPointOne = validTopology();
  subPointOne.segments[0].length_mm = 0.05;
  assert.equal(validateTopology(subPointOne).valid, false);

  // 3. non-positive z0Override
  const badZ0 = validTopology();
  badZ0.segments[0].z0Override = -50;
  assert.equal(validateTopology(badZ0).valid, false);

  // 4. negative C and R
  const badCap = validTopology();
  badCap.nodes[1].cIn_pf = -1;
  assert.equal(validateTopology(badCap).valid, false);

  const badRes = validTopology();
  badRes.nodes[1].rTerm_ohm = -10;
  assert.equal(validateTopology(badRes).valid, false);

  // 4b. Rsource = rOut + rSeries < 0.1 ohm rejected, single zero allowed when sum >= 0.1
  const zeroBoth = validTopology();
  zeroBoth.driver = { ...zeroBoth.driver, rOut: 0, rSeries: 0 };
  assert.equal(validateTopology(zeroBoth).valid, false);

  const zeroRoutOnly = validTopology();
  zeroRoutOnly.driver = { ...zeroRoutOnly.driver, rOut: 0, rSeries: 50 };
  assert.equal(validateTopology(zeroRoutOnly).valid, true);

  // 4c. pulseWidth_ns <= 0 in pulse mode
  const badPw = validTopology();
  badPw.driver = { ...badPw.driver, waveformType: 'pulse', pulseWidth_ns: 0 };
  assert.equal(validateTopology(badPw).valid, false);

  // 5. duplicate node ID
  const dupNode = validTopology();
  dupNode.nodes.push({ id: 'RX', type: 'receiver', cIn_pf: 0, rTerm_ohm: null, x: 200, y: 0 });
  assert.equal(validateTopology(dupNode).valid, false);

  // 6. dangling segment
  const dangling = validTopology();
  dangling.segments[0].to = 'MISSING';
  assert.equal(validateTopology(dangling).valid, false);

  // 7. no driver / multi driver
  const noDriver = validTopology();
  noDriver.nodes[0].type = 'receiver';
  assert.equal(validateTopology(noDriver).valid, false);

  const multiDriver = validTopology();
  multiDriver.nodes[1].type = 'driver';
  assert.equal(validateTopology(multiDriver).valid, false);

  // 8. isolated node
  const isolated = validTopology();
  isolated.nodes.push({ id: 'ISO', type: 'receiver', cIn_pf: 0, rTerm_ohm: null, x: 300, y: 0 });
  assert.equal(validateTopology(isolated).valid, false);

  // 9. dt > Td_min / 2 causality violation
  const ok = validTopology();
  const vOk = validateTopology(ok);
  assert.equal(vOk.valid, true);
  const vBadDt = validateTopology(ok, { dt_s: vOk.tdMin_s * 0.6 });
  assert.equal(vBadDt.valid, false);
});

test('validation enforces MAX_SIM_STEPS = 500000 fuse with shortest segment and dt details', () => {
  assert.equal(MAX_SIM_STEPS, 500_000);
  const extreme = validTopology();
  extreme.segments = [
    { id: 'TRUNK', from: 'TX', to: 'J1', length_mm: 2000 },
    { id: 'SHORT_STUB', from: 'J1', to: 'RX', length_mm: 0.1 },
  ];
  extreme.nodes = [
    { id: 'TX', type: 'driver', cIn_pf: 0, rTerm_ohm: null, x: 0, y: 0 },
    { id: 'J1', type: 'junction', cIn_pf: 0, rTerm_ohm: null, x: 100, y: 0 },
    { id: 'RX', type: 'receiver', cIn_pf: 0, rTerm_ohm: null, x: 200, y: 0 },
  ];
  const val = validateTopology(extreme);
  assert.equal(val.valid, false);
  assert.ok(val.errors.some((e) => e.includes('500,000') && e.includes('SHORT_STUB') && e.includes('dt =')));
});

test('Tpath_max computes longest acyclic path rather than summing all branch lengths', () => {
  const star: TopologyIR = {
    schemaVersion: '1.2',
    stackup: baseStackup,
    driver: {
      waveformType: 'step',
      vHigh: 3.3,
      tr_ns: 0.05,
      tf_ns: 0.05,
      pulseWidth_ns: 1,
      rOut: 50,
      rSeries: 0,
    },
    nodes: [
      { id: 'TX', type: 'driver', cIn_pf: 0, rTerm_ohm: null, x: 0, y: 0 },
      { id: 'J1', type: 'junction', cIn_pf: 0, rTerm_ohm: null, x: 50, y: 0 },
      { id: 'RX1', type: 'receiver', cIn_pf: 0, rTerm_ohm: null, x: 100, y: 50 },
      { id: 'RX2', type: 'receiver', cIn_pf: 0, rTerm_ohm: null, x: 120, y: -50 },
    ],
    segments: [
      { id: 'S0', from: 'TX', to: 'J1', length_mm: 30 },
      { id: 'S1', from: 'J1', to: 'RX1', length_mm: 20 },
      { id: 'S2', from: 'J1', to: 'RX2', length_mm: 50 },
    ],
  };

  const imp = calculateImpedance(baseStackup);
  const val = validateTopology(star);
  assert.equal(val.valid, true);
  // Longest acyclic path is TX -> J1 -> RX2 = 30 + 50 = 80 mm (NOT 30 + 20 + 50 = 100 mm)
  const expectedTpathMax = 80 * imp.tpd_s_per_mm;
  assert.ok(Math.abs(val.tPathMax_s - expectedTpathMax) < 1e-18);
});

test('pulse waveform mode simulates rising edge, plateau, and falling edge back to 0V without NaN metrics', () => {
  const topo = validTopology();
  const res = runSimulation(topo);
  const rx = res.nodeVoltages_V['RX'];
  assert.equal(rx[0], 0);
  const maxRx = Math.max(...rx);
  assert.ok(Math.abs(maxRx - 1.65) < 1e-3);
  assert.ok(Math.abs(rx[rx.length - 1]) < 1e-3);

  const rxM = res.metrics['RX'];
  assert.equal(rxM.overshootPct, null);
  assert.equal(rxM.undershootPct, null);
  assert.equal(Number.isFinite(rxM.vMax), true);

  // Unarrived wave (all zeros on non-shorted RX) produces no NaN or false undershoot
  const unarrived = computeNodeMetrics(
    topo.nodes[1],
    [0, 0, 0, 0, 0],
    [0, 1e-12, 2e-12, 3e-12, 4e-12],
    { ...topo.driver, waveformType: 'step' },
    1e-12
  );
  assert.equal(unarrived.isSettled, false);
  assert.equal(unarrived.overshootPct, null);
  assert.equal(unarrived.undershootPct, null);
});

