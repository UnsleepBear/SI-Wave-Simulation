export interface ChannelSeries {
  id: string;
  values: number[];
}

export interface ChannelDashStyle {
  isDashed: boolean;
  dashArray: number[];
  dashOffset: number;
}

export interface CoincidenceReport {
  groups: string[][];
  overlayStyles: Record<string, ChannelDashStyle>;
  summaryLabel: string | null;
}

const SOLID_STYLE: ChannelDashStyle = {
  isDashed: false,
  dashArray: [],
  dashOffset: 0,
};

/**
 * Detects channels whose pointwise max voltage difference across the waveform is < threshold_V
 * (default 1 mV = 1e-3 V). For each coincident group, the bottom-most channel remains solid
 * while overlapping channels receive distinct long-dash patterns so all channel colors show.
 */
export function detectCoincidentChannels(
  visibleChannels: ChannelSeries[],
  threshold_V = 1e-3
): CoincidenceReport {
  const overlayStyles: Record<string, ChannelDashStyle> = {};
  for (const ch of visibleChannels) {
    overlayStyles[ch.id] = SOLID_STYLE;
  }

  const n = visibleChannels.length;
  if (n < 2) {
    return { groups: [], overlayStyles, summaryLabel: null };
  }

  const assigned = new Set<string>();
  const groups: string[][] = [];

  for (let i = 0; i < n; i++) {
    const base = visibleChannels[i];
    if (assigned.has(base.id) || base.values.length === 0) continue;

    const group = [base.id];
    for (let j = i + 1; j < n; j++) {
      const other = visibleChannels[j];
      if (assigned.has(other.id) || other.values.length !== base.values.length) continue;

      let coincident = true;
      for (let k = 0; k < base.values.length; k++) {
        if (Math.abs(base.values[k] - other.values[k]) >= threshold_V) {
          coincident = false;
          break;
        }
      }
      if (coincident) {
        group.push(other.id);
      }
    }

    if (group.length >= 2) {
      for (const id of group) assigned.add(id);
      groups.push(group);

      // Base channel (index 0) stays solid; overlapping channels get distinct dash patterns
      if (group.length === 2) {
        overlayStyles[group[1]] = {
          isDashed: true,
          dashArray: [10, 6],
          dashOffset: 0,
        };
      } else {
        const dashLen = 8;
        const cycle = group.length * dashLen;
        for (let m = 1; m < group.length; m++) {
          overlayStyles[group[m]] = {
            isDashed: true,
            dashArray: [dashLen, cycle - dashLen],
            dashOffset: -(m * dashLen),
          };
        }
      }
    }
  }

  const summaryLabel =
    groups.length > 0 ? `重合：${groups.map((g) => g.join(' ≈ ')).join('；')}` : null;

  return { groups, overlayStyles, summaryLabel };
}
