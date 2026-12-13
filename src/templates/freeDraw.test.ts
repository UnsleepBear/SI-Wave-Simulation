import test from 'node:test';
import assert from 'node:assert/strict';
import { runSimulation } from '../engine/simulator';
import {
  addFreeDrawNode,
  addFreeDrawSegment,
  createBlankFreeDrawTopology,
  deleteFreeDrawNodeCascade,
  deleteFreeDrawSegment,
  moveNodeVisualPosition,
} from '../utils/freeDrawActions';
import { mmToUm, ozToMm } from '../engine/units';
import { formatCleanNumber, parseStrictNumber } from '../utils/format';
import { checkFreeDrawTopology } from '../utils/freeDrawValidation';
import { detectCoincidentChannels } from '../utils/waveformAnalysis';
import { createPresetTopology, DEFAULT_DRIVER, DEFAULT_STACKUP } from './presets';

test('Free Draw manual Point-to-Point matches Preset Point-to-Point bit-for-bit', () => {
  const preset = createPresetTopology({ kind: 'p2p', defaultCin_pf: 3.0 });

  let fd = createBlankFreeDrawTopology(DEFAULT_STACKUP, DEFAULT_DRIVER);
  const r1 = addFreeDrawNode(fd, 'receiver', 470, 210, 3.0);
  fd = r1.topology;
  const s1 = addFreeDrawSegment(fd, 'TX', r1.addedNodeId, 60);
  assert.equal(s1.ok, true);
  if (!s1.ok) return;
  fd = s1.topology;

  const check = checkFreeDrawTopology(fd);
  assert.equal(check.canSimulate, true);
  assert.equal(check.hasCycle, false);

  const simPreset = runSimulation(preset);
  const simFd = runSimulation(fd);

  assert.equal(simFd.computedZ0_ohm, simPreset.computedZ0_ohm);
  assert.deepEqual(simFd.nodeVoltages_V['TX'], simPreset.nodeVoltages_V['TX']);
  assert.deepEqual(simFd.nodeVoltages_V['RX1'], simPreset.nodeVoltages_V['RX1']);
  assert.deepEqual(simFd.metrics['RX1'], simPreset.metrics['RX1']);
});

test('Free Draw manual Star matches Preset Star bit-for-bit, and dragging node x/y does not alter waveforms', () => {
  const presetStar = createPresetTopology({ kind: 'star', branchCount: 2, defaultCin_pf: 3.0 });

  let fd = createBlankFreeDrawTopology(DEFAULT_STACKUP, DEFAULT_DRIVER);
  const jRes = addFreeDrawNode(fd, 'junction', 260, 210, 0);
  fd = jRes.topology;
  const rx1Res = addFreeDrawNode(fd, 'receiver', 490, 135, 3.0);
  fd = rx1Res.topology;
  const rx2Res = addFreeDrawNode(fd, 'receiver', 490, 285, 3.0);
  fd = rx2Res.topology;

  const trunk = addFreeDrawSegment(fd, 'TX', 'J1', 40);
  assert.equal(trunk.ok, true);
  if (!trunk.ok) return;
  fd = trunk.topology;

  const br1 = addFreeDrawSegment(fd, 'J1', 'RX1', 30);
  assert.equal(br1.ok, true);
  if (!br1.ok) return;
  fd = br1.topology;

  const br2 = addFreeDrawSegment(fd, 'J1', 'RX2', 30);
  assert.equal(br2.ok, true);
  if (!br2.ok) return;
  fd = br2.topology;

  const simPreset = runSimulation(presetStar);
  const simFd = runSimulation(fd);

  assert.deepEqual(simFd.nodeVoltages_V['TX'], simPreset.nodeVoltages_V['TX']);
  assert.deepEqual(simFd.nodeVoltages_V['RX1'], simPreset.nodeVoltages_V['RX1']);
  assert.deepEqual(simFd.nodeVoltages_V['RX2'], simPreset.nodeVoltages_V['RX2']);

  // Move RX1 and J1 visual coordinates dramatically -> length_mm & simulation must remain identical!
  const dragged = moveNodeVisualPosition(
    moveNodeVisualPosition(fd, 'RX1', 120, 60),
    'J1',
    400,
    340
  );
  assert.deepEqual(
    dragged.segments.map((s) => s.length_mm),
    fd.segments.map((s) => s.length_mm)
  );
  const simDragged = runSimulation(dragged);
  assert.deepEqual(simDragged.nodeVoltages_V['RX1'], simFd.nodeVoltages_V['RX1']);
  assert.deepEqual(simDragged.metrics['RX1'], simFd.metrics['RX1']);
});

test('Free Draw prevents self-loops, duplicate wires, TX deletion, and cascades segment cleanup on node delete', () => {
  let fd = createBlankFreeDrawTopology(DEFAULT_STACKUP, DEFAULT_DRIVER);
  fd = addFreeDrawNode(fd, 'junction', 220, 200, 0).topology;
  fd = addFreeDrawNode(fd, 'receiver', 400, 200, 3.0).topology;

  // Self-loop rejected
  const selfLoop = addFreeDrawSegment(fd, 'J1', 'J1', 20);
  assert.equal(selfLoop.ok, false);

  const w1 = addFreeDrawSegment(fd, 'TX', 'J1', 30);
  assert.equal(w1.ok, true);
  if (!w1.ok) return;
  fd = w1.topology;

  // Duplicate parallel wire rejected (even in reverse direction)
  const dup = addFreeDrawSegment(fd, 'J1', 'TX', 25);
  assert.equal(dup.ok, false);

  const w2 = addFreeDrawSegment(fd, 'J1', 'RX1', 25);
  assert.equal(w2.ok, true);
  if (!w2.ok) return;
  fd = w2.topology;

  // Deleting TX is rejected
  const delTx = deleteFreeDrawNodeCascade(fd, 'TX');
  assert.equal(delTx.ok, false);

  // Deleting J1 cascades to both SEG1 and SEG2, leaving 0 dangling segments
  const delJ1 = deleteFreeDrawNodeCascade(fd, 'J1');
  assert.equal(delJ1.ok, true);
  if (!delJ1.ok) return;
  assert.equal(delJ1.topology.segments.length, 0);
  assert.equal(delJ1.topology.nodes.length, 2);

  // Now RX1 is isolated -> validation blocks simulation
  const check = checkFreeDrawTopology(delJ1.topology);
  assert.equal(check.canSimulate, false);
  assert.ok(check.invalidNodeIds.includes('RX1'));

  // Segment deletion works cleanly
  const rewired = addFreeDrawSegment(delJ1.topology, 'TX', 'RX1', 25);
  assert.equal(rewired.ok, true);
  if (!rewired.ok) return;
  const afterSegDel = deleteFreeDrawSegment(rewired.topology, rewired.addedSegmentId);
  assert.equal(afterSegDel.segments.length, 0);
});

test('Free Draw validation detects closed loops cleanly and guards large cyclic meshes', () => {
  let fd = createBlankFreeDrawTopology(DEFAULT_STACKUP, DEFAULT_DRIVER);
  fd = addFreeDrawNode(fd, 'junction', 200, 140, 0).topology;
  fd = addFreeDrawNode(fd, 'receiver', 360, 200, 2.0).topology;
  fd = addFreeDrawSegment(fd, 'TX', 'J1', 25).ok ? (addFreeDrawSegment(fd, 'TX', 'J1', 25) as { ok: true; topology: typeof fd }).topology : fd;
  fd = (addFreeDrawSegment(fd, 'J1', 'RX1', 25) as { ok: true; topology: typeof fd }).topology;
  fd = (addFreeDrawSegment(fd, 'RX1', 'TX', 25) as { ok: true; topology: typeof fd }).topology;

  const ringCheck = checkFreeDrawTopology(fd);
  assert.equal(ringCheck.hasCycle, true);
  assert.equal(ringCheck.canSimulate, true);
  assert.ok(ringCheck.warnings.some((w) => w.includes('闭合环路')));
  assert.equal(ringCheck.cycleSegmentIds.length, 3);

  // Large complex cyclic mesh (>10 nodes) must be blocked cleanly in O(V+E) without hanging
  let big = createBlankFreeDrawTopology(DEFAULT_STACKUP, DEFAULT_DRIVER);
  let prev = 'TX';
  for (let i = 1; i <= 11; i++) {
    const res = addFreeDrawNode(big, 'junction', 100 + i * 30, 200, 0);
    big = res.topology;
    big = (addFreeDrawSegment(big, prev, res.addedNodeId, 20) as { ok: true; topology: typeof big }).topology;
    prev = res.addedNodeId;
  }
  big = (addFreeDrawSegment(big, prev, 'TX', 20) as { ok: true; topology: typeof big }).topology;

  const bigCheck = checkFreeDrawTopology(big);
  assert.equal(bigCheck.hasCycle, true);
  assert.equal(bigCheck.canSimulate, false);
  assert.ok(bigCheck.errors.some((e) => e.includes('大规模闭合环路')));
});

test('Validation blocks <0.1mm segments and >500,000 step-count inputs before OOM/RangeError crash', () => {
  const extremeTopo = createPresetTopology({
    kind: 'star',
    branchCount: 2,
    stackup: DEFAULT_STACKUP,
    driver: { ...DEFAULT_DRIVER, tr_ns: 0.00001 },
  });
  const checkTr = checkFreeDrawTopology(extremeTopo);
  assert.equal(checkTr.canSimulate, false);
  assert.ok(checkTr.errors.some((e) => e.includes('500,000')));

  const subMinSegTopo = createPresetTopology({
    kind: 'star',
    branchCount: 2,
    stackup: DEFAULT_STACKUP,
    driver: DEFAULT_DRIVER,
  });
  subMinSegTopo.segments[1] = { ...subMinSegTopo.segments[1], length_mm: 0.05 };
  const checkSub = checkFreeDrawTopology(subMinSegTopo);
  assert.equal(checkSub.canSimulate, false);
  assert.ok(checkSub.errors.some((e) => e.includes('0.1 mm')));

  const longVsShortStub = createPresetTopology({
    kind: 'star',
    branchCount: 2,
    stackup: DEFAULT_STACKUP,
    driver: DEFAULT_DRIVER,
  });
  longVsShortStub.segments[0] = { ...longVsShortStub.segments[0], length_mm: 2000 };
  longVsShortStub.segments[1] = { ...longVsShortStub.segments[1], length_mm: 0.1 };
  const checkFuse = checkFreeDrawTopology(longVsShortStub);
  assert.equal(checkFuse.canSimulate, false);
  assert.ok(checkFuse.errors.some((e) => e.includes('500,000') && e.includes('BR1')));
});

test('formatCleanNumber removes IEEE-754 tails and parseStrictNumber rejects malformed text', () => {
  assert.equal(formatCleanNumber(mmToUm(ozToMm(1)), 2), '34.8');
  assert.equal(formatCleanNumber(0.1 + 0.2, 3), '0.3');
  assert.equal(parseStrictNumber(''), null);
  assert.equal(parseStrictNumber('12abc'), null);
  assert.equal(parseStrictNumber('NaN'), null);
  assert.equal(parseStrictNumber('Infinity'), null);
  assert.equal(parseStrictNumber('  3.35 '), 3.35);
});

test('detectCoincidentChannels identifies equal Star branches and distinguishes unequal T-branch', () => {
  const star = createPresetTopology({ kind: 'star', branchCount: 3 });
  const simStar = runSimulation(star);
  const starCoinc = detectCoincidentChannels([
    { id: 'TX', values: simStar.nodeVoltages_V['TX'] },
    { id: 'RX1', values: simStar.nodeVoltages_V['RX1'] },
    { id: 'RX2', values: simStar.nodeVoltages_V['RX2'] },
    { id: 'RX3', values: simStar.nodeVoltages_V['RX3'] },
  ]);
  assert.equal(starCoinc.summaryLabel, '重合：RX1 ≈ RX2 ≈ RX3');
  assert.equal(starCoinc.overlayStyles['RX1'].isDashed, false);
  assert.equal(starCoinc.overlayStyles['RX2'].isDashed, true);
  assert.equal(starCoinc.overlayStyles['RX3'].isDashed, true);

  const tbranch = createPresetTopology({ kind: 'tbranch' });
  const simT = runSimulation(tbranch);
  const tCoinc = detectCoincidentChannels([
    { id: 'TX', values: simT.nodeVoltages_V['TX'] },
    { id: 'RX1', values: simT.nodeVoltages_V['RX1'] },
    { id: 'RX2', values: simT.nodeVoltages_V['RX2'] },
  ]);
  assert.equal(tCoinc.summaryLabel, null);
});


