import test from 'node:test';
import assert from 'node:assert/strict';
import { runSimulation } from '../engine/simulator';
import { validateTopology } from '../engine/validation';
import { buildExportPayload, buildSimulationCsv, parseAndValidateImportedJson } from '../utils/io';
import { generateSIInsights } from '../utils/siInsights';
import { createPresetTopology } from './presets';

test('all 4 preset topology templates produce valid TopologyIR v1.2 and run cleanly', () => {
  const p2p = createPresetTopology({ kind: 'p2p' });
  assert.equal(validateTopology(p2p).valid, true);
  assert.equal(runSimulation(p2p).segments.length, 1);

  for (const count of [2, 3, 4]) {
    const star = createPresetTopology({ kind: 'star', branchCount: count });
    assert.equal(validateTopology(star).valid, true);
    const simStar = runSimulation(star);
    assert.equal(simStar.segments.length, count + 1);

    const daisy = createPresetTopology({ kind: 'daisy', branchCount: count, stubLength_mm: 8 });
    assert.equal(validateTopology(daisy).valid, true);
    const simDaisy = runSimulation(daisy);
    assert.equal(simDaisy.segments.length, count * 2);
  }

  const tbranch = createPresetTopology({ kind: 'tbranch' });
  assert.equal(validateTopology(tbranch).valid, true);
  assert.equal(runSimulation(tbranch).segments.length, 3);
});

test('JSON export/import round-trip validates schema and rejects invalid payloads', () => {
  const topo = createPresetTopology({ kind: 'star', branchCount: 2 });
  const result = runSimulation(topo);
  const payload = buildExportPayload(topo, {}, result);
  const jsonText = JSON.stringify(payload);

  const imported = parseAndValidateImportedJson(jsonText);
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.equal(imported.topology.schemaVersion, '1.2');
    assert.equal(imported.topology.segments.length, 3);
  }

  // Reject wrong schema version
  const badVer = parseAndValidateImportedJson(JSON.stringify({ ...payload, schemaVersion: '1.0' }));
  assert.equal(badVer.ok, false);

  // Reject broken segment length
  const badSeg = structuredClone(payload);
  badSeg.segments[0].length_mm = -5;
  const badSegRes = parseAndValidateImportedJson(JSON.stringify(badSeg));
  assert.equal(badSegRes.ok, false);

  // CSV format check (includes UTF-8 BOM for Windows Excel)
  const csv = buildSimulationCsv(topo, result);
  const lines = csv.split('\n');
  assert.ok(lines[0].startsWith('\uFEFFtime_ns,Vs_V,TX_V,'));
  assert.equal(lines.length, result.time_s.length + 1);
});

test('SI insights identify high point-to-point overshoot and recommend Rs', () => {
  const p2p = createPresetTopology({
    kind: 'p2p',
    driver: {
      waveformType: 'step',
      vHigh: 3.3,
      tr_ns: 0.05,
      tf_ns: 0.05,
      pulseWidth_ns: 2,
      rOut: 15,
      rSeries: 0,
    },
    defaultCin_pf: 0,
  });
  const res = runSimulation(p2p);
  const insights = generateSIInsights(p2p, res, 'RX1');
  assert.ok(insights.some((item) => item.message.includes('Rs ≈')));
});
