import type { DriverConfig, StackupConfig, TopologyIR, TopologyNode, TopologySegment } from '../engine/types';
import { ozToMm } from '../engine/units';

export type PresetKind = 'p2p' | 'star' | 'daisy' | 'tbranch';

export interface PresetOptions {
  kind: PresetKind;
  branchCount?: number; // Star / Daisy: 2..4
  defaultCin_pf?: number;
  stubLength_mm?: number; // Daisy-chain stub length
  stackup?: StackupConfig;
  driver?: DriverConfig;
}

export const DEFAULT_STACKUP: StackupConfig = {
  model: 'microstrip',
  er: 4.3,
  h_mm: 0.12,
  w_mm: 0.19,
  t_mm: ozToMm(1), // 0.0348 mm
};

export const DEFAULT_DRIVER: DriverConfig = {
  waveformType: 'step',
  vHigh: 3.3,
  tr_ns: 0.3,
  tf_ns: 0.3,
  pulseWidth_ns: 2.5,
  rOut: 20,
  rSeries: 0,
};

export const PRESET_LABELS: Record<PresetKind, string> = {
  p2p: '点对点',
  star: '星形分支',
  daisy: '菊花链',
  tbranch: 'T 型分支',
};

export function createPresetTopology(options: PresetOptions): TopologyIR {
  const stackup: StackupConfig = { ...(options.stackup ?? DEFAULT_STACKUP) };
  const driver: DriverConfig = { ...(options.driver ?? DEFAULT_DRIVER) };
  const cIn = Math.max(0, options.defaultCin_pf ?? 3.0);
  const count = Math.min(4, Math.max(2, options.branchCount ?? 2));
  const stubLen = Math.max(1, options.stubLength_mm ?? 5);

  if (options.kind === 'p2p') {
    return {
      schemaVersion: '1.2',
      name: 'Point_to_Point_Trace',
      stackup,
      driver,
      nodes: [
        { id: 'TX', label: 'Driver', type: 'driver', cIn_pf: 0, rTerm_ohm: null, x: 110, y: 210 },
        { id: 'RX1', label: 'Receiver 1', type: 'receiver', cIn_pf: cIn, rTerm_ohm: null, x: 470, y: 210 },
      ],
      segments: [
        { id: 'SEG1', from: 'TX', to: 'RX1', length_mm: 60, z0Override: null },
      ],
    };
  }

  if (options.kind === 'star') {
    const nodes: TopologyNode[] = [
      { id: 'TX', label: 'Driver', type: 'driver', cIn_pf: 0, rTerm_ohm: null, x: 85, y: 210 },
      { id: 'J1', label: 'Star Junction', type: 'junction', cIn_pf: 0, rTerm_ohm: null, x: 260, y: 210 },
    ];
    const segments: TopologySegment[] = [
      { id: 'TRUNK', from: 'TX', to: 'J1', length_mm: 40, z0Override: null },
    ];

    const ySpacing = count === 2 ? 150 : count === 3 ? 115 : 85;
    const yStart = 210 - ((count - 1) * ySpacing) / 2;

    for (let i = 0; i < count; i++) {
      const rxId = `RX${i + 1}`;
      nodes.push({
        id: rxId,
        label: `Receiver ${i + 1}`,
        type: 'receiver',
        cIn_pf: cIn,
        rTerm_ohm: null,
        x: 490,
        y: Math.round(yStart + i * ySpacing),
      });
      segments.push({
        id: `BR${i + 1}`,
        from: 'J1',
        to: rxId,
        length_mm: 30,
        z0Override: null,
      });
    }

    return {
      schemaVersion: '1.2',
      name: `Star_${count}Branch_Net`,
      stackup,
      driver,
      nodes,
      segments,
    };
  }

  if (options.kind === 'daisy') {
    const nodes: TopologyNode[] = [
      { id: 'TX', label: 'Driver', type: 'driver', cIn_pf: 0, rTerm_ohm: null, x: 70, y: 250 },
    ];
    const segments: TopologySegment[] = [];

    const xStep = count === 2 ? 175 : count === 3 ? 125 : 95;
    let prevId = 'TX';

    for (let i = 0; i < count; i++) {
      const jId = `J${i + 1}`;
      const rxId = `RX${i + 1}`;
      const xPos = 175 + i * xStep;

      nodes.push({
        id: jId,
        label: `Tap ${i + 1}`,
        type: 'junction',
        cIn_pf: 0,
        rTerm_ohm: null,
        x: xPos,
        y: 250,
      });
      nodes.push({
        id: rxId,
        label: `Receiver ${i + 1}`,
        type: 'receiver',
        cIn_pf: cIn,
        rTerm_ohm: null,
        x: xPos,
        y: 120,
      });

      segments.push({
        id: `MAIN${i + 1}`,
        from: prevId,
        to: jId,
        length_mm: i === 0 ? 35 : 25,
        z0Override: null,
      });
      segments.push({
        id: `STUB${i + 1}`,
        from: jId,
        to: rxId,
        length_mm: stubLen,
        z0Override: null,
      });

      prevId = jId;
    }

    return {
      schemaVersion: '1.2',
      name: `Daisy_Chain_${count}Drop`,
      stackup,
      driver,
      nodes,
      segments,
    };
  }

  // T-Branch: Trunk + unequal Left & Right branches
  return {
    schemaVersion: '1.2',
    name: 'T_Branch_Asymmetric',
    stackup,
    driver,
    nodes: [
      { id: 'TX', label: 'Driver', type: 'driver', cIn_pf: 0, rTerm_ohm: null, x: 290, y: 340 },
      { id: 'J1', label: 'T Junction', type: 'junction', cIn_pf: 0, rTerm_ohm: null, x: 290, y: 195 },
      { id: 'RX1', label: 'Left RX1', type: 'receiver', cIn_pf: cIn, rTerm_ohm: null, x: 105, y: 120 },
      { id: 'RX2', label: 'Right RX2', type: 'receiver', cIn_pf: cIn, rTerm_ohm: null, x: 475, y: 120 },
    ],
    segments: [
      { id: 'TRUNK', from: 'TX', to: 'J1', length_mm: 40, z0Override: null },
      { id: 'LEFT', from: 'J1', to: 'RX1', length_mm: 20, z0Override: null },
      { id: 'RIGHT', from: 'J1', to: 'RX2', length_mm: 55, z0Override: null },
    ],
  };
}
