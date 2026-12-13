/**
 * Clean floating-point display formatter eliminating JS IEEE-754 tails
 * (e.g. 0.035000000000000003 -> "0.035", 34.800000000000004 -> "34.8").
 */
export function formatCleanNumber(value: number, maxDecimals = 3): string {
  if (!Number.isFinite(value)) return '';
  const rounded = Number(value.toFixed(maxDecimals));
  if (Object.is(rounded, -0)) return '0';
  return rounded.toString();
}

export function roundCleanNumber(value: number, maxDecimals = 4): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Number(value.toFixed(maxDecimals));
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Strict numeric parser that rejects empty strings, trailing garbage (e.g. "12abc"),
 * NaN, and Infinity.
 */
export function parseStrictNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(trimmed)) {
    return null;
  }
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}
