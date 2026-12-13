import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Lock, RotateCcw, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import type { SimulationResult, TopologyIR } from '../engine/types';
import { sToNs, sToPs } from '../engine/units';
import { generateSIInsights } from '../utils/siInsights';
import { detectCoincidentChannels } from '../utils/waveformAnalysis';

export interface GhostSnapshot {
  result: SimulationResult;
  label: string;
  capturedAt: string;
}

interface RightAnalysisPanelProps {
  topology: TopologyIR;
  result: SimulationResult | null;
  isStale: boolean;
  isDark: boolean;
  nodeColorMap: Record<string, string>;
  ghost: GhostSnapshot | null;
  onLockGhost: () => void;
  onClearGhost: () => void;
}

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

function fmtMetricNum(v: number | null | undefined, decimals: number): string | null {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  return v.toFixed(decimals);
}

export function RightAnalysisPanel({
  topology,
  result,
  isStale,
  isDark,
  nodeColorMap,
  ghost,
  onLockGhost,
  onClearGhost,
}: RightAnalysisPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const rxNodes = useMemo(
    () => topology.nodes.filter((n) => n.type === 'receiver'),
    [topology.nodes]
  );

  const [activeRxId, setActiveRxId] = useState<string>('RX1');
  const [visibleChannels, setVisibleChannels] = useState<Record<string, boolean>>({});
  const [showVs, setShowVs] = useState<boolean>(false);
  const [showGhost, setShowGhost] = useState<boolean>(true);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 520, height: 285 });
  const [dpr, setDpr] = useState<number>(() =>
    typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  );
  const [hoverState, setHoverState] = useState<{
    time_s: number;
    x: number;
    y: number;
  } | null>(null);
  const [timeWindow, setTimeWindow] = useState<[number, number] | null>(null);

  // Ensure activeRxId stays valid when switching presets
  useEffect(() => {
    if (rxNodes.length > 0 && !rxNodes.some((n) => n.id === activeRxId)) {
      setActiveRxId(rxNodes[0].id);
    }
  }, [rxNodes, activeRxId]);

  // Reset zoom window when simulation total duration changes materially
  const tSimMax_s = result ? result.time_s[result.time_s.length - 1] ?? 1e-9 : 1e-9;
  useEffect(() => {
    setTimeWindow(null);
    setHoverState(null);
  }, [tSimMax_s]);

  const effectiveWindow = useMemo<[number, number]>(() => {
    if (!timeWindow) return [0, tSimMax_s];
    const start = Math.max(0, Math.min(tSimMax_s * 0.98, timeWindow[0]));
    const end = Math.min(tSimMax_s, Math.max(start + tSimMax_s * 0.02, timeWindow[1]));
    return [start, end];
  }, [timeWindow, tSimMax_s]);

  const channelNodes = useMemo(
    () => topology.nodes.filter((n) => n.type === 'driver' || n.type === 'receiver'),
    [topology.nodes]
  );

  const visibleNodes = useMemo(
    () => channelNodes.filter((n) => visibleChannels[n.id] !== false),
    [channelNodes, visibleChannels]
  );

  const isChannelVisible = (id: string) => visibleChannels[id] !== false;

  // Detect coincident curves (< 1 mV max difference across waveform)
  const coincidence = useMemo(() => {
    if (!result) {
      return detectCoincidentChannels([]);
    }
    const series = visibleNodes
      .map((n) => ({ id: n.id, values: result.nodeVoltages_V[n.id] ?? [] }))
      .filter((s) => s.values.length > 0);
    return detectCoincidentChannels(series, 1e-3);
  }, [result, visibleNodes]);

  // Responsive HiDPI Canvas sizing via ResizeObserver + requestAnimationFrame debounce
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let rafId: number | null = null;
    const syncSizeAndDpr = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0) {
        const nextW = Math.floor(rect.width);
        const nextH = Math.max(240, Math.min(285, Math.floor(rect.width * 0.49)));
        setSize((prev) =>
          prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }
        );
      }
      const nextDpr = window.devicePixelRatio || 1;
      setDpr((prev) => (prev === nextDpr ? prev : nextDpr));
    };

    const scheduleUpdate = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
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
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      observer.disconnect();
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, []);

  // Layout bounds for Canvas (auto-range includes visible real traces, visible Ghost traces, and Vs)
  const plotLayout = useMemo(() => {
    const pad = { top: 20, right: 16, bottom: 32, left: 48 };
    const plotW = Math.max(80, size.width - pad.left - pad.right);
    const plotH = Math.max(80, size.height - pad.top - pad.bottom);

    let minV = Infinity;
    let maxV = -Infinity;

    const scanArray = (arr: number[] | undefined) => {
      if (!arr) return;
      for (let i = 0; i < arr.length; i++) {
        const v = arr[i];
        if (!Number.isFinite(v)) continue;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    };

    if (result) {
      for (const node of visibleNodes) {
        scanArray(result.nodeVoltages_V[node.id]);
      }
      if (showVs) {
        scanArray(result.vs_V);
      }
    }

    if (showGhost && ghost) {
      for (const node of visibleNodes) {
        scanArray(ghost.result.nodeVoltages_V[node.id]);
      }
      if (showVs) {
        scanArray(ghost.result.vs_V);
      }
    }

    let rawMin = 0;
    let rawMax = topology.driver.vHigh * 1.15;
    if (Number.isFinite(minV) && Number.isFinite(maxV) && maxV >= minV) {
      rawMin = Math.min(0, minV);
      rawMax = maxV > rawMin ? maxV : Math.max(0.5, topology.driver.vHigh);
    }

    const span = Math.max(0.5, rawMax - rawMin);
    const yMin = rawMin < -0.02 ? rawMin - span * 0.1 : -Math.max(0.15, span * 0.1);
    const yMax = rawMax + Math.max(0.15, span * 0.12);

    return {
      pad,
      plotW,
      plotH,
      yMin,
      yMax,
      tStart_s: effectiveWindow[0],
      tEnd_s: effectiveWindow[1],
    };
  }, [size, result, ghost, showGhost, showVs, visibleNodes, effectiveWindow, topology.driver.vHigh]);

  // Attach non-passive wheel zoom listener
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !result) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const { pad, plotW, tStart_s, tEnd_s } = plotLayout;
      const frac = Math.min(1, Math.max(0, (x - pad.left) / plotW));
      const pivot = tStart_s + frac * (tEnd_s - tStart_s);
      const scale = e.deltaY < 0 ? 0.78 : 1.28;
      const newSpan = Math.min(tSimMax_s, Math.max(tSimMax_s * 0.03, (tEnd_s - tStart_s) * scale));
      let nextStart = pivot - frac * newSpan;
      let nextEnd = nextStart + newSpan;
      if (nextStart < 0) {
        nextStart = 0;
        nextEnd = newSpan;
      }
      if (nextEnd > tSimMax_s) {
        nextEnd = tSimMax_s;
        nextStart = Math.max(0, tSimMax_s - newSpan);
      }
      setTimeWindow(nextEnd - nextStart >= tSimMax_s * 0.995 ? null : [nextStart, nextEnd]);
    };

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleWheel);
  }, [result, plotLayout, tSimMax_s]);

  // Draw HiDPI Canvas Oscilloscope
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

    const { pad, plotW, plotH, yMin, yMax, tStart_s, tEnd_s } = plotLayout;
    const tSpan_s = Math.max(1e-15, tEnd_s - tStart_s);

    // Theme-aware colors
    const plotBg = isDark ? '#070B14' : '#FFFFFF';
    const gridColor = isDark ? '#162033' : '#E2E8F0';
    const zeroLineColor = isDark ? '#334155' : '#94A3B8';
    const borderColor = isDark ? '#1E293B' : '#CBD5E1';
    const textColor = isDark ? '#94A3B8' : '#475569';
    const ghostColor = isDark ? 'rgba(148, 163, 184, 0.55)' : 'rgba(100, 116, 139, 0.55)';
    const peakAnnotColor = isDark ? '#F8FAFC' : '#0F172A';

    ctx.fillStyle = plotBg;
    ctx.fillRect(pad.left, pad.top, plotW, plotH);

    // Y gridlines
    const yStep = niceStep(yMax - yMin, 5);
    const yTickStart = Math.ceil(yMin / yStep) * yStep;
    ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Cascadia Mono", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    if (Number.isFinite(yStep) && yStep > 0 && Number.isFinite(yTickStart)) {
      let yGuard = 0;
      for (let yVal = yTickStart; yVal <= yMax + 1e-9 && yGuard < 100; yVal += yStep, yGuard++) {
        const py = pad.top + ((yMax - yVal) / (yMax - yMin)) * plotH;
        const isZero = Math.abs(yVal) < 1e-6;
        ctx.strokeStyle = isZero ? zeroLineColor : gridColor;
        ctx.lineWidth = isZero ? 1.1 : 1;
        ctx.beginPath();
        ctx.moveTo(pad.left, py);
        ctx.lineTo(pad.left + plotW, py);
        ctx.stroke();

        ctx.fillStyle = textColor;
        ctx.fillText(`${yVal.toFixed(yStep < 0.5 ? 1 : 0)}`, pad.left - 7, py);
      }
    }

    // X gridlines (in ns)
    const tStartNs = sToNs(tStart_s);
    const tEndNs = sToNs(tEnd_s);
    const xStepNs = niceStep(tEndNs - tStartNs, 6);
    const xTickStart = Math.ceil(tStartNs / xStepNs) * xStepNs;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    if (Number.isFinite(xStepNs) && xStepNs > 0 && Number.isFinite(xTickStart) && tEndNs > tStartNs) {
      let xGuard = 0;
      for (let tNs = xTickStart; tNs <= tEndNs + 1e-9 && xGuard < 100; tNs += xStepNs, xGuard++) {
        const px = pad.left + ((tNs - tStartNs) / (tEndNs - tStartNs)) * plotW;
        ctx.strokeStyle = gridColor;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, pad.top);
        ctx.lineTo(px, pad.top + plotH);
        ctx.stroke();

        ctx.fillStyle = textColor;
        ctx.fillText(`${tNs.toFixed(xStepNs < 0.2 ? 2 : 1)}`, px, pad.top + plotH + 6);
      }
    }

    ctx.fillStyle = textColor;
    ctx.textAlign = 'right';
    ctx.fillText('ns', pad.left + plotW, pad.top + plotH + 17);

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.strokeRect(pad.left, pad.top, plotW, plotH);

    if (!result && !(showGhost && ghost)) return;

    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.left, pad.top, plotW, plotH);
    ctx.clip();

    const drawSeries = (
      times: number[],
      values: number[],
      dtStep_s: number,
      stroke: string,
      width: number,
      dashArray: number[] = [],
      dashOffset = 0
    ) => {
      if (times.length === 0 || values.length === 0) return;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.setLineDash(dashArray);
      ctx.lineDashOffset = dashOffset;
      ctx.beginPath();

      let started = false;
      const stride = times.length > plotW * 2.5 ? Math.floor(times.length / (plotW * 2)) : 1;
      for (let i = 0; i < times.length; i += stride) {
        const t = times[i];
        if (t < tStart_s - dtStep_s * stride || t > tEnd_s + dtStep_s * stride) continue;
        const v = values[i];
        if (!Number.isFinite(v)) continue;
        const px = pad.left + ((t - tStart_s) / tSpan_s) * plotW;
        const py = pad.top + ((yMax - v) / (yMax - yMin)) * plotH;
        if (!started) {
          ctx.moveTo(px, py);
          started = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
    };

    // Draw Ghost Trace first (underneath)
    if (showGhost && ghost) {
      for (const node of visibleNodes) {
        const ghostVals = ghost.result.nodeVoltages_V[node.id];
        if (ghostVals) {
          drawSeries(
            ghost.result.time_s,
            ghostVals,
            ghost.result.dt_s,
            ghostColor,
            1.5,
            [5, 4],
            0
          );
        }
      }
    }

    if (result) {
      // Optional Vs(t)
      if (showVs) {
        drawSeries(
          result.time_s,
          result.vs_V,
          result.dt_s,
          isDark ? '#64748B' : '#94A3B8',
          1.25,
          [4, 4],
          0
        );
      }

      // Draw real TX & RX traces (coincident overlays automatically use crisp long dashes so all colors show)
      visibleNodes.forEach((node) => {
        const vals = result.nodeVoltages_V[node.id];
        if (!vals) return;
        const dashStyle = coincidence.overlayStyles[node.id];
        const isDriver = node.type === 'driver';
        const strokeWidth = dashStyle?.isDashed ? 2.25 : isDriver ? 2.0 : 2.35;
        drawSeries(
          result.time_s,
          vals,
          result.dt_s,
          nodeColorMap[node.id] ?? '#22D3EE',
          strokeWidth,
          dashStyle?.isDashed ? dashStyle.dashArray : [],
          dashStyle?.isDashed ? dashStyle.dashOffset : 0
        );
      });

      // Peak annotation for active RX
      const activeVals = result.nodeVoltages_V[activeRxId];
      const activeMetric = result.metrics[activeRxId];
      if (activeVals && activeMetric && isChannelVisible(activeRxId)) {
        let peakIdx = 0;
        for (let i = 1; i < activeVals.length; i++) {
          if (activeVals[i] > activeVals[peakIdx]) peakIdx = i;
        }
        const tPeak = result.time_s[peakIdx];
        const vPeak = activeVals[peakIdx];
        if (Number.isFinite(vPeak) && tPeak >= tStart_s && tPeak <= tEnd_s && vPeak > 0.1) {
          const px = pad.left + ((tPeak - tStart_s) / tSpan_s) * plotW;
          const py = pad.top + ((yMax - vPeak) / (yMax - yMin)) * plotH;

          ctx.strokeStyle = isDark ? 'rgba(248, 250, 252, 0.35)' : 'rgba(15, 23, 42, 0.3)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(pad.left, py);
          ctx.lineTo(pad.left + plotW, py);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.fillStyle = nodeColorMap[activeRxId] ?? '#10B981';
          ctx.beginPath();
          ctx.arc(px, py, 3.5, 0, Math.PI * 2);
          ctx.fill();

          const overLabel =
            activeMetric.overshootPct !== null &&
            Number.isFinite(activeMetric.overshootPct) &&
            activeMetric.overshootPct > 0.05
              ? ` (+${activeMetric.overshootPct.toFixed(1)}% 过冲)`
              : '';
          const text = `${activeRxId} V_peak = ${vPeak.toFixed(2)}V${overLabel}`;
          ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Cascadia Mono", monospace';
          const textW = ctx.measureText(text).width;
          const tx = Math.min(pad.left + plotW - textW - 8, Math.max(pad.left + 6, px + 6));
          const ty = Math.max(pad.top + 13, py - 10);
          ctx.fillStyle = peakAnnotColor;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(text, tx, ty);
        }
      }

      // Hover crosshair
      if (hoverState !== null && hoverState.time_s >= tStart_s && hoverState.time_s <= tEnd_s) {
        const hx = pad.left + ((hoverState.time_s - tStart_s) / tSpan_s) * plotW;
        ctx.strokeStyle = isDark ? 'rgba(226, 232, 240, 0.55)' : 'rgba(15, 23, 42, 0.45)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, pad.top);
        ctx.lineTo(hx, pad.top + plotH);
        ctx.stroke();
        ctx.setLineDash([]);

        const times = result.time_s;
        let lo = 0;
        let hi = times.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (times[mid] < hoverState.time_s) lo = mid + 1;
          else hi = mid;
        }

        for (const node of visibleNodes) {
          const val = result.nodeVoltages_V[node.id]?.[lo];
          if (val === undefined || !Number.isFinite(val)) continue;
          const hy = pad.top + ((yMax - val) / (yMax - yMin)) * plotH;
          ctx.fillStyle = nodeColorMap[node.id] ?? '#22D3EE';
          ctx.beginPath();
          ctx.arc(hx, hy, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    ctx.restore();
  }, [
    size,
    dpr,
    plotLayout,
    result,
    ghost,
    showGhost,
    showVs,
    visibleNodes,
    visibleChannels,
    nodeColorMap,
    coincidence,
    activeRxId,
    hoverState,
    isDark,
  ]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!result) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const { pad, plotW, tStart_s, tEnd_s } = plotLayout;
    if (x < pad.left || x > pad.left + plotW) {
      setHoverState(null);
      return;
    }
    const frac = (x - pad.left) / plotW;
    setHoverState({
      time_s: tStart_s + frac * (tEnd_s - tStart_s),
      x,
      y,
    });
  };

  const hoverSampleIdx = useMemo(() => {
    if (!result || hoverState === null) return null;
    const times = result.time_s;
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] < hoverState.time_s) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }, [result, hoverState]);

  // Floating tooltip position with automatic edge avoidance
  const tooltipPos = useMemo(() => {
    if (!hoverState || hoverSampleIdx === null || !result) return null;
    const rowCount = visibleNodes.length + (showVs ? 1 : 0);
    const estW = 164;
    const estH = 30 + Math.max(1, rowCount) * 18;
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
  }, [hoverState, hoverSampleIdx, result, visibleNodes.length, showVs, size.width, size.height]);

  const zoomTime = (factor: number) => {
    const [s, e] = effectiveWindow;
    const center = (s + e) / 2;
    const span = Math.min(tSimMax_s, Math.max(tSimMax_s * 0.05, (e - s) * factor));
    let nextS = center - span / 2;
    let nextE = nextS + span;
    if (nextS < 0) {
      nextS = 0;
      nextE = span;
    }
    if (nextE > tSimMax_s) {
      nextE = tSimMax_s;
      nextS = Math.max(0, tSimMax_s - span);
    }
    setTimeWindow(nextE - nextS >= tSimMax_s * 0.995 ? null : [nextS, nextE]);
  };

  const rxMetric = result ? result.metrics[activeRxId] ?? null : null;
  const ghostRxMetric = ghost ? ghost.result.metrics[activeRxId] ?? null : null;

  const overshootPct =
    rxMetric?.overshootPct != null && Number.isFinite(rxMetric.overshootPct)
      ? rxMetric.overshootPct
      : null;
  const overshootLevel =
    overshootPct === null ? 'neutral' : overshootPct > 20 ? 'critical' : overshootPct > 10 ? 'warn' : 'good';

  const undershootPct =
    rxMetric?.undershootPct != null && Number.isFinite(rxMetric.undershootPct)
      ? rxMetric.undershootPct
      : null;
  const undershootLevel =
    undershootPct === null ? 'neutral' : undershootPct > 15 ? 'critical' : undershootPct > 5 ? 'warn' : 'good';

  const trRxNs =
    rxMetric?.riseTime10_90_s != null && Number.isFinite(rxMetric.riseTime10_90_s)
      ? sToNs(rxMetric.riseTime10_90_s)
      : null;
  const trLevel =
    trRxNs === null ? 'neutral' : trRxNs > topology.driver.tr_ns * 2.2 ? 'warn' : 'good';

  const insights = useMemo(
    () => generateSIInsights(topology, result, activeRxId),
    [topology, result, activeRxId]
  );

  return (
    <section
      aria-label="示波器波形与 SI 分析报告"
      className="flex flex-col rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3.5 space-y-3"
    >
      {/* Header + Ghost Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            仿真波形与 SI 分析
          </h2>
          {isStale && (
            <span className="font-mono text-[11px] text-amber-600 dark:text-amber-400">
              (旧波形)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onLockGhost}
            disabled={!result}
            className="inline-flex items-center gap-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <Lock className="h-3 w-3" aria-hidden="true" />
            <span>锁定当前波形为参考线</span>
          </button>

          {ghost && (
            <button
              type="button"
              onClick={onClearGhost}
              aria-label="清除参考线"
              className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2 py-1 text-xs text-slate-500 hover:text-rose-500 cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              <span>清除参考线</span>
            </button>
          )}
        </div>
      </div>

      {/* Oscilloscope Toolbar: Zoom & Channel Checkboxes + Coincidence Badge */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120] px-2 py-1">
          <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums mr-1">
            {sToNs(effectiveWindow[0]).toFixed(2)} – {sToNs(effectiveWindow[1]).toFixed(2)} ns
          </span>
          <button
            type="button"
            onClick={() => zoomTime(0.65)}
            aria-label="放大时间轴"
            title="放大时间轴"
            className="rounded p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => zoomTime(1.5)}
            aria-label="缩小时间轴"
            title="缩小时间轴"
            className="rounded p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setTimeWindow(null)}
            aria-label="复位时间轴"
            title="复位 100%"
            className="rounded p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {channelNodes.map((node) => {
            const checked = isChannelVisible(node.id);
            const color = nodeColorMap[node.id] ?? '#22D3EE';
            const isOverlayDashed = coincidence.overlayStyles[node.id]?.isDashed;
            return (
              <label
                key={node.id}
                className="inline-flex items-center gap-1.5 font-mono text-xs text-slate-700 dark:text-slate-200 cursor-pointer select-none"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setVisibleChannels((prev) => ({ ...prev, [node.id]: !checked }))
                  }
                  className="rounded accent-cyan-500 cursor-pointer"
                />
                {isOverlayDashed ? (
                  <span
                    className="inline-block w-3.5 border-t-2 border-dashed"
                    style={{ borderColor: color }}
                    title="重合虚线叠加通道"
                  />
                ) : (
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: color }}
                  />
                )}
                <span>{node.id}</span>
              </label>
            );
          })}

          <label className="inline-flex items-center gap-1 font-mono text-xs text-slate-500 dark:text-slate-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showVs}
              onChange={() => setShowVs((v) => !v)}
              className="rounded accent-slate-500 cursor-pointer"
            />
            <span>Vs</span>
          </label>

          {ghost && (
            <label className="inline-flex items-center gap-1 font-mono text-xs text-slate-500 dark:text-slate-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showGhost}
                onChange={() => setShowGhost((v) => !v)}
                className="rounded accent-slate-500 cursor-pointer"
              />
              <span>参考线</span>
            </label>
          )}

          {coincidence.summaryLabel && (
            <span
              data-testid="coincident-badge"
              className="inline-flex items-center rounded border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 font-mono text-[10.5px] font-medium text-cyan-700 dark:text-cyan-300"
              title="检测到两条或多条曲线电压全程相差小于 1 mV，已自动切换为实线+长虚线交替显示"
            >
              {coincidence.summaryLabel}
            </span>
          )}
        </div>
      </div>

      {/* Canvas Plot + Edge-Aware Floating Crosshair Tooltip */}
      <div className="space-y-1.5">
        <div
          ref={containerRef}
          className="relative w-full overflow-hidden rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#070B14]"
        >
          <canvas
            ref={canvasRef}
            data-testid="oscilloscope-canvas"
            aria-label="时域信号完整性波形示波器"
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setHoverState(null)}
            style={{ width: size.width, height: size.height }}
            className="block cursor-crosshair"
          />

          {hoverSampleIdx !== null && result && tooltipPos && (
            <div
              data-testid="oscilloscope-tooltip"
              style={{ left: tooltipPos.left, top: tooltipPos.top }}
              className="pointer-events-none absolute z-20 min-w-[152px] max-w-[calc(100%-16px)] rounded border border-slate-300/90 dark:border-slate-700/90 bg-white/95 dark:bg-[#0B1120]/95 px-2.5 py-1.5 font-mono text-[11px] shadow-lg backdrop-blur-xs"
            >
              <div className="mb-1 border-b border-slate-200 dark:border-slate-800 pb-0.5 font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                t = {sToNs(result.time_s[hoverSampleIdx]).toFixed(4)} ns
              </div>
              <div className="space-y-0.5 tabular-nums">
                {visibleNodes.map((n) => {
                  const val = result.nodeVoltages_V[n.id]?.[hoverSampleIdx];
                  const isDashed = coincidence.overlayStyles[n.id]?.isDashed;
                  return (
                    <div
                      key={n.id}
                      className="flex items-center justify-between gap-3"
                    >
                      <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                        {isDashed ? (
                          <span
                            className="inline-block w-2.5 border-t-2 border-dashed"
                            style={{ borderColor: nodeColorMap[n.id] }}
                          />
                        ) : (
                          <span
                            className="inline-block h-2 w-2 rounded-full"
                            style={{ backgroundColor: nodeColorMap[n.id] }}
                          />
                        )}
                        <span>{n.id}</span>
                      </span>
                      <span
                        className="font-semibold"
                        style={{ color: nodeColorMap[n.id] }}
                      >
                        {val !== undefined && Number.isFinite(val) ? `${val.toFixed(4)} V` : '--'}
                      </span>
                    </div>
                  );
                })}
                {showVs && (
                  <div className="flex items-center justify-between gap-3 text-slate-500 dark:text-slate-400">
                    <span>Vs</span>
                    <span>
                      {Number.isFinite(result.vs_V[hoverSampleIdx])
                        ? `${result.vs_V[hoverSampleIdx].toFixed(4)} V`
                        : '--'}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 min-h-5 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
          {hoverSampleIdx !== null && result ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-slate-800 dark:text-slate-200">
              <span>t = {sToNs(result.time_s[hoverSampleIdx]).toFixed(4)} ns</span>
              {visibleNodes.map((n) => {
                const v = result.nodeVoltages_V[n.id]?.[hoverSampleIdx];
                return (
                  <span key={n.id} style={{ color: nodeColorMap[n.id] }}>
                    {n.id}: {v !== undefined && Number.isFinite(v) ? `${v.toFixed(4)}V` : '--'}
                  </span>
                );
              })}
            </div>
          ) : (
            <span>悬停波形区查看十字游标浮窗 · 滚轮缩放时间轴</span>
          )}

          {ghost && (
            <span className="text-slate-500 dark:text-slate-400">
              虚线参考: {ghost.label}
            </span>
          )}
        </div>
      </div>

      {/* RX Selector Tabs for Metrics */}
      {rxNodes.length > 1 && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
            观测接收端指标
          </span>
          <div
            role="tablist"
            aria-label="选择观测 RX 节点"
            className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0B1120] p-0.5"
          >
            {rxNodes.map((rx) => {
              const active = rx.id === activeRxId;
              return (
                <button
                  key={rx.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveRxId(rx.id)}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-mono transition-colors cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-[#1F2937] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: nodeColorMap[rx.id] }}
                  />
                  <span>{rx.id}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 2x2 SI Metrics Cards (NaN / Infinity / pre-edge 0V safe) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {/* Overshoot */}
        <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120] p-3">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>过冲 Overshoot</span>
            {ghostRxMetric?.overshootPct != null &&
              Number.isFinite(ghostRxMetric.overshootPct) &&
              overshootPct !== null && (
                <span className="font-mono text-[11px] text-slate-500">
                  Δ {(overshootPct - ghostRxMetric.overshootPct) >= 0 ? '+' : ''}
                  {(overshootPct - ghostRxMetric.overshootPct).toFixed(1)}%
                </span>
              )}
          </div>
          <div className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-slate-50 tabular-nums">
            {overshootPct !== null ? `${overshootPct.toFixed(1)}%` : '--'}{' '}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
              ({fmtMetricNum(rxMetric?.vMax, 2) !== null ? `${fmtMetricNum(rxMetric?.vMax, 2)} V` : '--'})
            </span>
          </div>
          <div
            className={`mt-1 text-[11px] font-medium ${
              overshootLevel === 'critical'
                ? 'text-rose-600 dark:text-rose-400'
                : overshootLevel === 'warn'
                  ? 'text-amber-600 dark:text-amber-400'
                  : overshootLevel === 'good'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500'
            }`}
          >
            {overshootLevel === 'critical'
              ? '偏高 (>20%) · 存在器件过压风险'
              : overshootLevel === 'warn'
                ? '中等 (10%–20%) · 建议优化阻尼'
                : overshootLevel === 'good'
                  ? '良好 (≤10%)'
                  : rxMetric && !rxMetric.isSettled
                    ? '未达到稳态'
                    : topology.driver.waveformType === 'pulse'
                      ? '单脉冲已回落（无稳态参考）'
                      : '等待稳态参考'}
          </div>
        </div>

        {/* Undershoot */}
        <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120] p-3">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>回沟下冲 Undershoot</span>
            {ghostRxMetric?.undershootPct != null &&
              Number.isFinite(ghostRxMetric.undershootPct) &&
              undershootPct !== null && (
                <span className="font-mono text-[11px] text-slate-500">
                  Δ {(undershootPct - ghostRxMetric.undershootPct) >= 0 ? '+' : ''}
                  {(undershootPct - ghostRxMetric.undershootPct).toFixed(1)}%
                </span>
              )}
          </div>
          <div className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-slate-50 tabular-nums">
            {undershootPct !== null ? `${undershootPct.toFixed(1)}%` : '--'}{' '}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
              (
              {fmtMetricNum(rxMetric?.vMinAfterPeak, 2) !== null
                ? `${fmtMetricNum(rxMetric?.vMinAfterPeak, 2)} V`
                : topology.driver.waveformType === 'pulse'
                  ? 'Pulse 模式'
                  : '--'}
              )
            </span>
          </div>
          <div
            className={`mt-1 text-[11px] font-medium ${
              undershootLevel === 'critical'
                ? 'text-rose-600 dark:text-rose-400'
                : undershootLevel === 'warn'
                  ? 'text-amber-600 dark:text-amber-400'
                  : undershootLevel === 'good'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500'
            }`}
          >
            {undershootLevel === 'critical'
              ? '明显回沟 (>15%) · 噪声容限收窄'
              : undershootLevel === 'warn'
                ? '轻微回沟 (5%–15%)'
                : undershootLevel === 'good'
                  ? '噪声容限充足'
                  : rxMetric && !rxMetric.isSettled
                    ? '未达到稳态'
                    : 'Step 稳态下可评估'}
          </div>
        </div>

        {/* Rise Time 10-90% */}
        <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120] p-3">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>上升时间 (10%–90%)</span>
            {ghostRxMetric?.riseTime10_90_s != null &&
              Number.isFinite(ghostRxMetric.riseTime10_90_s) &&
              trRxNs !== null && (
                <span className="font-mono text-[11px] text-slate-500">
                  Δ {(trRxNs - sToNs(ghostRxMetric.riseTime10_90_s)) >= 0 ? '+' : ''}
                  {(trRxNs - sToNs(ghostRxMetric.riseTime10_90_s)).toFixed(2)} ns
                </span>
              )}
          </div>
          <div className="mt-1 font-mono text-lg font-bold text-slate-900 dark:text-slate-50 tabular-nums">
            {trRxNs !== null
              ? trRxNs < 0.2
                ? `${sToPs(rxMetric!.riseTime10_90_s!).toFixed(1)} ps`
                : `${trRxNs.toFixed(3)} ns`
              : '--'}
          </div>
          <div
            className={`mt-1 text-[11px] font-medium ${
              trLevel === 'warn'
                ? 'text-amber-600 dark:text-amber-400'
                : trLevel === 'good'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-500'
            }`}
          >
            {trLevel === 'warn'
              ? `较激励 Tr (${topology.driver.tr_ns} ns) 明显变缓`
              : trLevel === 'good'
                ? '边沿响应迅速'
                : rxMetric && !rxMetric.isSettled
                  ? '未达到稳态'
                  : '边沿未完整到达'}
          </div>
        </div>

        {/* Steady State & Monotonicity */}
        <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120] p-3">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>稳态电压与单调性</span>
            {rxMetric && (
              <span className="font-mono text-[11px]">
                {rxMetric.isSettled && fmtMetricNum(rxMetric.vSteady, 3) !== null
                  ? `${fmtMetricNum(rxMetric.vSteady, 3)} V`
                  : '未达到稳态'}
              </span>
            )}
          </div>
          <div className="mt-1 font-mono text-base font-bold text-slate-900 dark:text-slate-50">
            {!rxMetric || trRxNs === null
              ? '--'
              : rxMetric.isMonotonic
                ? '单调上升'
                : '非单调 / 台阶'}
          </div>
          <div
            className={`mt-1 text-[11px] font-medium ${
              !rxMetric
                ? 'text-slate-500'
                : !rxMetric.isSettled || !rxMetric.isMonotonic || trRxNs === null
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {!rxMetric
              ? '等待计算'
              : !rxMetric.isSettled
                ? '末段波动 >2% 或未到达（未达到稳态）'
                : trRxNs === null
                  ? '边沿未完整通过 10%–90%'
                  : rxMetric.isMonotonic
                    ? '10%–90% 无回落台阶'
                    : '存在反射台阶或电压回落'}
          </div>
        </div>
      </div>

      <p className="text-[11px] text-slate-500 dark:text-slate-400">
        注：上述指标仅作 1D 工程快速估算参考，不作为芯片数据手册或接口协议合规认证结论。
      </p>

      {/* Bottom Engineering Insights & Model Boundary */}
      <div className="rounded-md border border-amber-500/30 bg-amber-500/8 dark:bg-amber-500/10 p-3 space-y-2">
        <div className="flex items-center justify-between text-xs font-semibold text-amber-800 dark:text-amber-300">
          <span>工程洞察与调优建议</span>
          <span className="font-mono text-[10px] font-normal text-slate-500 dark:text-slate-400">
            基于当前求解结果实时诊断
          </span>
        </div>

        <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-200">
          {insights.map((item, idx) => (
            <li key={idx} className="flex items-start gap-2 leading-relaxed">
              {item.severity === 'good' ? (
                <CheckCircle2
                  className="h-3.5 w-3.5 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
              ) : (
                <AlertTriangle
                  className={`h-3.5 w-3.5 mt-0.5 shrink-0 ${
                    item.severity === 'critical'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                  aria-hidden="true"
                />
              )}
              <span>{item.message}</span>
            </li>
          ))}
        </ul>

        <div className="border-t border-amber-500/20 pt-2 text-[11px] text-slate-500 dark:text-slate-400">
          模型边界：无损 1D Branin 传输线估算；不含串扰、趋肤损耗、过孔寄生及 3D EM 效应。
        </div>
      </div>
    </section>
  );
}
