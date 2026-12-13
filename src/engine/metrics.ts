import type { DriverConfig, SIMetrics, TopologyNode } from './types';
import { nsToS } from './units';

function interpolateCrossingTime(
  time_s: number[],
  v: number[],
  target: number,
  ascending: boolean,
  startIdx: number,
  endIdx: number
): { index: number; time_s: number } | null {
  for (let i = Math.max(1, startIdx); i <= endIdx; i++) {
    const prev = v[i - 1];
    const curr = v[i];
    if (ascending) {
      if (prev < target && curr >= target) {
        const dv = curr - prev;
        const frac = dv > 1e-18 ? (target - prev) / dv : 0;
        const t = time_s[i - 1] + frac * (time_s[i] - time_s[i - 1]);
        return { index: i, time_s: t };
      }
    } else {
      if (prev > target && curr <= target) {
        const dv = prev - curr;
        const frac = dv > 1e-18 ? (prev - target) / dv : 0;
        const t = time_s[i - 1] + frac * (time_s[i] - time_s[i - 1]);
        return { index: i, time_s: t };
      }
    }
  }
  return null;
}

export function computeNodeMetrics(
  node: TopologyNode,
  voltage_V: number[],
  time_s: number[],
  driver: DriverConfig,
  dt_s: number
): SIMetrics {
  const n = Math.min(voltage_V.length, time_s.length);
  if (n === 0 || !Number.isFinite(driver.vHigh) || driver.vHigh <= 0) {
    return {
      nodeId: node.id,
      nodeType: node.type,
      isSettled: false,
      vSteady: null,
      vMax: 0,
      vMinAfterPeak: null,
      overshootV: null,
      overshootPct: null,
      undershootV: null,
      undershootPct: null,
      riseTime10_90_s: null,
      ringingVpp: null,
      isMonotonic: true,
      tArrival50_s: null,
    };
  }

  let vMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = voltage_V[i];
    if (Number.isFinite(v) && v > vMax) {
      vMax = v;
    }
  }
  if (!Number.isFinite(vMax)) {
    vMax = 0;
  }

  // Last 10% steady-state window check
  const tailStart = Math.min(n - 1, Math.floor(n * 0.9));
  let tailMin = Infinity;
  let tailMax = -Infinity;
  let tailSum = 0;
  let tailCount = 0;

  for (let i = tailStart; i < n; i++) {
    const val = voltage_V[i];
    if (!Number.isFinite(val)) continue;
    if (val < tailMin) tailMin = val;
    if (val > tailMax) tailMax = val;
    tailSum += val;
    tailCount++;
  }

  // If signal has not arrived at a non-shorted node, steady state is not reached
  const signalUnarrived = vMax <= 1e-9 && node.rTerm_ohm !== 0;
  const isSettled =
    !signalUnarrived &&
    tailCount > 0 &&
    Number.isFinite(tailMin) &&
    Number.isFinite(tailMax) &&
    tailMax - tailMin <= 0.02 * driver.vHigh;
  const vSteady = isSettled ? tailSum / tailCount : null;

  let overshootV: number | null = null;
  let overshootPct: number | null = null;
  let vMinAfterPeak: number | null = null;
  let undershootV: number | null = null;
  let undershootPct: number | null = null;
  let riseTime10_90_s: number | null = null;
  let ringingVpp: number | null = null;
  let isMonotonic = true;

  const minValidRef = Math.max(1e-6, 1e-4 * driver.vHigh);
  const pulseReturnedLow =
    driver.waveformType === 'pulse' && vSteady !== null && vSteady <= 0.05 * driver.vHigh;

  const tRefVoltage =
    !pulseReturnedLow && vSteady !== null && vSteady > minValidRef
      ? vSteady
      : vMax > minValidRef
        ? vMax
        : null;

  const arrival50 =
    tRefVoltage !== null
      ? interpolateCrossingTime(time_s, voltage_V, 0.5 * tRefVoltage, true, 1, n - 1)
      : null;

  if (vSteady !== null && !pulseReturnedLow) {
    overshootV = Math.max(0, vMax - vSteady);
    if (vSteady > minValidRef) {
      const pct = (overshootV / vSteady) * 100;
      overshootPct = Number.isFinite(pct) ? pct : null;
    } else {
      overshootPct = overshootV === 0 ? 0 : null;
    }

    if (vSteady > minValidRef) {
      const c10 = interpolateCrossingTime(time_s, voltage_V, 0.1 * vSteady, true, 1, n - 1);
      const c90 = interpolateCrossingTime(time_s, voltage_V, 0.9 * vSteady, true, 1, n - 1);

      if (c10 && c90 && c90.time_s >= c10.time_s) {
        const tr = c90.time_s - c10.time_s;
        riseTime10_90_s = Number.isFinite(tr) ? tr : null;

        // Monotonicity check inside 10% - 90% interval:
        // Detects either a voltage dip or a reflection plateau/ledge
        const iStart = c10.index;
        const iEnd = c90.index;
        let runningMax = voltage_V[iStart];
        let hasDip = false;
        let flatSteps = 0;
        let maxFlatSteps = 0;
        const dipTol = 1e-4 * vSteady;
        const flatTol = 1e-4 * vSteady;
        const tr_s = nsToS(driver.tr_ns);

        for (let i = iStart + 1; i <= iEnd; i++) {
          const vCurr = voltage_V[i];
          const vPrev = voltage_V[i - 1];
          if (vCurr < runningMax - dipTol) {
            hasDip = true;
          }
          if (vCurr > runningMax) {
            runningMax = vCurr;
          }

          if (vCurr >= 0.15 * vSteady && vCurr <= 0.85 * vSteady) {
            if (Math.abs(vCurr - vPrev) <= flatTol) {
              flatSteps++;
              if (flatSteps > maxFlatSteps) maxFlatSteps = flatSteps;
            } else {
              flatSteps = 0;
            }
          } else {
            flatSteps = 0;
          }
        }

        const hasPlateauLedge = maxFlatSteps >= 2 && maxFlatSteps * dt_s >= 0.5 * tr_s;
        isMonotonic = !hasDip && !hasPlateauLedge;
      }

      if (driver.waveformType === 'step') {
        // Undershoot (droopback) only after first crossing vSteady (or first peak after 50% crossing)
        // Never includes pre-rising-edge 0V!
        let afterIdx = -1;
        for (let i = 1; i < n; i++) {
          if (voltage_V[i] >= vSteady) {
            afterIdx = i;
            break;
          }
        }

        if (afterIdx === -1 && arrival50) {
          // Fallback: find global maximum index after 50% crossing
          let maxAfter = -Infinity;
          for (let i = arrival50.index; i < n; i++) {
            if (voltage_V[i] > maxAfter) {
              maxAfter = voltage_V[i];
              afterIdx = i;
            }
          }
        }

        if (afterIdx >= 0) {
          let minVal = Infinity;
          for (let i = afterIdx; i < n; i++) {
            if (Number.isFinite(voltage_V[i]) && voltage_V[i] < minVal) {
              minVal = voltage_V[i];
            }
          }
          if (Number.isFinite(minVal)) {
            vMinAfterPeak = minVal;
            undershootV = Math.max(0, vSteady - minVal);
            const uPct = (undershootV / vSteady) * 100;
            undershootPct = Number.isFinite(uPct) ? uPct : null;
          }
        }

        // Ringing Vpp from first local peak after 50% crossing
        if (arrival50) {
          let peakIdx = -1;
          for (let i = Math.max(1, arrival50.index); i < n - 1; i++) {
            if (voltage_V[i] >= voltage_V[i - 1] && voltage_V[i] > voltage_V[i + 1]) {
              peakIdx = i;
              break;
            }
          }
          if (peakIdx === -1) {
            ringingVpp = 0;
          } else {
            let rMin = Infinity;
            let rMax = -Infinity;
            for (let i = peakIdx; i < n; i++) {
              if (voltage_V[i] < rMin) rMin = voltage_V[i];
              if (voltage_V[i] > rMax) rMax = voltage_V[i];
            }
            if (Number.isFinite(rMin) && Number.isFinite(rMax)) {
              ringingVpp = Math.max(0, rMax - rMin);
            }
          }
        }
      }
    }
  }

  return {
    nodeId: node.id,
    nodeType: node.type,
    isSettled,
    vSteady: vSteady !== null && Number.isFinite(vSteady) ? vSteady : null,
    vMax,
    vMinAfterPeak,
    overshootV,
    overshootPct,
    undershootV,
    undershootPct,
    riseTime10_90_s,
    ringingVpp,
    isMonotonic,
    tArrival50_s: arrival50 && Number.isFinite(arrival50.time_s) ? arrival50.time_s : null,
  };
}

export function computeAllMetrics(
  nodes: TopologyNode[],
  nodeVoltages_V: Record<string, number[]>,
  time_s: number[],
  driver: DriverConfig,
  dt_s: number
): Record<string, SIMetrics> {
  const result: Record<string, SIMetrics> = {};
  for (const node of nodes) {
    result[node.id] = computeNodeMetrics(
      node,
      nodeVoltages_V[node.id],
      time_s,
      driver,
      dt_s
    );
  }
  return result;
}
