export type StackupModel = 'microstrip' | 'stripline';

export interface StackupConfig {
  model: StackupModel;
  /** Relative permittivity of dielectric (must be > 1) */
  er: number;
  /** Dielectric thickness from trace to reference plane in mm */
  h_mm: number;
  /** Trace width in mm */
  w_mm: number;
  /** Copper thickness in mm */
  t_mm: number;
}

export type WaveformType = 'step' | 'pulse';

export interface DriverConfig {
  waveformType: WaveformType;
  /** High output voltage in V (V_low is fixed at 0V) */
  vHigh: number;
  /** 0-100% linear ramp rise time in ns */
  tr_ns: number;
  /** 100-0% linear ramp fall time in ns (used in pulse mode) */
  tf_ns: number;
  /** High-level plateau duration in ns (used in pulse mode) */
  pulseWidth_ns: number;
  /** Driver intrinsic output impedance in ohm */
  rOut: number;
  /** External series termination resistor in ohm */
  rSeries: number;
}

export type TopologyNodeType = 'driver' | 'junction' | 'receiver';

export interface TopologyNode {
  id: string;
  label?: string;
  type: TopologyNodeType;
  /** Shunt input capacitance at node in pF */
  cIn_pf: number;
  /** Shunt termination resistance to ground in ohm, or null for open circuit */
  rTerm_ohm: number | null;
  x: number;
  y: number;
}

export interface TopologySegment {
  id: string;
  from: string;
  to: string;
  /** Trace physical length in mm */
  length_mm: number;
  /** Optional explicit Z0 override in ohm */
  z0Override?: number | null;
}

export interface TopologyIR {
  schemaVersion: '1.2';
  name?: string;
  stackup: StackupConfig;
  driver: DriverConfig;
  nodes: TopologyNode[];
  segments: TopologySegment[];
}

export interface SimulationConfig {
  /** Optional explicit time step in s (must satisfy dt <= Td_min / 2) */
  dt_s?: number;
  /** Optional explicit total simulation duration in s */
  tSim_s?: number;
}

export interface ImpedanceResult {
  z0_ohm: number;
  erEff: number;
  /** Propagation delay per unit length in s/mm */
  tpd_s_per_mm: number;
  /** Velocity of propagation in mm/s */
  velocity_mm_per_s: number;
  lnArgument: number;
  warnings: string[];
  errors: string[];
}

export interface SegmentResolvedInfo {
  id: string;
  from: string;
  to: string;
  length_mm: number;
  z0_ohm: number;
  td_s: number;
  qSteps: number;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  driverNodeId: string | null;
  tPathMax_s: number;
  tdMin_s: number;
  recommendedDt_s: number;
  dt_s: number;
  tSim_s: number;
  impedance: ImpedanceResult;
  segments: SegmentResolvedInfo[];
}

export interface SIMetrics {
  nodeId: string;
  nodeType: TopologyNodeType;
  isSettled: boolean;
  vSteady: number | null;
  vMax: number;
  vMinAfterPeak: number | null;
  overshootV: number | null;
  overshootPct: number | null;
  undershootV: number | null;
  undershootPct: number | null;
  riseTime10_90_s: number | null;
  ringingVpp: number | null;
  isMonotonic: boolean;
  tArrival50_s: number | null;
}

export interface SimulationResult {
  time_s: number[];
  vs_V: number[];
  nodeVoltages_V: Record<string, number[]>;
  dt_s: number;
  tSim_s: number;
  tPathMax_s: number;
  tdMin_s: number;
  computedZ0_ohm: number;
  computedTpd_s_per_mm: number;
  segments: SegmentResolvedInfo[];
  metrics: Record<string, SIMetrics>;
  warnings: string[];
}
