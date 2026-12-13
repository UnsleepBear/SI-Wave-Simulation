import type { DriverConfig } from './types';
import { nsToS } from './units';

export interface DriverWaveformSampleMeta {
  tLead_s: number;
  tr_s: number;
  tf_s: number;
  pulseWidth_s: number;
}

/**
 * Evaluates ideal open-circuit driver voltage Vs(t) at time t (seconds).
 * Includes a 0.5 * Tr leading 0V quiet period for clean trigger observation.
 * V_low is strictly fixed at 0V.
 */
export function evaluateDriverVoltage(t_s: number, driver: DriverConfig): number {
  const tr_s = nsToS(driver.tr_ns);
  const tLead_s = 0.5 * tr_s;

  if (t_s <= tLead_s) {
    return 0;
  }

  const riseEnd_s = tLead_s + tr_s;
  if (t_s < riseEnd_s) {
    return driver.vHigh * ((t_s - tLead_s) / tr_s);
  }

  if (driver.waveformType === 'step') {
    return driver.vHigh;
  }

  const pulseWidth_s = nsToS(driver.pulseWidth_ns);
  const tf_s = nsToS(driver.tf_ns);
  const holdEnd_s = riseEnd_s + pulseWidth_s;

  if (t_s <= holdEnd_s) {
    return driver.vHigh;
  }

  const fallEnd_s = holdEnd_s + tf_s;
  if (t_s < fallEnd_s) {
    return driver.vHigh * (1 - (t_s - holdEnd_s) / tf_s);
  }

  return 0;
}

/**
 * Generates discrete-time driver source voltage array Vs[n] for t_n = n * dt_s.
 */
export function generateDriverWaveform(
  driver: DriverConfig,
  dt_s: number,
  numSteps: number
): { time_s: number[]; vs_V: number[]; meta: DriverWaveformSampleMeta } {
  const time_s = new Array<number>(numSteps);
  const vs_V = new Array<number>(numSteps);

  for (let n = 0; n < numSteps; n++) {
    const t = n * dt_s;
    time_s[n] = t;
    vs_V[n] = evaluateDriverVoltage(t, driver);
  }

  return {
    time_s,
    vs_V,
    meta: {
      tLead_s: 0.5 * nsToS(driver.tr_ns),
      tr_s: nsToS(driver.tr_ns),
      tf_s: nsToS(driver.tf_ns),
      pulseWidth_s: nsToS(driver.pulseWidth_ns),
    },
  };
}
