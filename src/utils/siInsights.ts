import type { SimulationResult, TopologyIR } from '../engine/types';

export interface SIInsightItem {
  severity: 'good' | 'warn' | 'critical';
  message: string;
}

export function generateSIInsights(
  topology: TopologyIR,
  result: SimulationResult | null,
  activeRxId: string | null
): SIInsightItem[] {
  if (!result) {
    return [
      {
        severity: 'warn',
        message: '等待求解器执行，点击“运行仿真”或启用自动运行以生成信号完整性诊断。',
      },
    ];
  }

  const insights: SIInsightItem[] = [];
  const z0 = result.computedZ0_ohm;
  const rSource = topology.driver.rOut + topology.driver.rSeries;
  const rxNodes = topology.nodes.filter((n) => n.type === 'receiver');
  const junctionCount = topology.nodes.filter((n) => n.type === 'junction').length;
  const targetRx =
    (activeRxId && rxNodes.find((n) => n.id === activeRxId)) || rxNodes[0] || null;
  const rxMetric = targetRx ? result.metrics[targetRx.id] : null;

  const overshoot = rxMetric?.overshootPct ?? 0;
  const hasOpenRx = rxNodes.some((n) => n.rTerm_ohm === null);

  if (junctionCount === 0 && rxNodes.length === 1) {
    // Point-to-point analysis
    if (overshoot > 15 && topology.driver.rSeries < 5 && hasOpenRx) {
      const idealRs = Math.max(0, Math.round(z0 - topology.driver.rOut));
      insights.push({
        severity: overshoot > 25 ? 'critical' : 'warn',
        message: `检测到 ${targetRx?.id} 强过冲（+${overshoot.toFixed(1)}%），主因源端总阻抗（${rSource.toFixed(1)} Ω）低于传输线特征阻抗 Z0（${z0.toFixed(1)} Ω）且终端开路。建议在驱动端尝试串联端接电阻 Rs ≈ Z0 - Rout ≈ ${idealRs} Ω。`,
      });
    } else if (Math.abs(rSource - z0) <= Math.max(4, 0.1 * z0) && overshoot < 5) {
      insights.push({
        severity: 'good',
        message: `源端阻抗（${rSource.toFixed(1)} Ω）与传输线 Z0（${z0.toFixed(1)} Ω）良好匹配，${targetRx?.id} 过冲已抑制至 ${overshoot.toFixed(2)}%，无明显二次往返振铃。`,
      });
    }
  } else {
    // Multi-branch / Star / Daisy-Chain / T-Branch analysis
    const branchNodes = topology.nodes.filter((n) => n.type === 'junction');
    const maxFanout = branchNodes.reduce((maxF, j) => {
      const degree = topology.segments.filter((s) => s.from === j.id || s.to === j.id).length;
      return Math.max(maxF, degree - 1);
    }, 1);

    if (maxFanout >= 2) {
      const parallelZ = z0 / maxFanout;
      if (!rxMetric?.isMonotonic || overshoot > 15) {
        const recRs = Math.max(0, Math.round(z0 - topology.driver.rOut));
        insights.push({
          severity: overshoot > 20 ? 'critical' : 'warn',
          message: `分支点呈现 ${maxFanout} 路并联等效阻抗 Z_eff ≈ ${parallelZ.toFixed(1)} Ω（相对主干 ${z0.toFixed(1)} Ω 负失配），引起台阶平台或交叉反射振铃。可尝试驱动端串阻 Rs ≈ ${recRs} Ω 吸收回波，或在末端增加并联端接（如 Rt ≈ ${Math.round(z0)}–${Math.round(z0 * 2)} Ω）并缩短支路/Stub 长度。`,
        });
      }
    }
  }

  if (rxMetric && !rxMetric.isMonotonic) {
    insights.push({
      severity: 'warn',
      message: `${targetRx?.id} 上升沿 10%–90% 区间存在非单调台阶或回落，高速时钟/选通信号可能出现边沿误触发风险。`,
    });
  }

  if (rxMetric && !rxMetric.isSettled) {
    insights.push({
      severity: 'warn',
      message: `${targetRx?.id} 在当前仿真窗口末段仍存在 >2% 波动（未达到稳态），说明存在持续无损往返反射，建议增加端接阻尼。`,
    });
  }

  if (targetRx && targetRx.cIn_pf >= 8) {
    const tauPs = z0 * targetRx.cIn_pf;
    insights.push({
      severity: 'warn',
      message: `${targetRx.id} 输入电容较高（${targetRx.cIn_pf.toFixed(1)} pF），一阶 RC 时间常数 τ ≈ Z0·Cin ≈ ${tauPs.toFixed(0)} ps 将显著拉长边沿上升时间。`,
    });
  }

  if (insights.length === 0) {
    insights.push({
      severity: 'good',
      message: `当前拓扑下 ${targetRx?.id ?? 'RX'} 边沿单调且反射可控（过冲 ${overshoot.toFixed(1)}%），无显著完整性告警。`,
    });
  }

  return insights;
}
