import type { StackupConfig } from '../engine/types';

interface StackupCrossSectionSvgProps {
  stackup: StackupConfig;
}

export function StackupCrossSectionSvg({ stackup }: StackupCrossSectionSvgProps) {
  const isStripline = stackup.model === 'stripline';
  const totalB = 2 * stackup.h_mm + stackup.t_mm;

  return (
    <svg
      viewBox="0 0 260 116"
      className="w-full h-28 select-none"
      role="img"
      aria-label={isStripline ? '对称带状线层叠截面示意图' : '微带线层叠截面示意图'}
    >
      {/* Top GND plane for stripline */}
      {isStripline && (
        <g>
          <rect
            x="24"
            y="14"
            width="180"
            height="8"
            rx="1"
            className="fill-slate-400 dark:fill-slate-600"
          />
          <text
            x="212"
            y="21"
            className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono"
          >
            GND
          </text>
        </g>
      )}

      {/* Dielectric body */}
      <rect
        x="24"
        y={isStripline ? 22 : 34}
        width="180"
        height={isStripline ? 62 : 50}
        className="fill-amber-500/12 stroke-amber-500/40 dark:fill-amber-500/15 dark:stroke-amber-500/35"
        strokeWidth="1"
      />
      <text
        x="114"
        y={isStripline ? 74 : 70}
        textAnchor="middle"
        className="fill-amber-700/80 dark:fill-amber-300/80 text-[10px] font-mono font-medium"
      >
        εr = {stackup.er.toFixed(2)}
      </text>

      {/* Copper Trace */}
      <rect
        x="86"
        y={isStripline ? 48 : 24}
        width="56"
        height="10"
        rx="1"
        className="fill-amber-500 stroke-amber-600 dark:fill-amber-400 dark:stroke-amber-300"
        strokeWidth="1"
      />

      {/* Bottom GND plane */}
      <rect
        x="24"
        y="84"
        width="180"
        height="9"
        rx="1"
        className="fill-slate-400 dark:fill-slate-600"
      />
      <text
        x="212"
        y="92"
        className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono"
      >
        GND
      </text>

      {/* W dimension (top of trace) */}
      <line
        x1="86"
        y1={isStripline ? 42 : 16}
        x2="142"
        y2={isStripline ? 42 : 16}
        className="stroke-slate-500 dark:stroke-slate-400"
        strokeWidth="1"
      />
      <line
        x1="86"
        y1={isStripline ? 39 : 13}
        x2="86"
        y2={isStripline ? 46 : 21}
        className="stroke-slate-500 dark:stroke-slate-400"
        strokeWidth="1"
      />
      <line
        x1="142"
        y1={isStripline ? 39 : 13}
        x2="142"
        y2={isStripline ? 46 : 21}
        className="stroke-slate-500 dark:stroke-slate-400"
        strokeWidth="1"
      />
      <text
        x="114"
        y={isStripline ? 38 : 11}
        textAnchor="middle"
        className="fill-slate-700 dark:fill-slate-200 text-[9px] font-mono font-semibold"
      >
        W
      </text>

      {/* T dimension (right side of trace) */}
      <line
        x1="150"
        y1={isStripline ? 48 : 24}
        x2="158"
        y2={isStripline ? 48 : 24}
        className="stroke-slate-500 dark:stroke-slate-400"
        strokeWidth="0.9"
      />
      <line
        x1="150"
        y1={isStripline ? 58 : 34}
        x2="158"
        y2={isStripline ? 58 : 34}
        className="stroke-slate-500 dark:stroke-slate-400"
        strokeWidth="0.9"
      />
      <text
        x="162"
        y={isStripline ? 56 : 32}
        className="fill-slate-700 dark:fill-slate-200 text-[9px] font-mono font-semibold"
      >
        T
      </text>

      {/* H dimension (left side) */}
      <line
        x1="15"
        y1={isStripline ? 58 : 34}
        x2="15"
        y2="84"
        className="stroke-cyan-600 dark:stroke-cyan-400"
        strokeWidth="1"
      />
      <line
        x1="12"
        y1={isStripline ? 58 : 34}
        x2="20"
        y2={isStripline ? 58 : 34}
        className="stroke-cyan-600 dark:stroke-cyan-400"
        strokeWidth="1"
      />
      <line
        x1="12"
        y1="84"
        x2="20"
        y2="84"
        className="stroke-cyan-600 dark:stroke-cyan-400"
        strokeWidth="1"
      />
      <text
        x="8"
        y={isStripline ? 74 : 62}
        textAnchor="middle"
        className="fill-cyan-700 dark:fill-cyan-300 text-[9px] font-mono font-semibold"
      >
        H
      </text>

      {isStripline && (
        <text
          x="114"
          y="108"
          textAnchor="middle"
          className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono"
        >
          对称带状线 B = 2H + T = {totalB.toFixed(3)} mm
        </text>
      )}
    </svg>
  );
}
