import { useEffect, useMemo, useRef, useState } from 'react';
import type { SelfTestWaveformCase } from '../engine/selfTests';
import { sToNs, sToPs } from '../engine/units';
import { detectCoincidentChannels } from '../utils/waveformAnalysis';

interface WaveformCanvasProps {
  waveformCase: SelfTestWaveformCase;
}

interface ChannelDef {
  key: string;
  label: string;
  color: string;
  values: number[];
}

const EXTRA_COLORS = ['#A78BFA', '#34D399', '#F472B6'];

function niceStep(range: number, targetTicks: number): number {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const rough = range / Math.max(1, targetTicks);
  const exp = Math.floor(Math.log10(rough));
  const pow = Math.pow(10, exp);
  if (!Number.isFinite(pow) || pow <= 0) return 1;
  const frac = rough / pow;
  let nice = 1;
  if (frac <= 1.5) nice = 1;
  else if (frac <= 3) nice = 2;
  else if (frac <= 7) nice = 5;
  else nice = 10;
  return nice * pow;
}

export function WaveformCanvas({ waveformCase }: WaveformCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 960, height: 360 });
  const [dpr, setDpr] = useState<number>(() =>
    typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  );
  const [hoverState, setHoverState] = useState<{ idx: number; x: number; y: number } | null>(null);
  const [hiddenChannels, setHiddenChannels] = useState<Record<string, boolean>>({});

  const { result, txNodeId, rxNodeId, extraNodeIds } = waveformCase;

  const channels: ChannelDef[] = useMemo(() => {
    const list: ChannelDef[] = [
      {
        key: '__VS__',
        label: 'Vs(t) 激励源',
        color: '#64748B',
        values: result.vs_V,
      },
      {
        key: txNodeId,
        label: `${txNodeId} (驱动端)`,
        color: '#22D3EE',
        values: result.nodeVoltages_V[txNodeId] ?? [],
      },
      {
        key: rxNodeId,
        label: `${rxNodeId} (接收端)`,
        color: '#F59E0B',
        values: result.nodeVoltages_V[rxNodeId] ?? [],
      },
    ];

    if (extraNodeIds) {
      extraNodeIds.forEach((nodeId, idx) => {
        const vals = result.nodeVoltages_V[nodeId];
        if (vals) {
          list.push({
            key: nodeId,
            label: nodeId,
            color: EXTRA_COLORS[idx % EXTRA_COLORS.length],
            values: vals,
          });
        }
      });
    }
    return list;
  }, [result, txNodeId, rxNodeId, extraNodeIds]);

  const visibleNodeChannels = useMemo(
    () => channels.filter((ch) => ch.key !== '__VS__' && !hiddenChannels[ch.key]),
    [channels, hiddenChannels]
  );

  const coincidence = useMemo(
    () =>
      detectCoincidentChannels(
        visibleNodeChannels.map((ch) => ({ id: ch.key, values: ch.values })),
        1e-3
      ),
    [visibleNodeChannels]
  );

  useEffect(() => {
    setHoverState(null);
  }, [waveformCase]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let rafId: number | null = null;
    const syncSizeAndDpr = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0) {
        const nextW = Math.floor(rect.width);
        const nextH = Math.max(300, Math.min(400, Math.floor(rect.width * 0.34)));
        setSize((prev) =>
          prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }
        );
      }
      const nextDpr = window.devicePixelRatio || 1;
      setDpr((prev) => (prev === nextDpr ? prev : nextDpr));
    };

    const scheduleUpdate = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        syncSizeAndDpr();
      });
    };

    syncSizeAndDpr();
    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(el);
    window.addEventListener('resize', scheduleUpdate);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, []);

  const layout = useMemo(() => {
    const pad = { top: 20, right: 24, bottom: 38, left: 62 };
    const plotW = Math.max(100, size.width - pad.left - pad.right);
    const plotH = Math.max(100, size.height - pad.top - pad.bottom);

    const activeChannels = channels.filter((c) => !hiddenChannels[c.key]);
    const scanChannels = activeChannels.length > 0 ? activeChannels : channels;

    let rawMin = 0;
    let rawMax = -Infinity;
    for (const ch of scanChannels) {
      for (let i = 0; i < ch.values.length; i++) {
        const v = ch.values[i];
        if (!Number.isFinite(v)) continue;
        if (v < rawMin) rawMin = v;
        if (v > rawMax) rawMax = v;
      }
    }

    if (!Number.isFinite(rawMax) || rawMax <= rawMin) {
      rawMin = 0;
      rawMax = 3.5;
    }

    const span = Math.max(0.5, rawMax - rawMin);
    const yMin = rawMin < -0.02 ? rawMin - span * 0.1 : -Math.max(0.15, span * 0.1);
    const yMax = rawMax + Math.max(0.15, span * 0.12);

    const tMax_s = result.time_s[result.time_s.length - 1] ?? 1e-9;
    const usePs = tMax_s < 2e-9;

    return { pad, plotW, plotH, yMin, yMax, tMax_s, usePs };
  }, [size, channels, hiddenChannels, result.time_s]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const physW = Math.max(1, Math.round(size.width * dpr));
    const physH = Math.max(1, Math.round(size.height * dpr));
    if (canvas.width !== physW) canvas.width = physW;
    if (canvas.height !== physH) canvas.height = physH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);

    const { pad, plotW, plotH, yMin, yMax, tMax_s, usePs } = layout;

    // Plot background
    ctx.fillStyle = '#070A10';
    ctx.fillRect(pad.left, pad.top, plotW, plotH);

    // Y gridlines & labels
    const yStep = niceStep(yMax - yMin, 6);
    const yTickStart = Math.ceil(yMin / yStep) * yStep;
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Cascadia Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    if (Number.isFinite(yStep) && yStep > 0 && Number.isFinite(yTickStart)) {
      let yGuard = 0;
      for (let yVal = yTickStart; yVal <= yMax + 1e-9 && yGuard < 100; yVal += yStep, yGuard++) {
        const py = pad.top + ((yMax - yVal) / (yMax - yMin)) * plotH;
        const isZero = Math.abs(yVal) < 1e-6;
        ctx.strokeStyle = isZero ? '#334155' : '#161F30';
        ctx.lineWidth = isZero ? 1.2 : 1;
        ctx.beginPath();
        ctx.moveTo(pad.left, py);
        ctx.lineTo(pad.left + plotW, py);
        ctx.stroke();

        ctx.fillStyle = '#94A3B8';
        ctx.fillText(`${yVal.toFixed(yStep < 0.5 ? 2 : 1)}V`, pad.left - 8, py);
      }
    }

    // X gridlines & labels
    const tDisplayMax = usePs ? sToPs(tMax_s) : sToNs(tMax_s);
    const xStep = niceStep(tDisplayMax, 8);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    if (Number.isFinite(xStep) && xStep > 0 && tDisplayMax > 0) {
      let xGuard = 0;
      for (let tVal = 0; tVal <= tDisplayMax + 1e-9 && xGuard < 100; tVal += xStep, xGuard++) {
        const px = pad.left + (tVal / tDisplayMax) * plotW;
        ctx.strokeStyle = '#161F30';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, pad.top);
        ctx.lineTo(px, pad.top + plotH);
        ctx.stroke();

        ctx.fillStyle = '#94A3B8';
        const label = usePs
          ? `${tVal.toFixed(xStep < 10 ? 1 : 0)} ps`
          : `${tVal.toFixed(xStep < 0.5 ? 2 : 1)} ns`;
        ctx.fillText(label, px, pad.top + plotH + 8);
      }
    }

    // Plot border
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, pad.top, plotW, plotH);

    // Clip to plot box for waveforms
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.left, pad.top, plotW, plotH);
    ctx.clip();

    const times = result.time_s;
    const totalPts = times.length;
    const stride = totalPts > plotW * 2 ? Math.floor(totalPts / (plotW * 2)) : 1;

    for (const ch of channels) {
      if (hiddenChannels[ch.key] || ch.values.length === 0) continue;
      ctx.strokeStyle = ch.color;
      if (ch.key === '__VS__') {
        ctx.lineWidth = 1.25;
        ctx.setLineDash([4, 4]);
        ctx.lineDashOffset = 0;
      } else {
        const dashStyle = coincidence.overlayStyles[ch.key];
        ctx.lineWidth = dashStyle?.isDashed ? 2.2 : 2;
        ctx.setLineDash(dashStyle?.isDashed ? dashStyle.dashArray : []);
        ctx.lineDashOffset = dashStyle?.isDashed ? dashStyle.dashOffset : 0;
      }

      ctx.beginPath();
      let started = false;
      for (let i = 0; i < totalPts; i += stride) {
        const v = ch.values[i];
        if (!Number.isFinite(v)) continue;
        const px = pad.left + (times[i] / tMax_s) * plotW;
        const py = pad.top + ((yMax - v) / (yMax - yMin)) * plotH;
        if (!started) {
          ctx.moveTo(px, py);
          started = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      if ((totalPts - 1) % stride !== 0) {
        const last = totalPts - 1;
        const v = ch.values[last];
        if (Number.isFinite(v)) {
          const px = pad.left + (times[last] / tMax_s) * plotW;
          const py = pad.top + ((yMax - v) / (yMax - yMin)) * plotH;
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;

    // Hover crosshair
    if (hoverState !== null && hoverState.idx >= 0 && hoverState.idx < totalPts) {
      const tHover = times[hoverState.idx];
      const hx = pad.left + (tHover / tMax_s) * plotW;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx, pad.top);
      ctx.lineTo(hx, pad.top + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      for (const ch of channels) {
        if (hiddenChannels[ch.key]) continue;
        const val = ch.values[hoverState.idx];
        if (val === undefined || !Number.isFinite(val)) continue;
        const hy = pad.top + ((yMax - val) / (yMax - yMin)) * plotH;
        ctx.fillStyle = ch.color;
        ctx.beginPath();
        ctx.arc(hx, hy, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }, [size, dpr, layout, channels, hiddenChannels, coincidence, result.time_s, hoverState]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const { pad, plotW, tMax_s } = layout;
    if (x < pad.left || x > pad.left + plotW) {
      setHoverState(null);
      return;
    }
    const targetT = ((x - pad.left) / plotW) * tMax_s;
    const times = result.time_s;
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] < targetT) lo = mid + 1;
      else hi = mid;
    }
    setHoverState({ idx: lo, x, y });
  };

  const toggleChannel = (key: string) => {
    setHiddenChannels((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const hoverTimeLabel = useMemo(() => {
    if (hoverState === null || result.time_s[hoverState.idx] === undefined) return null;
    const t = result.time_s[hoverState.idx];
    return layout.usePs ? `${sToPs(t).toFixed(2)} ps` : `${sToNs(t).toFixed(4)} ns`;
  }, [hoverState, result.time_s, layout.usePs]);

  const visibleChannels = useMemo(
    () => channels.filter((ch) => !hiddenChannels[ch.key]),
    [channels, hiddenChannels]
  );

  const tooltipPos = useMemo(() => {
    if (!hoverState) return null;
    const estW = 168;
    const estH = 30 + Math.max(1, visibleChannels.length) * 18;
    const margin = 8;
    const placeLeft = hoverState.x + 14 + estW > size.width - margin;
    const left = placeLeft
      ? Math.max(margin, hoverState.x - estW - 14)
      : Math.min(Math.max(margin, size.width - estW - margin), hoverState.x + 14);
    const top = Math.min(
      Math.max(margin, size.height - estH - margin),
      Math.max(margin, hoverState.y - 12)
    );
    return { left, top };
  }, [hoverState, visibleChannels.length, size.width, size.height]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {channels.map((ch) => {
            const isHidden = !!hiddenChannels[ch.key];
            const isDashedOverlay = coincidence.overlayStyles[ch.key]?.isDashed;
            return (
              <button
                key={ch.key}
                type="button"
                onClick={() => toggleChannel(ch.key)}
                className={`inline-flex items-center gap-2 rounded border px-2.5 py-1 text-xs font-mono transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isHidden
                    ? 'border-slate-800 bg-slate-900/40 text-slate-500'
                    : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-600'
                }`}
              >
                {isDashedOverlay && !isHidden ? (
                  <span
                    className="inline-block w-3 border-t-2 border-dashed"
                    style={{ borderColor: ch.color }}
                  />
                ) : (
                  <span
                    className="inline-block h-2 w-3"
                    style={{ backgroundColor: isHidden ? '#475569' : ch.color }}
                  />
                )}
                <span>{ch.label}</span>
              </button>
            );
          })}

          {coincidence.summaryLabel && (
            <span className="inline-flex items-center rounded border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 text-[11px] font-mono text-cyan-300">
              {coincidence.summaryLabel}
            </span>
          )}
        </div>

        <div className="text-xs font-mono text-slate-400 tabular-nums">
          {hoverState !== null ? (
            <span className="inline-flex flex-wrap items-center gap-3 text-slate-200">
              <span>t = {hoverTimeLabel}</span>
              {visibleChannels.map((ch) => (
                <span key={ch.key} style={{ color: ch.color }}>
                  {ch.key === '__VS__' ? 'Vs' : ch.key}: {(ch.values[hoverState.idx] ?? 0).toFixed(4)} V
                </span>
              ))}
            </span>
          ) : (
            <span>移动光标至波形区查看精确时空采样点</span>
          )}
        </div>
      </div>

      <div
        ref={containerRef}
        className="relative w-full overflow-hidden rounded border border-slate-800 bg-[#070A10]"
      >
        <canvas
          ref={canvasRef}
          data-testid="waveform-canvas"
          aria-label={`${waveformCase.label} 时域仿真波形图`}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverState(null)}
          style={{ width: size.width, height: size.height }}
          className="block cursor-crosshair"
        />

        {hoverState !== null && tooltipPos && (
          <div
            style={{ left: tooltipPos.left, top: tooltipPos.top }}
            className="pointer-events-none absolute z-20 min-w-[156px] max-w-[calc(100%-16px)] rounded border border-slate-700 bg-[#0B1120]/95 px-2.5 py-1.5 font-mono text-[11px] text-slate-100 shadow-lg"
          >
            <div className="mb-1 border-b border-slate-800 pb-0.5 font-semibold tabular-nums">
              t = {hoverTimeLabel}
            </div>
            <div className="space-y-0.5 tabular-nums">
              {visibleChannels.map((ch) => {
                const v = ch.values[hoverState.idx];
                return (
                  <div key={ch.key} className="flex items-center justify-between gap-3">
                    <span className="text-slate-300">
                      {ch.key === '__VS__' ? 'Vs' : ch.key}
                    </span>
                    <span className="font-semibold" style={{ color: ch.color }}>
                      {v !== undefined && Number.isFinite(v) ? `${v.toFixed(4)} V` : '--'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
