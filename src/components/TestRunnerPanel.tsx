import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, Check, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { formatTimeShort, runAllSelfTests, type SelfTestSuiteReport } from '../engine/selfTests';
import { sToPs } from '../engine/units';
import { WaveformCanvas } from './WaveformCanvas';

interface TestRunnerPanelProps {
  isModal?: boolean;
  onClose?: () => void;
}

export function TestRunnerPanel({ isModal = false, onClose }: TestRunnerPanelProps = {}) {
  const [report, setReport] = useState<SelfTestSuiteReport | null>(null);
  const [selectedTestId, setSelectedTestId] = useState<string>('C');
  const [selectedWaveformIdx, setSelectedWaveformIdx] = useState<number>(0);

  const executeSuite = useCallback(() => {
    const nextReport = runAllSelfTests();
    setReport(nextReport);
  }, []);

  useEffect(() => {
    executeSuite();
  }, [executeSuite]);

  const selectedTest = useMemo(() => {
    if (!report) return null;
    return report.items.find((item) => item.id === selectedTestId) ?? report.items[0] ?? null;
  }, [report, selectedTestId]);

  const activeWaveform = useMemo(() => {
    if (!selectedTest) return null;
    return selectedTest.waveforms[selectedWaveformIdx] ?? selectedTest.waveforms[0] ?? null;
  }, [selectedTest, selectedWaveformIdx]);

  const handleSelectTest = (id: string) => {
    setSelectedTestId(id);
    setSelectedWaveformIdx(0);
  };

  const rxMetrics = activeWaveform ? activeWaveform.result.metrics[activeWaveform.rxNodeId] : null;
  const txMetrics = activeWaveform ? activeWaveform.result.metrics[activeWaveform.txNodeId] : null;

  return (
    <div className={isModal ? 'bg-[#080B12] text-slate-100 rounded-lg overflow-hidden' : 'min-h-screen bg-[#080B12] text-slate-100'}>
      {/* Top Bar */}
      <header className="border-b border-slate-800 bg-[#0B0F19]">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-6 py-3.5">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <ShieldCheck className="h-4 w-4 text-cyan-400" aria-hidden="true" />
            <span className="text-base font-bold tracking-tight text-slate-50">关于与内核诊断</span>
            <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[11px] font-medium text-cyan-300">
              WaveSI v1.2
            </span>
          </div>

          <p className="hidden md:block text-xs text-slate-400 truncate">
            1D 无损 Branin / Bergeron 传输线求解器 · 传输线内核物理校验
          </p>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={executeSuite}
              className="inline-flex items-center gap-2 rounded border border-cyan-500/40 bg-cyan-500/10 px-4 py-2 text-xs font-medium text-cyan-300 transition-colors hover:bg-cyan-500/20 focus-visible:outline-2 focus-visible:outline-cyan-400 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>运行全部校验</span>
            </button>
            {isModal && onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭关于与内核诊断弹窗"
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer whitespace-nowrap"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>关闭</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] space-y-6 px-6 py-6">
        {/* Part 1: Model Info & Boundary Notice */}
        <section
          aria-label="模型信息与物理边界说明"
          className="rounded border border-slate-800 bg-[#0D1320] p-4 space-y-3 text-xs text-slate-300"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-100">WaveSI v1.2 · 模型规格与适用边界</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-slate-400">
              <span>TopologyIR v1.2</span>
              <span aria-hidden="true">·</span>
              <span>SI 内部单位 (mm / s / V / Ω / F)</span>
              <span aria-hidden="true">·</span>
              <span>100% 本地离线计算</span>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded border border-slate-800/70 bg-[#090D16] px-3.5 py-2.5 leading-relaxed">
              <span className="font-semibold text-cyan-300">求解模型：</span>
              <span>
                采用 1D 无损 Branin / Bergeron 行波传输线模型与节点电容梯形积分递推，面向硬件工程师提供反射、过冲振铃及端接匹配的快速时域估算。
              </span>
            </div>
            <div className="rounded border border-amber-500/25 bg-amber-500/5 px-3.5 py-2.5 leading-relaxed">
              <span className="font-semibold text-amber-300">模型边界（不支持）：</span>
              <span>
                暂不支持串扰（Crosstalk）、频变损耗（趋肤效应与介质损耗）、IBIS 非线性模型、S 参数导入或 3D EM 全波仿真。
              </span>
            </div>
          </div>
        </section>

        {/* Part 2: Kernel Verification KPI Strip */}
        <section
          aria-label="传输线内核物理校验汇总"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px overflow-hidden rounded border border-slate-800 bg-slate-800"
        >
          <div className="bg-[#0D1320] px-5 py-4">
            <div className="text-xs text-slate-400">物理基准自检通过率</div>
            <div className="mt-1.5 flex items-baseline gap-2.5">
              <span
                data-testid="passed-count"
                className={`text-2xl font-mono font-semibold tabular-nums ${
                  report && report.failedCount === 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {report ? `${report.passedCount} / ${report.total}` : '—'}
              </span>
              <span className="text-xs font-mono text-slate-400">
                {report ? (report.failedCount === 0 ? '全部通过' : `${report.failedCount} 项失败`) : '计算中'}
              </span>
            </div>
          </div>

          <div className="bg-[#0D1320] px-5 py-4">
            <div className="text-xs text-slate-400">全部校验总耗时</div>
            <div className="mt-1.5 flex items-baseline gap-1.5">
              <span className="text-2xl font-mono font-semibold text-slate-100 tabular-nums">
                {report ? report.totalDurationMs.toFixed(1) : '—'}
              </span>
              <span className="text-xs font-mono text-slate-400">ms</span>
            </div>
          </div>

          <div className="bg-[#0D1320] px-5 py-4">
            <div className="text-xs text-slate-400">求解引擎模式</div>
            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-lg font-medium text-slate-100 whitespace-nowrap">纯前端实时计算</span>
              <span className="text-xs font-mono text-cyan-400 whitespace-nowrap">按需基准自检</span>
            </div>
          </div>

          <div className="bg-[#0D1320] px-5 py-4">
            <div className="text-xs text-slate-400">当前核验波形</div>
            <div className="mt-1.5 truncate text-sm font-medium text-cyan-300">
              {selectedTest ? `用例 ${selectedTest.id} · ${selectedTest.title}` : '未选择'}
            </div>
          </div>
        </section>

        {/* Kernel Verification Matrix Table */}
        <section aria-label="传输线内核物理校验矩阵" className="rounded border border-slate-800 bg-[#0D1320]">
          <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
            <div>
              <h1 className="text-base font-semibold text-slate-100">
                传输线内核物理校验矩阵 (Tests A–I)
              </h1>
              <p className="mt-0.5 text-xs text-slate-400">
                点击任意校验项即可在下方示波器展开真实 TX / RX 波形曲线进行基准核验
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 bg-[#0A0E18] text-xs font-medium text-slate-400">
                  <th className="px-4 py-3 whitespace-nowrap">校验项</th>
                  <th className="px-4 py-3 whitespace-nowrap">预期理论值</th>
                  <th className="px-4 py-3 whitespace-nowrap">实测计算值</th>
                  <th className="px-4 py-3 whitespace-nowrap">误差 / 判据</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">耗时</th>
                  <th className="px-4 py-3 text-center whitespace-nowrap">状态</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {report?.items.map((item) => {
                  const isSelected = selectedTest?.id === item.id;
                  return (
                    <tr
                      key={item.id}
                      onClick={() => handleSelectTest(item.id)}
                      className={`transition-colors cursor-pointer ${
                        isSelected ? 'bg-cyan-950/25' : 'hover:bg-slate-900/60'
                      }`}
                    >
                      <td className="px-4 py-3 align-top">
                        <div className="flex items-baseline gap-2">
                          <span className="font-mono text-xs font-semibold text-cyan-400">
                            {item.id}
                          </span>
                          <span className="font-medium text-slate-100">{item.title}</span>
                        </div>
                        <div className="mt-0.5 text-xs text-slate-400 max-w-md">
                          {item.description}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top font-mono text-xs text-slate-300 tabular-nums">
                        {item.expectedSummary}
                      </td>
                      <td className="px-4 py-3 align-top font-mono text-xs text-slate-100 tabular-nums">
                        {item.measuredSummary}
                      </td>
                      <td className="px-4 py-3 align-top font-mono text-xs text-slate-400 tabular-nums">
                        {item.errorSummary}
                      </td>
                      <td className="px-4 py-3 align-top text-right font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                        {item.durationMs.toFixed(2)} ms
                      </td>
                      <td className="px-4 py-3 align-top text-center whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-xs font-semibold ${
                            item.passed
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                              : 'border-rose-500/40 bg-rose-500/10 text-rose-400'
                          }`}
                        >
                          {item.passed ? (
                            <Check className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <X className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>{item.passed ? 'PASS' : 'FAIL'}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSelectTest(item.id);
                          }}
                          aria-label={`查看用例 ${item.id} 波形`}
                          className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                            isSelected
                              ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-200'
                              : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600 hover:text-slate-100'
                          }`}
                        >
                          <Activity className="h-3 w-3" aria-hidden="true" />
                          <span>{isSelected ? '查看中' : '查看波形'}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Waveform Viewer Panel */}
        {selectedTest && activeWaveform && (
          <section
            aria-label="真实仿真波形检验区"
            className="rounded border border-slate-800 bg-[#0D1320] p-5 space-y-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-xs font-semibold text-cyan-400">
                    TEST {selectedTest.id}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">
                    /
                  </span>
                  <h2 className="text-base font-semibold text-slate-100">
                    {selectedTest.title}
                  </h2>
                </div>
                <p className="mt-1 text-xs text-slate-400">{selectedTest.description}</p>
              </div>

              {selectedTest.waveforms.length > 1 && (
                <div
                  role="tablist"
                  aria-label="子测试波形切换"
                  className="flex flex-wrap items-center gap-1 rounded border border-slate-800 bg-[#080B12] p-1"
                >
                  {selectedTest.waveforms.map((wf, idx) => {
                    const active = idx === selectedWaveformIdx;
                    return (
                      <button
                        key={wf.label}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setSelectedWaveformIdx(idx)}
                        className={`rounded px-3 py-1 text-xs font-mono transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? 'bg-slate-800 text-cyan-300'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {wf.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Real Metrics Strip for Active Waveform */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 rounded border border-slate-800/80 bg-[#090D16] px-4 py-3 text-xs">
              <div>
                <div className="text-slate-400">RX 稳态电压</div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums">
                  {rxMetrics?.isSettled && rxMetrics.vSteady !== null
                    ? `${rxMetrics.vSteady.toFixed(4)} V`
                    : '未达到稳态'}
                </div>
              </div>
              <div>
                <div className="text-slate-400">RX 峰值 / 过冲</div>
                <div className="mt-1 font-mono text-sm font-semibold text-amber-300 tabular-nums">
                  {rxMetrics ? `${rxMetrics.vMax.toFixed(4)} V` : '—'}
                  {rxMetrics?.overshootPct !== null && rxMetrics?.overshootPct !== undefined
                    ? ` (${rxMetrics.overshootPct.toFixed(2)}%)`
                    : ''}
                </div>
              </div>
              <div>
                <div className="text-slate-400">回沟下冲 (Step)</div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums">
                  {rxMetrics?.undershootV !== null && rxMetrics?.undershootV !== undefined
                    ? `${rxMetrics.undershootV.toFixed(4)} V`
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-slate-400">RX 10%–90% Tr</div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums">
                  {rxMetrics?.riseTime10_90_s !== null && rxMetrics?.riseTime10_90_s !== undefined
                    ? formatTimeShort(rxMetrics.riseTime10_90_s)
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-slate-400">上升沿单调性</div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-100">
                  {rxMetrics ? (rxMetrics.isMonotonic ? '单调无台阶' : '非单调 / 台阶') : '—'}
                </div>
              </div>
              <div>
                <div className="text-slate-400">步长 dt / TX 峰值</div>
                <div className="mt-1 font-mono text-sm font-semibold text-cyan-300 tabular-nums">
                  {sToPs(activeWaveform.result.dt_s).toFixed(2)} ps ·{' '}
                  {txMetrics ? `${txMetrics.vMax.toFixed(3)} V` : '—'}
                </div>
              </div>
            </div>

            <WaveformCanvas waveformCase={activeWaveform} />
          </section>
        )}
      </main>
    </div>
  );
}
