import type { ImpedanceResult, StackupConfig } from './types';
import { C_MM_PER_S } from './units';

/**
 * Computes characteristic impedance (Z0) and per-unit-length propagation delay (Tpd)
 * for lossless microstrip and symmetric stripline geometries.
 */
export function calculateImpedance(stackup: StackupConfig): ImpedanceResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const { model, er, h_mm, w_mm, t_mm } = stackup;

  if (!Number.isFinite(er) || er <= 1) {
    errors.push(`相对介电常数 er 必须大于 1（当前值: ${er}）。`);
  }
  if (!Number.isFinite(h_mm) || h_mm <= 0) {
    errors.push(`介质厚度 H 必须大于 0 mm（当前值: ${h_mm}）。`);
  }
  if (!Number.isFinite(w_mm) || w_mm <= 0) {
    errors.push(`走线宽度 W 必须大于 0 mm（当前值: ${w_mm}）。`);
  }
  if (!Number.isFinite(t_mm) || t_mm <= 0) {
    errors.push(`铜厚 T 必须大于 0 mm（当前值: ${t_mm}）。`);
  }

  if (errors.length > 0) {
    return {
      z0_ohm: Number.NaN,
      erEff: Number.NaN,
      tpd_s_per_mm: Number.NaN,
      velocity_mm_per_s: Number.NaN,
      lnArgument: Number.NaN,
      warnings,
      errors,
    };
  }

  let lnArgument = 0;
  let z0_ohm = 0;
  let erEff = er;

  if (model === 'microstrip') {
    lnArgument = (5.98 * h_mm) / (0.8 * w_mm + t_mm);
    if (lnArgument <= 1) {
      errors.push(
        `微带线几何比例不合理：对数项参数 5.98*H/(0.8*W+T) = ${lnArgument.toFixed(4)} <= 1，导致 Z0 <= 0。`
      );
    }
    erEff = 0.475 * er + 0.67;
    z0_ohm = (87 / Math.sqrt(er + 1.41)) * Math.log(Math.max(lnArgument, 1e-12));
  } else {
    // Symmetric stripline: H is dielectric from trace to one plane, total plane spacing B = 2*H + T
    lnArgument = (1.9 * (2 * h_mm + t_mm)) / (0.8 * w_mm + t_mm);
    if (lnArgument <= 1) {
      errors.push(
        `带状线几何比例不合理：对数项参数 1.9*(2H+T)/(0.8W+T) = ${lnArgument.toFixed(4)} <= 1，导致 Z0 <= 0。`
      );
    }
    erEff = er;
    z0_ohm = (60 / Math.sqrt(er)) * Math.log(Math.max(lnArgument, 1e-12));
  }

  if (errors.length > 0 || !Number.isFinite(z0_ohm) || z0_ohm <= 0) {
    if (errors.length === 0) {
      errors.push(`计算得到非正特性阻抗 Z0 = ${z0_ohm.toFixed(2)} Ω。`);
    }
    return {
      z0_ohm: Number.NaN,
      erEff,
      tpd_s_per_mm: Number.NaN,
      velocity_mm_per_s: Number.NaN,
      lnArgument,
      warnings,
      errors,
    };
  }

  if (z0_ohm < 10 || z0_ohm > 200) {
    warnings.push(
      `特性阻抗 Z0 = ${z0_ohm.toFixed(2)} Ω 超出经验公式常规适用区间 [10 Ω, 200 Ω]，请核对叠层几何比例。`
    );
  }

  if (model === 'microstrip') {
    const whRatio = w_mm / h_mm;
    if (whRatio < 0.1 || whRatio > 3.5) {
      warnings.push(
        `微带线宽高比 W/H = ${whRatio.toFixed(2)} 超出常规范围 [0.1, 3.5]，经典 IPC-2141 估算误差可能增大。`
      );
    }
  }

  const tpd_s_per_mm = Math.sqrt(erEff) / C_MM_PER_S;
  const velocity_mm_per_s = C_MM_PER_S / Math.sqrt(erEff);

  return {
    z0_ohm,
    erEff,
    tpd_s_per_mm,
    velocity_mm_per_s,
    lnArgument,
    warnings,
    errors,
  };
}
