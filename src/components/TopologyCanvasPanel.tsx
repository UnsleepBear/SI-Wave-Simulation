import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Copy,
  Eraser,
  FilePlus2,
  GitCommitHorizontal,
  MousePointer2,
  PlusSquare,
  RotateCcw,
  Spline,
  Trash2,
} from 'lucide-react';
import { calculateImpedance } from '../engine/impedance';
import type { TopologyIR, TopologyNode, TopologySegment, ValidationResult } from '../engine/types';
import { sToPs } from '../engine/units';
import { PRESET_LABELS, type PresetKind } from '../templates/presets';
import type { FreeDrawCheckResult } from '../utils/freeDrawValidation';
import { formatCleanNumber, roundCleanNumber } from '../utils/format';
import { NumericDraftInput } from './NumericDraftInput';

export type EditorMode = 'preset' | 'freeDraw';
export type FreeDrawTool = 'select' | 'addJunction' | 'addReceiver' | 'wire' | 'delete';

interface TopologyCanvasPanelProps {
  editorMode: EditorMode;
  freeDrawChoicePending: boolean;
  hasSavedFreeDraw: boolean;
  topology: TopologyIR;
  validation: ValidationResult;
  freeDrawCheck: FreeDrawCheckResult;
  presetKind: PresetKind;
  branchCount: number;
  stubLength_mm: number;
  nodeColorMap: Record<string, string>;
  selectedSegmentId: string | null;
  selectedNodeId: string | null;
  onChangeEditorMode: (mode: EditorMode) => void;
  onInitFreeDrawFromPreset: () => void;
  onInitFreeDrawBlank: () => void;
  onResumeSavedFreeDraw: () => void;
  onSelectPreset: (kind: PresetKind, branchCount?: number, stubLength_mm?: number) => void;
  onSelectSegment: (id: string | null) => void;
  onSelectNode: (id: string | null) => void;
  onUpdateSegment: (id: string, patch: Partial<TopologySegment>) => void;
  onUpdateNode: (id: string, patch: Partial<TopologyNode>) => void;
  onMoveNode: (nodeId: string, x: number, y: number) => void;
  onAddNode: (type: 'junction' | 'receiver', x: number, y: number) => void;
  onAddSegment: (fromId: string, toId: string) => { ok: boolean; reason?: string };
  onDeleteSegment: (segId: string) => void;
  onDeleteNode: (nodeId: string) => { ok: boolean; reason?: string };
  onInputValidityChange?: (fieldKey: string, error: string | null) => void;
}

const PRESET_ORDER: PresetKind[] = ['p2p', 'star', 'daisy', 'tbranch'];

export function TopologyCanvasPanel({
  editorMode,
  freeDrawChoicePending,
  hasSavedFreeDraw,
  topology,
  validation,
  freeDrawCheck,
  presetKind,
  branchCount,
  stubLength_mm,
  nodeColorMap,
  selectedSegmentId,
  selectedNodeId,
  onChangeEditorMode,
  onInitFreeDrawFromPreset,
  onInitFreeDrawBlank,
  onResumeSavedFreeDraw,
  onSelectPreset,
  onSelectSegment,
  onSelectNode,
  onUpdateSegment,
  onUpdateNode,
  onMoveNode,
  onAddNode,
  onAddSegment,
  onDeleteSegment,
  onDeleteNode,
  onInputValidityChange,
}: TopologyCanvasPanelProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [activeTool, setActiveTool] = useState<FreeDrawTool>('select');
  const [wireStartNodeId, setWireStartNodeId] = useState<string | null>(null);
  const [cursorSvg, setCursorSvg] = useState<{ x: number; y: number } | null>(null);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const impedance = useMemo(() => calculateImpedance(topology.stackup), [topology.stackup]);
  const nodeMap = useMemo(() => {
    const m = new Map<string, TopologyNode>();
    for (const n of topology.nodes) m.set(n.id, n);
    return m;
  }, [topology.nodes]);

  const segInfoMap = useMemo(() => {
    const m = new Map<string, { z0_ohm: number; td_s: number }>();
    for (const s of validation.segments) {
      m.set(s.id, { z0_ohm: s.z0_ohm, td_s: s.td_s });
    }
    return m;
  }, [validation.segments]);

  const totalLength_mm = useMemo(
    () => topology.segments.reduce((acc, s) => acc + s.length_mm, 0),
    [topology.segments]
  );

  const selectedSegment = useMemo(
    () => topology.segments.find((s) => s.id === selectedSegmentId) ?? null,
    [topology.segments, selectedSegmentId]
  );

  const selectedNode = useMemo(
    () => topology.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [topology.nodes, selectedNodeId]
  );

  const rSource = topology.driver.rOut + topology.driver.rSeries;

  const invalidNodeSet = useMemo(
    () => new Set(freeDrawCheck.invalidNodeIds),
    [freeDrawCheck.invalidNodeIds]
  );
  const invalidSegSet = useMemo(
    () => new Set(freeDrawCheck.invalidSegmentIds),
    [freeDrawCheck.invalidSegmentIds]
  );
  const cycleSegSet = useMemo(
    () => new Set(freeDrawCheck.cycleSegmentIds),
    [freeDrawCheck.cycleSegmentIds]
  );

  // Reset transient wire/drag state on mode/tool changes
  useEffect(() => {
    setWireStartNodeId(null);
    setDraggingNodeId(null);
    setActionFeedback(null);
  }, [editorMode, activeTool]);

  // Delete / Backspace shortcut in Free Draw mode
  useEffect(() => {
    if (editorMode !== 'freeDraw' || freeDrawChoicePending) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const active = document.activeElement;
      if (
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          (active as HTMLElement).isContentEditable)
      ) {
        return;
      }

      if (selectedSegmentId) {
        e.preventDefault();
        onDeleteSegment(selectedSegmentId);
        setActionFeedback(null);
      } else if (selectedNodeId) {
        e.preventDefault();
        const res = onDeleteNode(selectedNodeId);
        if (!res.ok && res.reason) {
          setActionFeedback(res.reason);
        } else {
          setActionFeedback(null);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    editorMode,
    freeDrawChoicePending,
    selectedSegmentId,
    selectedNodeId,
    onDeleteSegment,
    onDeleteNode,
  ]);

  const clientToSvgCoords = (clientX: number, clientY: number): { x: number; y: number } => {
    const svg = svgRef.current;
    if (!svg) return { x: 290, y: 205 };
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return { x: 290, y: 205 };
    const x = ((clientX - rect.left) / rect.width) * 580;
    const y = ((clientY - rect.top) / rect.height) * 410;
    return {
      x: Math.max(36, Math.min(544, x)),
      y: Math.max(40, Math.min(368, y)),
    };
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (editorMode !== 'freeDraw' || freeDrawChoicePending) return;
    const pt = clientToSvgCoords(e.clientX, e.clientY);
    setCursorSvg(pt);
    if (draggingNodeId && activeTool === 'select') {
      onMoveNode(draggingNodeId, pt.x, pt.y);
    }
  };

  const handleSvgPointerUp = () => {
    if (draggingNodeId) {
      setDraggingNodeId(null);
    }
  };

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (editorMode === 'preset') {
      onSelectSegment(null);
      onSelectNode(null);
      return;
    }
    if (freeDrawChoicePending) return;

    const pt = clientToSvgCoords(e.clientX, e.clientY);
    if (activeTool === 'addJunction') {
      onAddNode('junction', pt.x, pt.y);
      setActionFeedback(null);
      return;
    }
    if (activeTool === 'addReceiver') {
      onAddNode('receiver', pt.x, pt.y);
      setActionFeedback(null);
      return;
    }
    if (activeTool === 'wire') {
      setWireStartNodeId(null);
      setActionFeedback(null);
      return;
    }
    onSelectSegment(null);
    onSelectNode(null);
  };

  const handleNodeClickInFreeDraw = (e: React.MouseEvent, node: TopologyNode) => {
    e.stopPropagation();
    if (editorMode === 'preset') {
      if (node.type !== 'driver') {
        onSelectNode(node.id);
        onSelectSegment(null);
      }
      return;
    }
    if (freeDrawChoicePending) return;

    if (activeTool === 'wire') {
      if (!wireStartNodeId) {
        setWireStartNodeId(node.id);
        setActionFeedback(`已选择起点 ${node.id}，请点击目标节点完成连线`);
        onSelectNode(node.id);
        onSelectSegment(null);
      } else {
        const res = onAddSegment(wireStartNodeId, node.id);
        if (!res.ok) {
          setActionFeedback(res.reason ?? '无法创建连线');
          if (wireStartNodeId === node.id) {
            return;
          }
        } else {
          setActionFeedback(null);
          setWireStartNodeId(null);
        }
      }
      return;
    }

    if (activeTool === 'delete') {
      const res = onDeleteNode(node.id);
      if (!res.ok && res.reason) {
        setActionFeedback(res.reason);
      } else {
        setActionFeedback(null);
      }
      return;
    }

    onSelectNode(node.id);
    onSelectSegment(null);
    setActionFeedback(null);
  };

  const handleSegmentClick = (e: React.MouseEvent, seg: TopologySegment) => {
    e.stopPropagation();
    if (editorMode === 'freeDraw' && activeTool === 'delete') {
      onDeleteSegment(seg.id);
      setActionFeedback(null);
      return;
    }
    onSelectSegment(seg.id);
    onSelectNode(null);
    setActionFeedback(null);
  };

  const handleDeleteSelected = () => {
    if (selectedSegmentId) {
      onDeleteSegment(selectedSegmentId);
      setActionFeedback(null);
    } else if (selectedNodeId) {
      const res = onDeleteNode(selectedNodeId);
      if (!res.ok && res.reason) {
        setActionFeedback(res.reason);
      } else {
        setActionFeedback(null);
      }
    }
  };

  const wireStartNode = wireStartNodeId ? nodeMap.get(wireStartNodeId) ?? null : null;

  return (
    <section
      aria-label="PCB 拓扑视图与编辑器"
      className="flex flex-col rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3"
    >
      {/* Header + Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          PCB 拓扑编辑器
        </h2>

        <div
          role="tablist"
          aria-label="拓扑编辑模式"
          className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0B1120] p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={editorMode === 'preset'}
            onClick={() => onChangeEditorMode('preset')}
            className={`rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              editorMode === 'preset'
                ? 'bg-white dark:bg-[#1F2937] text-slate-900 dark:text-cyan-300 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            预设模板
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={editorMode === 'freeDraw'}
            onClick={() => onChangeEditorMode('freeDraw')}
            className={`rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              editorMode === 'freeDraw'
                ? 'bg-white dark:bg-[#1F2937] text-slate-900 dark:text-cyan-300 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            自由绘图
          </button>
        </div>
      </div>

      {/* Preset Controls OR Free Draw Toolbar */}
      {editorMode === 'preset' ? (
        <div className="space-y-2">
          <div
            role="tablist"
            aria-label="预设拓扑类型"
            className="grid grid-cols-4 gap-1 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0B1120] p-1"
          >
            {PRESET_ORDER.map((kind) => {
              const active = presetKind === kind;
              return (
                <button
                  key={kind}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onSelectPreset(kind)}
                  className={`rounded py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-[#1F2937] text-cyan-700 dark:text-cyan-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {PRESET_LABELS[kind]}
                </button>
              );
            })}
          </div>

          {(presetKind === 'star' || presetKind === 'daisy') && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120] px-3 py-2 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-slate-600 dark:text-slate-400">
                  {presetKind === 'star' ? '分支数量' : '接收端数量'}
                </span>
                <div className="inline-flex items-center gap-1">
                  {[2, 3, 4].map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => onSelectPreset(presetKind, cnt, stubLength_mm)}
                      className={`rounded border px-2 py-0.5 font-mono text-xs transition-colors cursor-pointer ${
                        branchCount === cnt
                          ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-slate-400'
                      }`}
                    >
                      {cnt}
                    </button>
                  ))}
                </div>
              </div>

              {presetKind === 'daisy' && (
                <div className="flex items-center gap-2">
                  <label htmlFor="input-stub-len" className="text-slate-600 dark:text-slate-400">
                    Stub 支线
                  </label>
                  <NumericDraftInput
                    id="input-stub-len"
                    fieldKey="preset.stubLength_mm"
                    value={stubLength_mm}
                    unit="mm"
                    maxDecimals={2}
                    validate={(n) => (n < 0.1 ? '须 ≥ 0.1 mm' : null)}
                    onCommit={(v) =>
                      onSelectPreset('daisy', branchCount, roundCleanNumber(v, 3))
                    }
                    onValidityChange={onInputValidityChange}
                    containerClassName="flex items-center rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-2 py-0.5"
                    inputClassName="w-12 bg-transparent text-right font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {/* Free Draw Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120] p-1.5">
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => setActiveTool('select')}
                aria-pressed={activeTool === 'select'}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium cursor-pointer whitespace-nowrap ${
                  activeTool === 'select'
                    ? 'bg-white dark:bg-[#1F2937] text-cyan-700 dark:text-cyan-300 shadow-xs border border-cyan-500/40'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                <MousePointer2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>选择/拖拽</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTool('addJunction')}
                aria-pressed={activeTool === 'addJunction'}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium cursor-pointer whitespace-nowrap ${
                  activeTool === 'addJunction'
                    ? 'bg-white dark:bg-[#1F2937] text-cyan-700 dark:text-cyan-300 shadow-xs border border-cyan-500/40'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                <GitCommitHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                <span>+ 分支 J</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTool('addReceiver')}
                aria-pressed={activeTool === 'addReceiver'}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium cursor-pointer whitespace-nowrap ${
                  activeTool === 'addReceiver'
                    ? 'bg-white dark:bg-[#1F2937] text-cyan-700 dark:text-cyan-300 shadow-xs border border-cyan-500/40'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                <PlusSquare className="h-3.5 w-3.5" aria-hidden="true" />
                <span>+ 接收 RX</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTool('wire')}
                aria-pressed={activeTool === 'wire'}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium cursor-pointer whitespace-nowrap ${
                  activeTool === 'wire'
                    ? 'bg-white dark:bg-[#1F2937] text-cyan-700 dark:text-cyan-300 shadow-xs border border-cyan-500/40'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                <Spline className="h-3.5 w-3.5" aria-hidden="true" />
                <span>连线</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTool('delete')}
                aria-pressed={activeTool === 'delete'}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium cursor-pointer whitespace-nowrap ${
                  activeTool === 'delete'
                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/40'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                <span>点删</span>
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleDeleteSelected}
                disabled={!selectedSegmentId && (!selectedNodeId || selectedNode?.type === 'driver')}
                title="删除选中项 (Delete / Backspace)"
                className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                <span>删除选中</span>
              </button>

              <button
                type="button"
                onClick={onInitFreeDrawFromPreset}
                title="从当前预设重新复制"
                className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:border-cyan-500/50 cursor-pointer whitespace-nowrap"
              >
                <Copy className="h-3 w-3" aria-hidden="true" />
                <span>复制预设</span>
              </button>

              <button
                type="button"
                onClick={onInitFreeDrawBlank}
                title="新建空白画布（仅含 1 个 TX）"
                className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs text-slate-600 dark:text-slate-300 hover:border-cyan-500/50 cursor-pointer whitespace-nowrap"
              >
                <FilePlus2 className="h-3 w-3" aria-hidden="true" />
                <span>空白画布</span>
              </button>
            </div>
          </div>

          {/* Pre-Simulation Validation / Loop Boundary / Feedback Banners */}
          {freeDrawCheck.errors.length > 0 && (
            <div
              role="alert"
              data-testid="freedraw-validation-errors"
              className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-800 dark:text-rose-200 space-y-1"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                <span>拓扑校验未通过（已阻止运行仿真）：</span>
              </div>
              <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                {freeDrawCheck.errors.map((err, idx) => (
                  <li key={idx}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {freeDrawCheck.errors.length === 0 && freeDrawCheck.warnings.length > 0 && (
            <div
              data-testid="freedraw-validation-warnings"
              className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300 space-y-0.5"
            >
              {freeDrawCheck.warnings.map((w, idx) => (
                <p key={idx}>{w}</p>
              ))}
            </div>
          )}

        </div>
      )}

      {/* Dot-Grid SVG Topology Canvas */}
      <div className="relative overflow-hidden rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#080D1A]">
        {/* Top Metrics Overlay Ribbon */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/80 dark:bg-[#0D1322]/90 px-3 py-1.5 text-[11px] font-mono text-slate-600 dark:text-slate-300">
          <span>
            {editorMode === 'preset' ? `预设: ${PRESET_LABELS[presetKind]}` : '模式: 自由绘图'} · 总线长{' '}
            {totalLength_mm.toFixed(1)} mm
          </span>
          <span>
            最长路径延时:{' '}
            {Number.isFinite(validation.tPathMax_s) && validation.tPathMax_s > 0
              ? `${sToPs(validation.tPathMax_s).toFixed(1)} ps`
              : '—'}{' '}
            · 层叠 Z0:{' '}
            {Number.isFinite(impedance.z0_ohm) ? `${impedance.z0_ohm.toFixed(1)} Ω` : '—'}
          </span>
        </div>

        <svg
          ref={svgRef}
          viewBox="0 0 580 410"
          data-testid="topology-svg"
          role="img"
          aria-label="PCB 传输线拓扑画板"
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerUp}
          onPointerLeave={handleSvgPointerUp}
          onClick={handleSvgClick}
          className={`w-full h-[360px] select-none block ${
            editorMode === 'freeDraw' && !freeDrawChoicePending
              ? activeTool === 'addJunction' || activeTool === 'addReceiver'
                ? 'cursor-crosshair'
                : activeTool === 'wire'
                  ? 'cursor-cell'
                  : activeTool === 'delete'
                    ? 'cursor-not-allowed'
                    : 'cursor-default'
              : 'cursor-default'
          }`}
        >
          <defs>
            <pattern id="wave-dot-grid" width="20" height="20" patternUnits="userSpaceOnUse">
              <circle
                cx="2"
                cy="2"
                r="1"
                className="fill-slate-300 dark:fill-slate-700/70"
              />
            </pattern>
          </defs>

          <rect width="580" height="410" fill="url(#wave-dot-grid)" />

          {/* Live Wire Rubber-Band Preview */}
          {editorMode === 'freeDraw' && activeTool === 'wire' && wireStartNode && cursorSvg && (
            <line
              x1={wireStartNode.x}
              y1={wireStartNode.y}
              x2={cursorSvg.x}
              y2={cursorSvg.y}
              stroke="#06B6D4"
              strokeWidth="2"
              strokeDasharray="5 4"
            />
          )}

          {/* Transmission Line Segments */}
          {topology.segments.map((seg) => {
            const fromNode = nodeMap.get(seg.from);
            const toNode = nodeMap.get(seg.to);
            if (!fromNode || !toNode) return null;

            const info = segInfoMap.get(seg.id);
            const effectiveZ0 = seg.z0Override ?? impedance.z0_ohm;
            const tdPs =
              info && Number.isFinite(info.td_s)
                ? sToPs(info.td_s)
                : Number.isFinite(impedance.tpd_s_per_mm)
                  ? sToPs(seg.length_mm * impedance.tpd_s_per_mm)
                  : NaN;

            const isSelected = selectedSegmentId === seg.id;
            const isInvalid = invalidSegSet.has(seg.id);
            const isCycle = cycleSegSet.has(seg.id);

            let d = '';
            let labelX = (fromNode.x + toNode.x) / 2;
            let labelY = (fromNode.y + toNode.y) / 2 - 12;
            let lenLabelY = (fromNode.y + toNode.y) / 2 + 15;
            const isVertical = editorMode === 'preset' && Math.abs(fromNode.x - toNode.x) < 2;

            if (editorMode === 'freeDraw') {
              // Direct clean lines in Free Draw for arbitrary dragged node placements
              d = `M ${fromNode.x} ${fromNode.y} L ${toNode.x} ${toNode.y}`;
            } else if (Math.abs(fromNode.x - toNode.x) < 2 || Math.abs(fromNode.y - toNode.y) < 2) {
              d = `M ${fromNode.x} ${fromNode.y} L ${toNode.x} ${toNode.y}`;
              if (Math.abs(fromNode.x - toNode.x) < 2) {
                labelX = fromNode.x + 12;
                labelY = (fromNode.y + toNode.y) / 2 - 4;
                lenLabelY = (fromNode.y + toNode.y) / 2 + 10;
              }
            } else if (presetKind === 'tbranch') {
              d = `M ${fromNode.x} ${fromNode.y} L ${toNode.x} ${fromNode.y} L ${toNode.x} ${toNode.y}`;
              labelX = (fromNode.x + toNode.x) / 2;
              labelY = fromNode.y - 12;
              lenLabelY = fromNode.y + 15;
            } else {
              d = `M ${fromNode.x} ${fromNode.y} L ${fromNode.x} ${toNode.y} L ${toNode.x} ${toNode.y}`;
              labelX = (fromNode.x + toNode.x) / 2;
              labelY = toNode.y - 14;
              lenLabelY = toNode.y + 15;
            }

            return (
              <g
                key={seg.id}
                onClick={(e) => handleSegmentClick(e, seg)}
                className="cursor-pointer group"
              >
                <path d={d} fill="none" stroke="transparent" strokeWidth={18} />

                <path
                  d={d}
                  fill="none"
                  strokeWidth={isSelected ? 3.5 : 2.25}
                  strokeDasharray={isCycle && !isSelected ? '6 3' : undefined}
                  className={
                    isInvalid
                      ? 'stroke-rose-500'
                      : isSelected
                        ? 'stroke-cyan-500 dark:stroke-cyan-400'
                        : isCycle
                          ? 'stroke-amber-500 dark:stroke-amber-400'
                          : 'stroke-slate-400 dark:stroke-slate-500 group-hover:stroke-cyan-500 dark:group-hover:stroke-cyan-400'
                  }
                />

                <text
                  x={labelX}
                  y={labelY}
                  textAnchor={isVertical ? 'start' : 'middle'}
                  className={`text-[10px] font-mono font-semibold ${
                    isSelected
                      ? 'fill-cyan-700 dark:fill-cyan-300'
                      : 'fill-slate-700 dark:fill-slate-200'
                  }`}
                >
                  {seg.id}: {formatCleanNumber(seg.length_mm, 2)}mm
                </text>
                <text
                  x={labelX}
                  y={lenLabelY}
                  textAnchor={isVertical ? 'start' : 'middle'}
                  className="fill-slate-500 dark:fill-slate-400 text-[9.5px] font-mono"
                >
                  ({Number.isFinite(effectiveZ0) ? effectiveZ0.toFixed(1) : '—'}Ω
                  {seg.z0Override ? '*' : ''},{' '}
                  {Number.isFinite(tdPs) ? `${tdPs.toFixed(0)}ps` : '—'})
                </text>
              </g>
            );
          })}

          {/* Nodes */}
          {topology.nodes.map((node) => {
            const color = nodeColorMap[node.id] ?? '#94A3B8';
            const isSelected = selectedNodeId === node.id;
            const isInvalid = invalidNodeSet.has(node.id);
            const isWireOrigin = wireStartNodeId === node.id;
            const canDrag = editorMode === 'freeDraw' && !freeDrawChoicePending && activeTool === 'select';

            const onPointerDownNode = (e: React.PointerEvent) => {
              if (!canDrag) return;
              e.stopPropagation();
              setDraggingNodeId(node.id);
              onSelectNode(node.id);
              onSelectSegment(null);
            };

            if (node.type === 'driver') {
              return (
                <g
                  key={node.id}
                  data-testid={`topo-node-${node.id}`}
                  transform={`translate(${node.x}, ${node.y})`}
                  onPointerDown={onPointerDownNode}
                  onClick={(e) => handleNodeClickInFreeDraw(e, node)}
                  className={canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}
                >
                  {(isSelected || isWireOrigin) && (
                    <circle
                      r="25"
                      fill="none"
                      stroke={isWireOrigin ? '#06B6D4' : '#38BDF8'}
                      strokeWidth="1.5"
                      strokeDasharray="4 3"
                    />
                  )}
                  <circle
                    r="20"
                    className="fill-white dark:fill-[#111827]"
                    stroke={isInvalid ? '#EF4444' : color}
                    strokeWidth="2.5"
                  />
                  <path
                    d="M -9 4 L -3 4 L -3 -5 L 3 -5 L 3 4 L 9 4"
                    fill="none"
                    stroke={color}
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <text
                    x="0"
                    y="35"
                    textAnchor="middle"
                    className="fill-slate-900 dark:fill-slate-100 text-[11px] font-mono font-semibold"
                  >
                    {node.id}: {node.label || 'Driver'}
                  </text>
                  <text
                    x="0"
                    y="48"
                    textAnchor="middle"
                    className="fill-slate-500 dark:fill-slate-400 text-[9.5px] font-mono"
                  >
                    ({formatCleanNumber(topology.driver.vHigh, 2)}V, Rs={rSource.toFixed(0)}Ω)
                  </text>
                </g>
              );
            }

            if (node.type === 'junction') {
              return (
                <g
                  key={node.id}
                  data-testid={`topo-node-${node.id}`}
                  transform={`translate(${node.x}, ${node.y})`}
                  onPointerDown={onPointerDownNode}
                  onClick={(e) => handleNodeClickInFreeDraw(e, node)}
                  className={canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}
                >
                  <circle r="16" fill="transparent" />
                  {(isSelected || isWireOrigin || isInvalid) && (
                    <circle
                      r="13"
                      fill="none"
                      stroke={isInvalid ? '#EF4444' : '#22D3EE'}
                      strokeWidth="1.6"
                      strokeDasharray="3 2"
                    />
                  )}
                  <circle
                    r="8"
                    className="fill-white dark:fill-[#111827] stroke-slate-500 dark:stroke-slate-300"
                    strokeWidth="2"
                  />
                  <circle r="3" className="fill-cyan-600 dark:fill-cyan-400" />
                  <text
                    x={editorMode === 'preset' && presetKind === 'daisy' ? 0 : 14}
                    y={editorMode === 'preset' && presetKind === 'daisy' ? 22 : 4}
                    textAnchor={editorMode === 'preset' && presetKind === 'daisy' ? 'middle' : 'start'}
                    className="fill-slate-700 dark:fill-slate-300 text-[10px] font-mono font-semibold"
                  >
                    {node.id}
                  </text>
                  {isInvalid && (
                    <text
                      x="0"
                      y="-16"
                      textAnchor="middle"
                      className="fill-rose-500 text-[9px] font-mono font-semibold"
                    >
                      孤立
                    </text>
                  )}
                </g>
              );
            }

            // Receiver node
            const termLabel =
              node.rTerm_ohm === null ? 'Open' : `Rt=${formatCleanNumber(node.rTerm_ohm, 2)}Ω`;
            const labelAbove =
              editorMode === 'preset' && (presetKind === 'daisy' || presetKind === 'tbranch');

            return (
              <g
                key={node.id}
                data-testid={`topo-node-${node.id}`}
                transform={`translate(${node.x}, ${node.y})`}
                onPointerDown={onPointerDownNode}
                onClick={(e) => handleNodeClickInFreeDraw(e, node)}
                className={canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}
              >
                {(isInvalid || isWireOrigin) && (
                  <rect
                    x="-23"
                    y="-21"
                    width="46"
                    height="42"
                    rx="6"
                    fill="none"
                    stroke={isInvalid ? '#EF4444' : '#06B6D4'}
                    strokeWidth="1.8"
                    strokeDasharray="4 3"
                  />
                )}
                <rect
                  x="-18"
                  y="-16"
                  width="36"
                  height="32"
                  rx="4"
                  className="fill-white dark:fill-[#111827]"
                  stroke={isInvalid ? '#EF4444' : isSelected ? '#22D3EE' : color}
                  strokeWidth={isSelected ? '2.8' : '2'}
                />
                <polygon
                  points="-6,-7 8,0 -6,7"
                  fill="none"
                  stroke={color}
                  strokeWidth="1.7"
                  strokeLinejoin="round"
                />
                <circle cx="15" cy="-13" r="4.5" fill={color} />

                <text
                  x="0"
                  y={labelAbove ? -26 : 31}
                  textAnchor="middle"
                  className="fill-slate-900 dark:fill-slate-100 text-[11px] font-mono font-semibold"
                >
                  {node.label?.trim() ? `${node.id}: ${node.label.trim()}` : node.id}
                </text>
                <text
                  x="0"
                  y={labelAbove ? -38 : 44}
                  textAnchor="middle"
                  className="fill-slate-500 dark:fill-slate-400 text-[9.5px] font-mono"
                >
                  ({node.cIn_pf.toFixed(1)}pF, {termLabel})
                </text>
                {isInvalid && (
                  <text
                    x="0"
                    y={labelAbove ? -50 : -24}
                    textAnchor="middle"
                    className="fill-rose-500 text-[9px] font-mono font-semibold"
                  >
                    未连接
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {actionFeedback && !freeDrawChoicePending && (
          <div className="pointer-events-none absolute bottom-2.5 left-2.5 right-2.5 z-10 flex justify-center">
            <div className="rounded border border-cyan-500/50 bg-white/95 dark:bg-[#0F172A]/95 px-3 py-1 text-xs font-medium text-cyan-800 dark:text-cyan-200 shadow-md">
              {actionFeedback}
            </div>
          </div>
        )}

        {/* First-time Free Draw Setup Choice Overlay */}
        {editorMode === 'freeDraw' && freeDrawChoicePending && (
          <div
            data-testid="freedraw-choice-overlay"
            className="absolute inset-0 flex items-center justify-center bg-slate-900/75 dark:bg-[#080D1A]/85 p-6 backdrop-blur-xs"
          >
            <div className="w-full max-w-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] p-5 space-y-4 shadow-xl">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  进入自由绘图画布
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  选择初始化方式：保留当前预设拓扑并自由增删连线，或从单个驱动源 TX 起步。
                </p>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  onClick={onInitFreeDrawFromPreset}
                  className="w-full flex items-center justify-center gap-2 rounded-md bg-blue-600 hover:bg-blue-500 dark:bg-cyan-600 dark:hover:bg-cyan-500 px-3 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>从当前预设复制为可编辑画布</span>
                </button>

                <button
                  type="button"
                  onClick={onInitFreeDrawBlank}
                  className="w-full flex items-center justify-center gap-2 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] hover:border-cyan-500/60 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
                >
                  <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>新建空白画布（仅含 1 个 TX）</span>
                </button>

                {hasSavedFreeDraw && (
                  <button
                    type="button"
                    onClick={onResumeSavedFreeDraw}
                    className="w-full flex items-center justify-center gap-2 rounded-md border border-slate-200 dark:border-slate-800 px-3 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <span>继续编辑上次自由画布</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Inline Contextual Property Inspector */}
      <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120] p-3">
        {selectedSegment ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 font-mono">
                线段 {selectedSegment.id}: {selectedSegment.from} → {selectedSegment.to}
              </span>
              <div className="flex items-center gap-2">
                {editorMode === 'freeDraw' && (
                  <button
                    type="button"
                    onClick={() => onDeleteSegment(selectedSegment.id)}
                    className="text-[11px] text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    删除线段
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onSelectSegment(null)}
                  className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  完成
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <label
                  htmlFor="seg-length-input"
                  className="block text-slate-600 dark:text-slate-400"
                >
                  物理长度 (mm)
                </label>
                <NumericDraftInput
                  key={`seg-len-${selectedSegment.id}`}
                  id="seg-length-input"
                  fieldKey={`seg.${selectedSegment.id}.length_mm`}
                  value={selectedSegment.length_mm}
                  unit="mm"
                  maxDecimals={3}
                  validate={(n) => (n < 0.1 ? '须 ≥ 0.1 mm' : null)}
                  onCommit={(v) =>
                    onUpdateSegment(selectedSegment.id, { length_mm: roundCleanNumber(v, 3) })
                  }
                  onValidityChange={onInputValidityChange}
                  containerClassName="flex items-center rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                  inputClassName="w-full bg-transparent font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                  unitClassName="ml-1 font-mono text-slate-500"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-slate-600 dark:text-slate-400">特征阻抗模式</span>
                  {selectedSegment.z0Override != null ? (
                    <button
                      type="button"
                      onClick={() => onUpdateSegment(selectedSegment.id, { z0Override: null })}
                      className="inline-flex items-center gap-1 text-[11px] text-cyan-700 dark:text-cyan-400 hover:underline cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      <span>恢复跟随层叠</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateSegment(selectedSegment.id, {
                          z0Override: Number(
                            (Number.isFinite(impedance.z0_ohm) ? impedance.z0_ohm : 50).toFixed(1)
                          ),
                        })
                      }
                      className="text-[11px] text-cyan-700 dark:text-cyan-400 hover:underline cursor-pointer"
                    >
                      手动覆写 Z0
                    </button>
                  )}
                </div>

                {selectedSegment.z0Override != null ? (
                  <NumericDraftInput
                    key={`seg-z0-${selectedSegment.id}`}
                    ariaLabel="手动覆写 Z0 阻抗"
                    fieldKey={`seg.${selectedSegment.id}.z0Override`}
                    value={selectedSegment.z0Override}
                    unit="Ω"
                    maxDecimals={2}
                    validate={(n) => (n <= 0 ? '须 > 0 Ω' : null)}
                    onCommit={(v) =>
                      onUpdateSegment(selectedSegment.id, { z0Override: roundCleanNumber(v, 2) })
                    }
                    onValidityChange={onInputValidityChange}
                    containerClassName="flex items-center rounded border border-cyan-500/50 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                    inputClassName="w-full bg-transparent font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                    unitClassName="ml-1 font-mono text-slate-500"
                  />
                ) : (
                  <div className="rounded border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0F172A] px-2.5 py-1.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                    跟随层叠 ({Number.isFinite(impedance.z0_ohm) ? `${impedance.z0_ohm.toFixed(1)} Ω` : '--'})
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : selectedNode ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100 font-mono">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: nodeColorMap[selectedNode.id] }}
                />
                <span>节点 {selectedNode.id} 属性</span>
              </span>
              <div className="flex items-center gap-2">
                {editorMode === 'freeDraw' && selectedNode.type !== 'driver' && (
                  <button
                    type="button"
                    onClick={() => {
                      const res = onDeleteNode(selectedNode.id);
                      if (!res.ok && res.reason) setActionFeedback(res.reason);
                    }}
                    className="text-[11px] text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    删除节点
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onSelectNode(null)}
                  className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  完成
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <label htmlFor="node-label-input" className="block text-slate-600 dark:text-slate-400">
                  节点标签 (Label)
                </label>
                <input
                  id="node-label-input"
                  type="text"
                  value={selectedNode.label ?? ''}
                  onChange={(e) => onUpdateNode(selectedNode.id, { label: e.target.value })}
                  className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="node-type-select" className="block text-slate-600 dark:text-slate-400">
                  节点类型
                </label>
                {selectedNode.type === 'driver' ? (
                  <div className="rounded border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0F172A] px-2.5 py-1.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                    Driver (全网唯一 · 初始 0V)
                  </div>
                ) : (
                  <select
                    id="node-type-select"
                    value={selectedNode.type}
                    onChange={(e) =>
                      onUpdateNode(selectedNode.id, {
                        type: e.target.value as 'junction' | 'receiver',
                      })
                    }
                    className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-cyan-500 cursor-pointer"
                  >
                    <option value="junction">分支节点 (Junction)</option>
                    <option value="receiver">接收端 (Receiver)</option>
                  </select>
                )}
              </div>
            </div>

            {selectedNode.type !== 'driver' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="space-y-1">
                  <label
                    htmlFor="rx-cin-input"
                    className="block text-slate-600 dark:text-slate-400"
                  >
                    节点寄生电容 (Cin)
                  </label>
                  <NumericDraftInput
                    key={`node-cin-${selectedNode.id}`}
                    id="rx-cin-input"
                    fieldKey={`node.${selectedNode.id}.cIn_pf`}
                    value={selectedNode.cIn_pf}
                    unit="pF"
                    maxDecimals={2}
                    validate={(n) => (n < 0 ? '不能为负' : null)}
                    onCommit={(v) =>
                      onUpdateNode(selectedNode.id, { cIn_pf: roundCleanNumber(v, 3) })
                    }
                    onValidityChange={onInputValidityChange}
                    containerClassName="flex items-center rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                    inputClassName="w-full bg-transparent font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                    unitClassName="ml-1 font-mono text-slate-500"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-600 dark:text-slate-400">并联端接电阻 (Rterm)</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onUpdateNode(selectedNode.id, { rTerm_ohm: null })}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-mono cursor-pointer ${
                          selectedNode.rTerm_ohm === null
                            ? 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 border border-cyan-500/50'
                            : 'text-slate-500 border border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateNode(selectedNode.id, { rTerm_ohm: 50 })}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-mono cursor-pointer ${
                          selectedNode.rTerm_ohm !== null
                            ? 'bg-cyan-500/20 text-cyan-700 dark:text-cyan-300 border border-cyan-500/50'
                            : 'text-slate-500 border border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        并联 GND
                      </button>
                    </div>
                  </div>

                  {selectedNode.rTerm_ohm !== null ? (
                    <div className="flex items-start gap-1.5">
                      <div className="flex-1">
                        <NumericDraftInput
                          key={`node-rterm-${selectedNode.id}`}
                          ariaLabel="并联端接电阻"
                          fieldKey={`node.${selectedNode.id}.rTerm_ohm`}
                          value={selectedNode.rTerm_ohm}
                          unit="Ω"
                          maxDecimals={3}
                          validate={(n) => (n < 0 ? '不能为负' : null)}
                          onCommit={(v) =>
                            onUpdateNode(selectedNode.id, { rTerm_ohm: roundCleanNumber(v, 3) })
                          }
                          onValidityChange={onInputValidityChange}
                          containerClassName="flex items-center rounded border border-cyan-500/50 bg-white dark:bg-[#111827] px-2.5 py-1.5"
                          inputClassName="w-full bg-transparent font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                          unitClassName="ml-1 font-mono text-slate-500"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => onUpdateNode(selectedNode.id, { rTerm_ohm: 100 })}
                        className="rounded border border-slate-200 dark:border-slate-700 px-2 py-1.5 font-mono text-[11px] text-slate-600 dark:text-slate-300 hover:border-cyan-500/50 cursor-pointer"
                      >
                        100Ω
                      </button>
                    </div>
                  ) : (
                    <div className="rounded border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0F172A] px-2.5 py-1.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                      无端接（高阻开路 Open · 初始 0V）
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {editorMode === 'freeDraw'
              ? '使用上方工具栏添加 Junction / Receiver 并连线；在“选择/拖拽”模式下拖动节点仅调整位置排版，不改变电气长度 length_mm。'
              : '点击上方画板中的任意走线段或 RX 节点，可在此单独编辑物理长度、覆写 Z0、电容 Cin 及并联端接电阻。'}
          </p>
        )}
      </div>
    </section>
  );
}
