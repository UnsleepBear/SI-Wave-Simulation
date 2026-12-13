import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Download,
  FileSpreadsheet,
  Moon,
  Play,
  ShieldCheck,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { calculateImpedance } from '../engine/impedance';
import { runSimulation } from '../engine/simulator';
import type {
  DriverConfig,
  SimulationConfig,
  SimulationResult,
  StackupConfig,
  TopologyIR,
  TopologyNode,
  TopologySegment,
  ValidationResult,
} from '../engine/types';
import { createPresetTopology, type PresetKind } from '../templates/presets';
import { buildNodeColorMap } from '../utils/colors';
import {
  addFreeDrawNode,
  addFreeDrawSegment,
  cloneTopologyForFreeDraw,
  createBlankFreeDrawTopology,
  deleteFreeDrawNodeCascade,
  deleteFreeDrawSegment,
  moveNodeVisualPosition,
} from '../utils/freeDrawActions';
import { checkFreeDrawTopology } from '../utils/freeDrawValidation';
import {
  buildExportPayload,
  buildSimulationCsv,
  parseAndValidateImportedJson,
  triggerFileDownload,
} from '../utils/io';
import { LeftParamsPanel } from './LeftParamsPanel';
import { RightAnalysisPanel, type GhostSnapshot } from './RightAnalysisPanel';
import { TestRunnerPanel } from './TestRunnerPanel';
import { type EditorMode, TopologyCanvasPanel } from './TopologyCanvasPanel';

export function WaveSIWorkbench() {
  const [isDark, setIsDark] = useState<boolean>(true);
  const [editorMode, setEditorMode] = useState<EditorMode>('preset');
  const [freeDrawChoicePending, setFreeDrawChoicePending] = useState<boolean>(false);
  const [savedFreeDrawTopology, setSavedFreeDrawTopology] = useState<TopologyIR | null>(null);
  const [lastPresetTopology, setLastPresetTopology] = useState<TopologyIR | null>(null);

  const [presetKind, setPresetKind] = useState<PresetKind>('star');
  const [branchCount, setBranchCount] = useState<number>(2);
  const [stubLength_mm, setStubLength_mm] = useState<number>(5);
  const [defaultCin_pf, setDefaultCin_pf] = useState<number>(3.0);

  const [topology, setTopology] = useState<TopologyIR>(() =>
    createPresetTopology({
      kind: 'star',
      branchCount: 2,
      defaultCin_pf: 3.0,
      stubLength_mm: 5,
    })
  );
  const [simConfig, setSimConfig] = useState<SimulationConfig>({});

  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const [autoRun, setAutoRun] = useState<boolean>(true);
  const [windowMult, setWindowMult] = useState<6 | 14 | 24>(14);
  const [isStale, setIsStale] = useState<boolean>(false);
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [simDurationMs, setSimDurationMs] = useState<number>(0);
  const [simError, setSimError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [invalidInputs, setInvalidInputs] = useState<Record<string, string>>({});

  const hasInvalidInput = Object.keys(invalidInputs).length > 0;

  const handleInputValidityChange = useCallback((fieldKey: string, error: string | null) => {
    setInvalidInputs((prev) => {
      if (error === null) {
        if (!(fieldKey in prev)) return prev;
        const next = { ...prev };
        delete next[fieldKey];
        return next;
      }
      if (prev[fieldKey] === error) return prev;
      return { ...prev, [fieldKey]: error };
    });
  }, []);

  const [ghost, setGhost] = useState<GhostSnapshot | null>(null);
  const [showSelfTestModal, setShowSelfTestModal] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const hasInitialRunRef = useRef<boolean>(false);

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [isDark]);

  const computeEffectiveConfig = useCallback(
    (targetTopology: TopologyIR, baseCfg: SimulationConfig, mult: 6 | 14 | 24): SimulationConfig => {
      if (baseCfg.tSim_s !== undefined || mult === 6) {
        return baseCfg;
      }
      const check = checkFreeDrawTopology(targetTopology, baseCfg);
      const val = check.engineValidation;
      if (!check.canSimulate || !val || !Number.isFinite(val.tPathMax_s) || val.tPathMax_s <= 0) {
        return baseCfg;
      }
      const extraPulse =
        targetTopology.driver.waveformType === 'pulse'
          ? (targetTopology.driver.pulseWidth_ns + targetTopology.driver.tf_ns) * 1e-9
          : 0;
      const tSim_s =
        mult * val.tPathMax_s + targetTopology.driver.tr_ns * 1e-9 + extraPulse;
      return { ...baseCfg, tSim_s };
    },
    []
  );

  const effectiveSimConfig = useMemo(
    () => computeEffectiveConfig(topology, simConfig, windowMult),
    [topology, simConfig, windowMult, computeEffectiveConfig]
  );

  const freeDrawCheck = useMemo(
    () => checkFreeDrawTopology(topology, effectiveSimConfig),
    [topology, effectiveSimConfig]
  );

  const validation: ValidationResult = useMemo(() => {
    if (freeDrawCheck.engineValidation) {
      return freeDrawCheck.engineValidation;
    }
    const impedance = calculateImpedance(topology.stackup);
    return {
      valid: false,
      errors: freeDrawCheck.errors,
      warnings: freeDrawCheck.warnings,
      driverNodeId: topology.nodes.find((n) => n.type === 'driver')?.id ?? null,
      tPathMax_s: Number.NaN,
      tdMin_s: Number.NaN,
      recommendedDt_s: Number.NaN,
      dt_s: Number.NaN,
      tSim_s: Number.NaN,
      impedance,
      segments: [],
    };
  }, [freeDrawCheck, topology.stackup, topology.nodes]);

  const nodeColorMap = useMemo(
    () => buildNodeColorMap(topology.nodes, isDark),
    [topology.nodes, isDark]
  );

  const executeSimulation = useCallback(
    (targetTopology: TopologyIR, targetConfig: SimulationConfig) => {
      const check = checkFreeDrawTopology(targetTopology, targetConfig);
      if (!check.canSimulate) {
        setIsStale(true);
        setSimError(check.errors[0] ?? '拓扑校验未通过，无法运行仿真。');
        return;
      }

      const t0 = performance.now();
      try {
        const res = runSimulation(targetTopology, targetConfig);
        setSimDurationMs(performance.now() - t0);
        setResult(res);
        setIsStale(false);
        setSimError(null);
      } catch (err) {
        setSimDurationMs(performance.now() - t0);
        setSimError(err instanceof Error ? err.message : '求解器执行失败');
      }
    },
    []
  );

  // Initial simulation run on mount
  useEffect(() => {
    if (!hasInitialRunRef.current) {
      hasInitialRunRef.current = true;
      executeSimulation(topology, effectiveSimConfig);
    }
  }, [executeSimulation, topology, effectiveSimConfig]);

  // Trigger simulation or mark stale whenever topology/config changes
  const scheduleOrMarkStale = useCallback(
    (nextTopo: TopologyIR, nextCfg: SimulationConfig, mult: 6 | 14 | 24 = windowMult) => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      const resolvedCfg = computeEffectiveConfig(nextTopo, nextCfg, mult);
      const check = checkFreeDrawTopology(nextTopo, resolvedCfg);
      if (!check.canSimulate) {
        setIsStale(true);
        setSimError(check.errors[0] ?? '拓扑校验未通过，无法运行仿真。');
        return;
      }

      setSimError(null);
      if (autoRun) {
        setIsStale(true);
        debounceTimerRef.current = window.setTimeout(() => {
          executeSimulation(nextTopo, resolvedCfg);
        }, 150);
      } else {
        setIsStale(true);
      }
    },
    [autoRun, executeSimulation, computeEffectiveConfig, windowMult]
  );

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const applyTopologyUpdate = (nextTopo: TopologyIR, nextCfg: SimulationConfig = simConfig) => {
    setTopology(nextTopo);
    setSimConfig(nextCfg);
    if (editorMode === 'freeDraw' && !freeDrawChoicePending) {
      setSavedFreeDrawTopology(nextTopo);
    }
    scheduleOrMarkStale(nextTopo, nextCfg);
  };

  const handleChangeStackup = (nextStackup: StackupConfig) => {
    applyTopologyUpdate({ ...topology, stackup: nextStackup });
  };

  const handleChangeDriver = (nextDriver: DriverConfig) => {
    applyTopologyUpdate({ ...topology, driver: nextDriver });
  };

  const handleChangeDefaultCin = (nextCin_pf: number, applyToAll: boolean) => {
    setDefaultCin_pf(nextCin_pf);
    if (applyToAll) {
      const nextNodes = topology.nodes.map((node) =>
        node.type === 'receiver' ? { ...node, cIn_pf: nextCin_pf } : node
      );
      applyTopologyUpdate({ ...topology, nodes: nextNodes });
    }
  };

  const handleSelectPreset = (
    kind: PresetKind,
    nextBranchCount?: number,
    nextStubLen?: number
  ) => {
    const cnt = nextBranchCount ?? branchCount;
    const stub = nextStubLen ?? stubLength_mm;
    setPresetKind(kind);
    setBranchCount(cnt);
    setStubLength_mm(stub);
    setSelectedSegmentId(null);
    setSelectedNodeId(null);

    const nextTopo = createPresetTopology({
      kind,
      branchCount: cnt,
      stubLength_mm: stub,
      defaultCin_pf,
      stackup: topology.stackup,
      driver: topology.driver,
    });
    setLastPresetTopology(nextTopo);
    applyTopologyUpdate(nextTopo, {});
  };

  const handleChangeEditorMode = (mode: EditorMode) => {
    if (mode === editorMode) return;
    if (mode === 'freeDraw') {
      setLastPresetTopology(topology);
      setEditorMode('freeDraw');
      setFreeDrawChoicePending(true);
      setSelectedSegmentId(null);
      setSelectedNodeId(null);
    } else {
      if (!freeDrawChoicePending) {
        setSavedFreeDrawTopology(topology);
      }
      const restored = lastPresetTopology
        ? {
            ...lastPresetTopology,
            stackup: { ...topology.stackup },
            driver: { ...topology.driver },
          }
        : createPresetTopology({
            kind: presetKind,
            branchCount,
            stubLength_mm,
            defaultCin_pf,
            stackup: topology.stackup,
            driver: topology.driver,
          });
      setEditorMode('preset');
      setFreeDrawChoicePending(false);
      setSelectedSegmentId(null);
      setSelectedNodeId(null);
      setTopology(restored);
      setSimConfig({});
      scheduleOrMarkStale(restored, {});
    }
  };

  const handleInitFreeDrawFromPreset = () => {
    const source = lastPresetTopology
      ? {
          ...lastPresetTopology,
          stackup: { ...topology.stackup },
          driver: { ...topology.driver },
        }
      : topology;
    const cloned = cloneTopologyForFreeDraw(source);
    setFreeDrawChoicePending(false);
    setSelectedSegmentId(null);
    setSelectedNodeId(null);
    setTopology(cloned);
    setSavedFreeDrawTopology(cloned);
    setSimConfig({});
    if (autoRun) {
      executeSimulation(cloned, computeEffectiveConfig(cloned, {}, windowMult));
    } else {
      setIsStale(true);
    }
  };

  const handleInitFreeDrawBlank = () => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const blank = createBlankFreeDrawTopology(topology.stackup, topology.driver);
    setFreeDrawChoicePending(false);
    setSelectedSegmentId(null);
    setSelectedNodeId(null);
    setTopology(blank);
    setSavedFreeDrawTopology(blank);
    setSimConfig({});
    setResult(null);
    setSimDurationMs(0);
    setIsStale(true);
    setSimError('当前画布尚无任何走线连接，请至少连接一个接收端后再运行仿真。');
  };

  const handleResumeSavedFreeDraw = () => {
    if (!savedFreeDrawTopology) return;
    const resumed: TopologyIR = {
      ...savedFreeDrawTopology,
      stackup: { ...topology.stackup },
      driver: { ...topology.driver },
    };
    setFreeDrawChoicePending(false);
    setSelectedSegmentId(null);
    setSelectedNodeId(null);
    setTopology(resumed);
    setSimConfig({});
    scheduleOrMarkStale(resumed, {});
  };

  const handleMoveNode = useCallback((nodeId: string, x: number, y: number) => {
    setTopology((prev) => moveNodeVisualPosition(prev, nodeId, x, y));
  }, []);

  const handleAddNode = (type: 'junction' | 'receiver', x: number, y: number) => {
    const res = addFreeDrawNode(topology, type, x, y, defaultCin_pf);
    setSelectedNodeId(res.addedNodeId);
    setSelectedSegmentId(null);
    setSavedFreeDrawTopology(res.topology);
    applyTopologyUpdate(res.topology);
  };

  const handleAddSegment = (fromId: string, toId: string): { ok: boolean; reason?: string } => {
    const res = addFreeDrawSegment(topology, fromId, toId, 25);
    if (!res.ok) {
      return { ok: false, reason: res.reason };
    }
    setSelectedSegmentId(res.addedSegmentId);
    setSelectedNodeId(null);
    setSavedFreeDrawTopology(res.topology);
    applyTopologyUpdate(res.topology);
    return { ok: true };
  };

  const handleDeleteSegment = (segId: string) => {
    const next = deleteFreeDrawSegment(topology, segId);
    if (selectedSegmentId === segId) {
      setSelectedSegmentId(null);
    }
    setSavedFreeDrawTopology(next);
    applyTopologyUpdate(next);
  };

  const handleDeleteNode = (nodeId: string): { ok: boolean; reason?: string } => {
    const res = deleteFreeDrawNodeCascade(topology, nodeId);
    if (!res.ok) {
      return { ok: false, reason: res.reason };
    }
    if (selectedNodeId === nodeId) {
      setSelectedNodeId(null);
    }
    if (
      selectedSegmentId &&
      !res.topology.segments.some((s) => s.id === selectedSegmentId)
    ) {
      setSelectedSegmentId(null);
    }
    setSavedFreeDrawTopology(res.topology);
    applyTopologyUpdate(res.topology);
    return { ok: true };
  };

  const handleUpdateSegment = (segId: string, patch: Partial<TopologySegment>) => {
    const nextSegments = topology.segments.map((s) =>
      s.id === segId ? { ...s, ...patch } : s
    );
    applyTopologyUpdate({ ...topology, segments: nextSegments });
  };

  const handleUpdateNode = (nodeId: string, patch: Partial<TopologyNode>) => {
    const nextNodes = topology.nodes.map((n) =>
      n.id === nodeId ? { ...n, ...patch } : n
    );
    applyTopologyUpdate({ ...topology, nodes: nextNodes });
  };

  const handleManualRun = () => {
    if (hasInvalidInput) return;
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    executeSimulation(topology, effectiveSimConfig);
  };

  const handleLockGhost = () => {
    if (!result) return;
    const rSource = topology.driver.rOut + topology.driver.rSeries;
    setGhost({
      result,
      label: `${topology.name ?? presetKind} (Rs=${rSource.toFixed(0)}Ω, Z0=${result.computedZ0_ohm.toFixed(1)}Ω)`,
      capturedAt: new Date().toLocaleTimeString(),
    });
  };

  const handleExportJson = () => {
    const payload = buildExportPayload(topology, effectiveSimConfig, result);
    const filename = `${(topology.name || 'wavesi_scenario').replace(/\s+/g, '_')}.json`;
    triggerFileDownload(filename, JSON.stringify(payload, null, 2), 'application/json');
  };

  const handleExportCsv = () => {
    if (!result) return;
    const csv = buildSimulationCsv(topology, result);
    const filename = `${(topology.name || 'wavesi_waveforms').replace(/\s+/g, '_')}.csv`;
    triggerFileDownload(filename, csv, 'text/csv;charset=utf-8');
  };

  const handleImportFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const res = parseAndValidateImportedJson(text);
      if (!res.ok) {
        setImportError(res.error);
        return;
      }
      setImportError(null);
      setEditorMode('freeDraw');
      setFreeDrawChoicePending(false);
      setSavedFreeDrawTopology(res.topology);
      setSelectedSegmentId(null);
      setSelectedNodeId(null);
      setTopology(res.topology);
      setSimConfig(res.simulationConfig);
      scheduleOrMarkStale(res.topology, res.simulationConfig);
      if (!autoRun) {
        executeSimulation(
          res.topology,
          computeEffectiveConfig(res.topology, res.simulationConfig, windowMult)
        );
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="min-h-screen bg-[#F3F6FB] dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 transition-colors">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0F172A]/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2.5 px-4 py-2">
          {/* Left: Brand + Scenario + Timing + Sync Badge */}
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
              <Activity className="h-5 w-5 text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
              <span className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-50">
                WaveSI
              </span>
            </div>

            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              |
            </span>

            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-slate-500 dark:text-slate-400 hidden sm:inline">场景:</span>
              <input
                type="text"
                aria-label="当前场景名称"
                value={topology.name ?? 'Untitled'}
                onChange={(e) => {
                  const next = { ...topology, name: e.target.value };
                  setTopology(next);
                  if (editorMode === 'freeDraw' && !freeDrawChoicePending) {
                    setSavedFreeDrawTopology(next);
                  }
                }}
                className="w-36 sm:w-44 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2 py-1 font-mono text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-cyan-500"
              />
            </div>

            <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
              {simDurationMs.toFixed(2)} ms
            </span>

            {/* Sync Status Badge */}
            <span
              data-testid="sync-status-badge"
              className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                hasInvalidInput || simError || !freeDrawCheck.canSimulate || !validation.valid
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-400'
                  : isStale
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
              }`}
            >
              {hasInvalidInput
                ? '参数无效，请修正'
                : simError || !freeDrawCheck.canSimulate || !validation.valid
                  ? '拓扑/参数校验未通过'
                  : isStale
                    ? '参数已变更，结果待更新'
                    : '已同步'}
            </span>
          </div>

          {/* Right: Controls */}
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Simulation Window Multiplier */}
            <select
              aria-label="仿真时间窗口倍率"
              value={windowMult}
              onChange={(e) => {
                const nextMult = Number(e.target.value) as 6 | 14 | 24;
                setWindowMult(nextMult);
                scheduleOrMarkStale(topology, simConfig, nextMult);
              }}
              className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2 py-1.5 font-mono text-xs text-slate-700 dark:text-slate-200 cursor-pointer focus:outline-none focus:border-cyan-500"
            >
              <option value={6}>窗口 6·Tpath</option>
              <option value={14}>窗口 14·Tpath</option>
              <option value={24}>窗口 24·Tpath</option>
            </select>

            {/* Auto-Run Switch */}
            <label className="inline-flex items-center gap-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap select-none">
              <input
                type="checkbox"
                checked={autoRun}
                onChange={(e) => {
                  const nextAuto = e.target.checked;
                  setAutoRun(nextAuto);
                  if (nextAuto && isStale) {
                    executeSimulation(topology, effectiveSimConfig);
                  }
                }}
                className="accent-cyan-500 cursor-pointer"
              />
              <span>自动运行</span>
            </label>

            {/* Manual Run Button */}
            <button
              type="button"
              onClick={handleManualRun}
              className="inline-flex items-center gap-1.5 rounded bg-blue-600 hover:bg-blue-500 dark:bg-cyan-600 dark:hover:bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>运行仿真</span>
            </button>

            {/* Theme Toggle */}
            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              aria-label={isDark ? '切换为浅色主题' : '切换为深色主题'}
              className="inline-flex items-center gap-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 cursor-pointer whitespace-nowrap"
            >
              {isDark ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                  <span>浅色</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-slate-700" aria-hidden="true" />
                  <span>深色</span>
                </>
              )}
            </button>

            {/* Import / Export JSON & CSV */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportFileChange}
              className="hidden"
              aria-label="导入拓扑 JSON 文件"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 cursor-pointer whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>导入 JSON</span>
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 cursor-pointer whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>导出 JSON</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!result}
              className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-cyan-500/50 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
              <span>导出 CSV</span>
            </button>

            <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-800" />

            {/* Subtle Rightmost About & Kernel Diagnostics Button */}
            <button
              type="button"
              onClick={() => setShowSelfTestModal(true)}
              title="关于与内核诊断"
              aria-label="关于与内核诊断"
              data-testid="diagnostics-button"
              className="inline-flex items-center justify-center rounded border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-[#0B1120] p-1.5 text-slate-500 dark:text-slate-400 hover:border-cyan-500/50 hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors cursor-pointer shrink-0"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Error Banner */}
      {(importError || simError || !freeDrawCheck.canSimulate) && (
        <div
          role="alert"
          className="mx-auto max-w-[1600px] px-4 pt-3"
        >
          <div className="flex items-start justify-between gap-3 rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-800 dark:text-rose-200">
            <div className="flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" aria-hidden="true" />
              <div className="space-y-0.5">
                {importError && <p>导入错误：{importError}</p>}
                {simError && <p>仿真已阻止：{simError}</p>}
                {!freeDrawCheck.canSimulate && !simError && (
                  <p>拓扑/参数校验错误：{freeDrawCheck.errors.join('；')}</p>
                )}
              </div>
            </div>
            {importError && (
              <button
                type="button"
                onClick={() => setImportError(null)}
                aria-label="关闭错误提示"
                className="text-rose-600 dark:text-rose-300 hover:opacity-75 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main 3-Column Workbench (25% / 35% / 40% on Desktop) */}
      <main className="mx-auto max-w-[1600px] p-4">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,25fr)_minmax(0,35fr)_minmax(0,40fr)] gap-4 items-start">
          <LeftParamsPanel
            stackup={topology.stackup}
            driver={topology.driver}
            defaultCin_pf={defaultCin_pf}
            onChangeStackup={handleChangeStackup}
            onChangeDriver={handleChangeDriver}
            onChangeDefaultCin={handleChangeDefaultCin}
            onInputValidityChange={handleInputValidityChange}
          />

          <TopologyCanvasPanel
            editorMode={editorMode}
            freeDrawChoicePending={freeDrawChoicePending}
            hasSavedFreeDraw={Boolean(savedFreeDrawTopology)}
            topology={topology}
            validation={validation}
            freeDrawCheck={freeDrawCheck}
            presetKind={presetKind}
            branchCount={branchCount}
            stubLength_mm={stubLength_mm}
            nodeColorMap={nodeColorMap}
            selectedSegmentId={selectedSegmentId}
            selectedNodeId={selectedNodeId}
            onChangeEditorMode={handleChangeEditorMode}
            onInitFreeDrawFromPreset={handleInitFreeDrawFromPreset}
            onInitFreeDrawBlank={handleInitFreeDrawBlank}
            onResumeSavedFreeDraw={handleResumeSavedFreeDraw}
            onSelectPreset={handleSelectPreset}
            onSelectSegment={setSelectedSegmentId}
            onSelectNode={setSelectedNodeId}
            onUpdateSegment={handleUpdateSegment}
            onUpdateNode={handleUpdateNode}
            onMoveNode={handleMoveNode}
            onAddNode={handleAddNode}
            onAddSegment={handleAddSegment}
            onDeleteSegment={handleDeleteSegment}
            onDeleteNode={handleDeleteNode}
            onInputValidityChange={handleInputValidityChange}
          />

          <RightAnalysisPanel
            topology={topology}
            result={result}
            isStale={isStale}
            isDark={isDark}
            nodeColorMap={nodeColorMap}
            ghost={ghost}
            onLockGhost={handleLockGhost}
            onClearGhost={() => setGhost(null)}
          />
        </div>
      </main>

      {/* About & Kernel Diagnostics Modal */}
      {showSelfTestModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="WaveSI 关于与内核诊断"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
          onClick={() => setShowSelfTestModal(false)}
        >
          <div
            className="w-full max-w-[1280px] max-h-[90vh] overflow-y-auto rounded-lg border border-slate-700 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <TestRunnerPanel isModal onClose={() => setShowSelfTestModal(false)} />
          </div>
        </div>
      )}
    </div>
  );
}
