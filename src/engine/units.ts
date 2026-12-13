/**
 * Pure unit conversion helpers.
 * Internal SI-derived standard units:
 *   length: mm
 *   time: s
 *   voltage: V
 *   current: A
 *   resistance: ohm
 *   capacitance: F
 *   frequency: Hz
 */

export const MM_PER_MIL = 0.0254;
export const MM_PER_OZ_COPPER = 0.0348;
export const MM_PER_INCH = 25.4;
export const C_MM_PER_S = 299792458e3;

export function milToMm(mil: number): number {
  return mil * MM_PER_MIL;
}

export function mmToMil(mm: number): number {
  return mm / MM_PER_MIL;
}

export function ozToMm(oz: number): number {
  return oz * MM_PER_OZ_COPPER;
}

export function mmToOz(mm: number): number {
  return mm / MM_PER_OZ_COPPER;
}

export function umToMm(um: number): number {
  return um * 1e-3;
}

export function mmToUm(mm: number): number {
  return mm * 1e3;
}

export function inchToMm(inch: number): number {
  return inch * MM_PER_INCH;
}

export function mmToInch(mm: number): number {
  return mm / MM_PER_INCH;
}

export function nsToS(ns: number): number {
  return ns * 1e-9;
}

export function sToNs(s: number): number {
  return s * 1e9;
}

export function psToS(ps: number): number {
  return ps * 1e-12;
}

export function sToPs(s: number): number {
  return s * 1e12;
}

export function pfToF(pf: number): number {
  return pf * 1e-12;
}

export function fToPf(f: number): number {
  return f * 1e12;
}
