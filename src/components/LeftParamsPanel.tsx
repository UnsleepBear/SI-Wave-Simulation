import { useMemo } from 'react';
import { AlertTriangle } from 'lucide-react';
import { calculateImpedance } from '../engine/impedance';
import type { DriverConfig, StackupConfig } from '../engine/types';
import {
  C_MM_PER_S,
  mmToMil,
  mmToOz,
  mmToUm,
  ozToMm,
  sToPs,
  umToMm,
} from '../engine/units';
import { formatCleanNumber, roundCleanNumber } from '../utils/format';
import { NumericDraftInput } from './NumericDraftInput';
import { StackupCrossSectionSvg } from './StackupCrossSectionSvg';

interface LeftParamsPanelProps {
  stackup: StackupConfig;
  driver: DriverConfig;
  defaultCin_pf: number;
  onChangeStackup: (next: StackupConfig) => void;
  onChangeDriver: (next: DriverConfig) => void;
  onChangeDefaultCin: (nextCin_pf: number, applyToAll: boolean) => void;
  onInputValidityChange?: (fieldKey: string, error: string | null) => void;
}

const VHIGH_PRESETS = [1.2, 1.8, 2.5, 3.3, 5.0];

export function LeftParamsPanel({
  stackup,
  driver,
  defaultCin_pf,
  onChangeStackup,
  onChangeDriver,
  onChangeDefaultCin,
  onInputValidityChange,
}: LeftParamsPanelProps) {
  const impedance = useMemo(() => calculateImpedance(stackup), [stackup]);

  const z0Valid = Number.isFinite(impedance.z0_ohm) && impedance.errors.length === 0;
  const tpdPsPerMm = z0Valid ? sToPs(impedance.tpd_s_per_mm) : NaN;
  const tpdPsPerInchExact = z0Valid ? sToPs(impedance.tpd_s_per_mm * 25.4) : NaN;
  const velocityRatio = z0Valid ? impedance.velocity_mm_per_s / C_MM_PER_S : NaN;

  const rSource = driver.rOut + driver.rSeries;
  const rSourceTooSmall = rSource < 0.1;
  const zDiff = z0Valid ? rSource - impedance.z0_ohm : NaN;
  const isSourceMatched =
    z0Valid && !rSourceTooSmall && Math.abs(zDiff) <= Math.max(3, 0.08 * impedance.z0_ohm);

  const z50Diff = z0Valid ? Math.abs(impedance.z0_ohm - 50) : Infinity;
  const is50Matched = z50Diff <= 5;

  const updateNum = (val: string, fallback: number, decimals = 4): number => {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? roundCleanNumber(parsed, decimals) : fallback;
  };

  return (
    <aside aria-label="仿真参数配置" className="space-y-4">
      {/* Card 1: PCB Stackup & Impedance */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            PCB 层叠与阻抗
          </h2>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            无损 1D 估算
          </span>
        </div>

        {/* Microstrip / Stripline Tab */}
        <div
          role="tablist"
          aria-label="传输线层叠模型"
          className="grid grid-cols-2 gap-1 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0B1120] p-1"
        >
          {(['microstrip', 'stripline'] as const).map((model) => {
            const active = stackup.model === model;
            return (
              <button
                key={model}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChangeStackup({ ...stackup, model })}
                className={`rounded py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-white dark:bg-[#1F2937] text-slate-900 dark:text-cyan-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {model === 'microstrip' ? '微带线 Microstrip' : '带状线 Stripline'}
              </button>
            );
          })}
        </div>

        {/* Geometric Parameters */}
        <div className="space-y-3">
          {/* W */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="input-w-mm" className="text-slate-600 dark:text-slate-300 font-medium">
                走线宽度 (W)
              </label>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {mmToMil(stackup.w_mm).toFixed(2)} mil
              </span>
            </div>
            <div className="flex items-start gap-2">
              <input
                type="range"
                aria-label="走线宽度滑块"
                min={0.05}
                max={1.0}
                step={0.005}
                value={Math.min(1.0, Math.max(0.05, stackup.w_mm))}
                onChange={(e) =>
                  onChangeStackup({ ...stackup, w_mm: updateNum(e.target.value, stackup.w_mm, 4) })
                }
                className="flex-1 mt-1.5 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
              />
              <NumericDraftInput
                id="input-w-mm"
                fieldKey="stackup.w_mm"
                value={stackup.w_mm}
                unit="mm"
                maxDecimals={3}
                validate={(n) => (n <= 0 ? '须 > 0 mm' : null)}
                onCommit={(v) => onChangeStackup({ ...stackup, w_mm: roundCleanNumber(v, 4) })}
                onValidityChange={onInputValidityChange}
              />
            </div>
          </div>

          {/* T */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="input-t-um" className="text-slate-600 dark:text-slate-300 font-medium">
                铜箔厚度 (T)
              </label>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {mmToOz(stackup.t_mm).toFixed(2)} oz ({formatCleanNumber(stackup.t_mm, 4)} mm)
              </span>
            </div>
            <div className="flex items-start gap-2">
              <input
                type="range"
                aria-label="铜箔厚度滑块"
                min={12}
                max={105}
                step={1}
                value={Math.min(105, Math.max(12, mmToUm(stackup.t_mm)))}
                onChange={(e) => {
                  const um = updateNum(e.target.value, mmToUm(stackup.t_mm), 2);
                  onChangeStackup({ ...stackup, t_mm: roundCleanNumber(umToMm(um), 5) });
                }}
                className="flex-1 mt-1.5 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
              />
              <NumericDraftInput
                id="input-t-um"
                fieldKey="stackup.t_mm"
                value={roundCleanNumber(mmToUm(stackup.t_mm), 2)}
                unit="μm"
                maxDecimals={2}
                validate={(n) => (n <= 0 ? '须 > 0 μm' : null)}
                onCommit={(v) =>
                  onChangeStackup({ ...stackup, t_mm: roundCleanNumber(umToMm(v), 5) })
                }
                onValidityChange={onInputValidityChange}
              />
              <button
                type="button"
                onClick={() => onChangeStackup({ ...stackup, t_mm: ozToMm(1) })}
                className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-1.5 py-1 text-[11px] font-mono text-slate-600 dark:text-slate-300 hover:border-cyan-500/50 cursor-pointer whitespace-nowrap"
                title="设为 1 oz (34.8 μm)"
              >
                1oz
              </button>
            </div>
          </div>

          {/* H */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs gap-2">
              <label htmlFor="input-h-mm" className="text-slate-600 dark:text-slate-300 font-medium">
                介质厚度 (H)
              </label>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {mmToMil(stackup.h_mm).toFixed(2)} mil
              </span>
            </div>
            {stackup.model === 'stripline' && (
              <p className="text-[11px] text-cyan-700 dark:text-cyan-400 font-mono">
                单侧介质厚度 H，总间距 B = 2H + T = {(2 * stackup.h_mm + stackup.t_mm).toFixed(3)} mm
              </p>
            )}
            <div className="flex items-start gap-2">
              <input
                type="range"
                aria-label="介质厚度滑块"
                min={0.05}
                max={1.0}
                step={0.005}
                value={Math.min(1.0, Math.max(0.05, stackup.h_mm))}
                onChange={(e) =>
                  onChangeStackup({ ...stackup, h_mm: updateNum(e.target.value, stackup.h_mm, 4) })
                }
                className="flex-1 mt-1.5 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
              />
              <NumericDraftInput
                id="input-h-mm"
                fieldKey="stackup.h_mm"
                value={stackup.h_mm}
                unit="mm"
                maxDecimals={3}
                validate={(n) => (n <= 0 ? '须 > 0 mm' : null)}
                onCommit={(v) => onChangeStackup({ ...stackup, h_mm: roundCleanNumber(v, 4) })}
                onValidityChange={onInputValidityChange}
              />
            </div>
          </div>

          {/* er */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="input-er" className="text-slate-600 dark:text-slate-300 font-medium">
                介电常数 (εr)
              </label>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {Math.abs(stackup.er - 4.3) <= 0.25 ? 'FR-4 常规' : stackup.er < 3.7 ? '高频低损板材' : '高 εr 介质'}
              </span>
            </div>
            <div className="flex items-start gap-2">
              <input
                type="range"
                aria-label="介电常数滑块"
                min={2.0}
                max={10.0}
                step={0.05}
                value={Math.min(10.0, Math.max(2.0, stackup.er))}
                onChange={(e) =>
                  onChangeStackup({ ...stackup, er: updateNum(e.target.value, stackup.er, 2) })
                }
                className="flex-1 mt-1.5 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
              />
              <NumericDraftInput
                id="input-er"
                fieldKey="stackup.er"
                value={stackup.er}
                unit="εr"
                maxDecimals={2}
                validate={(n) => (n <= 1 ? '须 > 1' : null)}
                onCommit={(v) => onChangeStackup({ ...stackup, er: roundCleanNumber(v, 3) })}
                onValidityChange={onInputValidityChange}
              />
            </div>
          </div>
        </div>

        {/* Cross-section SVG */}
        <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120] p-2">
          <StackupCrossSectionSvg stackup={stackup} />
        </div>

        {/* Z0 & Tpd Highlight Boxes */}
        <div className="grid grid-cols-1 gap-2.5">
          <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120] px-3.5 py-2.5">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>特征阻抗 (Z0)</span>
              {z0Valid && (
                <span
                  className={`font-mono text-[11px] font-medium ${
                    is50Matched
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {is50Matched ? '50Ω ±10% 匹配' : `偏离 50Ω (${(impedance.z0_ohm - 50).toFixed(1)}Ω)`}
                </span>
              )}
            </div>
            <div
              data-testid="computed-z0"
              className="mt-1 font-mono text-xl font-bold text-slate-900 dark:text-slate-50 tabular-nums"
            >
              {z0Valid ? `${impedance.z0_ohm.toFixed(1)} Ω` : '参数非法'}
            </div>
          </div>

          <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120] px-3.5 py-2.5">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span>单位长度传播延迟 (Tpd)</span>
              {z0Valid && (
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  相速度 {velocityRatio.toFixed(2)}c
                </span>
              )}
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span
                data-testid="computed-tpd"
                className="font-mono text-lg font-bold text-slate-900 dark:text-slate-50 tabular-nums"
              >
                {z0Valid ? `${tpdPsPerMm.toFixed(2)} ps/mm` : '--'}
              </span>
              {z0Valid && (
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {tpdPsPerInchExact.toFixed(1)} ps/inch
                </span>
              )}
            </div>
          </div>
        </div>

        {(impedance.errors.length > 0 || impedance.warnings.length > 0) && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-300 space-y-1">
            <div className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>层叠几何校验提示</span>
            </div>
            {[...impedance.errors, ...impedance.warnings].map((msg, i) => (
              <p key={i} className="text-[11px] leading-relaxed">
                {msg}
              </p>
            ))}
          </div>
        )}
      </section>

      {/* Card 2: Driver & Load Specs */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            驱动与负载参数
          </h2>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            V_low = 0 V
          </span>
        </div>

        {/* Waveform Mode */}
        <div
          role="tablist"
          aria-label="激励波形模式"
          className="grid grid-cols-2 gap-1 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0B1120] p-1"
        >
          {(['step', 'pulse'] as const).map((wf) => {
            const active = driver.waveformType === wf;
            return (
              <button
                key={wf}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChangeDriver({ ...driver, waveformType: wf })}
                className={`rounded py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-white dark:bg-[#1F2937] text-slate-900 dark:text-cyan-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {wf === 'step' ? '阶跃 Step' : '单脉冲 Pulse'}
              </button>
            );
          })}
        </div>

        {/* Vhigh */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
            <label htmlFor="input-vhigh" className="text-slate-600 dark:text-slate-300 font-medium">
              高电平电压 (Vhigh)
            </label>
            <div className="flex flex-wrap items-center gap-1">
              {VHIGH_PRESETS.map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => onChangeDriver({ ...driver, vHigh: v })}
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors cursor-pointer ${
                    Math.abs(driver.vHigh - v) < 1e-4
                      ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:border-slate-400'
                  }`}
                >
                  {v.toFixed(1)}V
                </button>
              ))}
            </div>
          </div>
          <NumericDraftInput
            id="input-vhigh"
            fieldKey="driver.vHigh"
            value={driver.vHigh}
            unit="V"
            maxDecimals={3}
            validate={(n) => (n <= 0 ? '须 > 0 V' : null)}
            onCommit={(v) => onChangeDriver({ ...driver, vHigh: roundCleanNumber(v, 3) })}
            onValidityChange={onInputValidityChange}
            containerClassName="flex items-center rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2.5 py-1.5"
            inputClassName="w-full bg-transparent font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
            unitClassName="text-xs font-mono text-slate-500"
          />
        </div>

        {/* Tr & Pulse params */}
        <div className="grid grid-cols-1 gap-3">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="input-tr" className="text-slate-600 dark:text-slate-300 font-medium">
                上升时间 (Tr, 0–100%)
              </label>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {formatCleanNumber(driver.tr_ns * 1000, 1)} ps
              </span>
            </div>
            <div className="flex items-start gap-2">
              <input
                type="range"
                aria-label="上升时间滑块"
                min={0.02}
                max={2.0}
                step={0.01}
                value={Math.min(2.0, Math.max(0.02, driver.tr_ns))}
                onChange={(e) =>
                  onChangeDriver({ ...driver, tr_ns: updateNum(e.target.value, driver.tr_ns, 3) })
                }
                className="flex-1 mt-1.5 accent-cyan-600 dark:accent-cyan-400 cursor-pointer"
              />
              <NumericDraftInput
                id="input-tr"
                fieldKey="driver.tr_ns"
                value={driver.tr_ns}
                unit="ns"
                maxDecimals={5}
                validate={(n) => (n <= 0 ? '须 > 0 ns' : null)}
                onCommit={(v) => onChangeDriver({ ...driver, tr_ns: v })}
                onValidityChange={onInputValidityChange}
              />
            </div>
          </div>

          {driver.waveformType === 'pulse' && (
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label htmlFor="input-tf" className="block text-xs text-slate-600 dark:text-slate-300 font-medium">
                  下降时间 (Tf)
                </label>
                <NumericDraftInput
                  id="input-tf"
                  fieldKey="driver.tf_ns"
                  value={driver.tf_ns}
                  unit="ns"
                  maxDecimals={4}
                  validate={(n) => (n <= 0 ? '须 > 0 ns' : null)}
                  onCommit={(v) => onChangeDriver({ ...driver, tf_ns: v })}
                  onValidityChange={onInputValidityChange}
                  containerClassName="flex items-center rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2 py-1.5"
                  inputClassName="w-full bg-transparent font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="input-pw" className="block text-xs text-slate-600 dark:text-slate-300 font-medium">
                  脉冲宽度 (PW)
                </label>
                <NumericDraftInput
                  id="input-pw"
                  fieldKey="driver.pulseWidth_ns"
                  value={driver.pulseWidth_ns}
                  unit="ns"
                  maxDecimals={3}
                  validate={(n) => (n <= 0 ? '须 > 0 ns' : null)}
                  onCommit={(v) =>
                    onChangeDriver({ ...driver, pulseWidth_ns: roundCleanNumber(v, 4) })
                  }
                  onValidityChange={onInputValidityChange}
                  containerClassName="flex items-center rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2 py-1.5"
                  inputClassName="w-full bg-transparent font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
                />
              </div>
            </div>
          )}
        </div>

        {/* Rout & Rs */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label htmlFor="input-rout" className="block text-xs text-slate-600 dark:text-slate-300 font-medium">
              驱动内阻 (Rout)
            </label>
            <NumericDraftInput
              id="input-rout"
              fieldKey="driver.rOut"
              value={driver.rOut}
              unit="Ω"
              maxDecimals={2}
              validate={(n) => (n < 0 ? '不能为负' : null)}
              onCommit={(v) => onChangeDriver({ ...driver, rOut: roundCleanNumber(v, 3) })}
              onValidityChange={onInputValidityChange}
              containerClassName="flex items-center rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2.5 py-1.5"
              inputClassName="w-full bg-transparent font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
              unitClassName="ml-1 text-xs font-mono text-slate-500"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="input-rseries" className="block text-xs text-slate-600 dark:text-slate-300 font-medium">
              源端串阻 (Rs)
            </label>
            <NumericDraftInput
              id="input-rseries"
              fieldKey="driver.rSeries"
              value={driver.rSeries}
              unit="Ω"
              maxDecimals={2}
              validate={(n) => (n < 0 ? '不能为负' : null)}
              onCommit={(v) => onChangeDriver({ ...driver, rSeries: roundCleanNumber(v, 3) })}
              onValidityChange={onInputValidityChange}
              containerClassName="flex items-center rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2.5 py-1.5"
              inputClassName="w-full bg-transparent font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
              unitClassName="ml-1 text-xs font-mono text-slate-500"
            />
          </div>
        </div>

        {/* Rsource Summary Highlight */}
        <div
          className={`rounded-md border px-3 py-2 flex items-center justify-between text-xs ${
            rSourceTooSmall
              ? 'border-rose-500/50 bg-rose-500/10'
              : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#0B1120]'
          }`}
        >
          <div>
            <span className="text-slate-500 dark:text-slate-400">总源阻抗 Rsource</span>
            <div className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {rSource.toFixed(1)} Ω
            </div>
          </div>
          {rSourceTooSmall ? (
            <div className="text-right font-mono text-[11px] font-medium text-rose-600 dark:text-rose-400">
              需满足 Rout + Rs ≥ 0.1 Ω
            </div>
          ) : (
            z0Valid && (
              <div className="text-right font-mono">
                <div
                  className={`text-xs font-medium ${
                    isSourceMatched
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : zDiff < 0
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-cyan-600 dark:text-cyan-400'
                  }`}
                >
                  {isSourceMatched
                    ? '与 Z0 匹配'
                    : zDiff < 0
                      ? `欠阻尼 (${zDiff.toFixed(1)} Ω)`
                      : `过阻尼 (+${zDiff.toFixed(1)} Ω)`}
                </div>
                <div className="text-[11px] text-slate-500">
                  建议 Rs ≈ {Math.max(0, impedance.z0_ohm - driver.rOut).toFixed(0)} Ω
                </div>
              </div>
            )
          )}
        </div>

        {/* Default Cin */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="input-default-cin" className="text-slate-600 dark:text-slate-300 font-medium">
              默认接收电容 (Cin)
            </label>
            <button
              type="button"
              onClick={() => onChangeDefaultCin(defaultCin_pf, true)}
              className="text-[11px] font-medium text-cyan-700 dark:text-cyan-400 hover:underline cursor-pointer"
            >
              同步至所有 RX
            </button>
          </div>
          <NumericDraftInput
            id="input-default-cin"
            fieldKey="driver.defaultCin_pf"
            value={defaultCin_pf}
            unit="pF"
            maxDecimals={2}
            validate={(n) => (n < 0 ? '不能为负' : null)}
            onCommit={(v) => onChangeDefaultCin(roundCleanNumber(v, 3), true)}
            onValidityChange={onInputValidityChange}
            containerClassName="flex items-center rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B1120] px-2.5 py-1.5"
            inputClassName="w-full bg-transparent font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none"
            unitClassName="ml-1 text-xs font-mono text-slate-500"
          />
        </div>
      </section>
    </aside>
  );
}
