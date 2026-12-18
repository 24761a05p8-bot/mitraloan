import React from 'react';
import type { RiskAssessment, RiskTier } from '@mitraloan/shared';
import { AlertTriangleIcon, CheckCircleIcon, CpuIcon } from './Icons';

interface AiWaterfallChartProps {
  assessment: RiskAssessment;
}

const TIER_BADGE: Record<RiskTier, { bg: string; text: string; label: string }> = {
  LOW: { bg: 'bg-[#ECFDF5]', text: 'text-[#10B981]', label: 'LOW RISK' },
  MEDIUM: { bg: 'bg-[#FFFBEB]', text: 'text-[#F59E0B]', label: 'MEDIUM RISK' },
  HIGH: { bg: 'bg-[#FEF2F2]', text: 'text-[#EF4444]', label: 'HIGH RISK' },
  CRITICAL: { bg: 'bg-[#FEF2F2]', text: 'text-[#EF4444]', label: 'CRITICAL RISK' },
};

export const AiWaterfallChart: React.FC<AiWaterfallChartProps> = ({ assessment }) => {
  const tier = TIER_BADGE[assessment.riskTier];
  const visibleDrivers = assessment.topDrivers.filter(
    (d) =>
      d.feature !== 'businessVintageMonths' &&
      !d.label.toLowerCase().includes('business vintage')
  );
  const maxAbsImpact = Math.max(
    0.05,
    ...visibleDrivers.map((d) => Math.abs(d.impact))
  );

  return (
    <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F8FAFC] text-[#1B4B9C] border border-[#E2E8F0]">
            <CpuIcon className="h-5 w-5" />
          </span>
          <div>
            <h3 className="font-display text-base font-semibold text-[#0F294A]">
              Explainable ML Credit Risk Attribution
            </h3>
            <p className="text-xs text-[#64748B]">
              Model v{assessment.modelVersion} · Non-protected features only
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${tier.bg} ${tier.text}`}>
            {tier.label}
          </span>
          {assessment.anomalyFlag ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#FFFBEB] px-3 py-1 text-xs font-semibold text-[#F59E0B]">
              <AlertTriangleIcon className="h-3.5 w-3.5" />
              ANOMALY REVIEW
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-3 py-1 text-xs font-semibold text-[#10B981]">
              <CheckCircleIcon className="h-3.5 w-3.5" />
              NORMAL PATTERN
            </span>
          )}
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
          <div className="text-xs font-medium text-[#64748B]">Calibrated Credit Score</div>
          <div className="mt-1 font-display text-2xl font-bold text-[#0F294A] tabular-nums">
            {assessment.creditScore}
            <span className="ml-1 text-xs font-medium text-[#64748B]">/ 900</span>
          </div>
        </div>
        <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
          <div className="text-xs font-medium text-[#64748B]">Probability of Default (PD)</div>
          <div className="mt-1 font-display text-2xl font-bold text-[#0F294A] tabular-nums">
            {(assessment.pdScore * 100).toFixed(2)}%
          </div>
        </div>
        <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
          <div className="text-xs font-medium text-[#64748B]">On-Chain Risk Anchor</div>
          <div className="mt-2 truncate font-mono text-xs text-[#0F294A]" title={assessment.assessmentHash}>
            {assessment.assessmentHash}
          </div>
        </div>
      </div>

      <div className="mt-5">
        <div className="mb-3 flex items-center justify-between text-xs font-medium text-[#64748B]">
          <span>Top Feature Contributions (Log-Odds Waterfall)</span>
          <span className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1 text-[#10B981]">
              <span className="h-2 w-2 rounded-full bg-[#10B981]" /> Decreases Risk
            </span>
            <span className="inline-flex items-center gap-1 text-[#EF4444]">
              <span className="h-2 w-2 rounded-full bg-[#EF4444]" /> Increases Risk
            </span>
          </span>
        </div>

        <div className="space-y-2.5">
          {visibleDrivers.map((driver) => {
            const decreasesRisk = driver.direction === 'DECREASES_RISK';
            const widthPct = Math.max(8, Math.round((Math.abs(driver.impact) / maxAbsImpact) * 100));
            return (
              <div key={driver.feature} className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#0F294A]">
                    {driver.label}{' '}
                    <span className="font-normal text-[#64748B] tabular-nums">
                      (val: {typeof driver.value === 'number' ? driver.value.toLocaleString('en-IN') : driver.value})
                    </span>
                  </span>
                  <span
                    className={`font-semibold tabular-nums ${
                      decreasesRisk ? 'text-[#10B981]' : 'text-[#EF4444]'
                    }`}
                  >
                    {driver.impact > 0 ? `+${driver.impact.toFixed(3)}` : driver.impact.toFixed(3)}{' '}
                    ({decreasesRisk ? 'Favorable' : 'Risk Factor'})
                  </span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
                  <div
                    className={`h-full rounded-full transition-all ${
                      decreasesRisk ? 'bg-[#10B981]' : 'bg-[#EF4444]'
                    }`}
                    style={{ width: `${widthPct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <p className="mt-4 rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs leading-relaxed text-[#0F294A]">
        <span className="font-semibold">Summary:</span> {assessment.explanationSummary}
      </p>
      <p className="mt-2 text-[11px] text-[#64748B]">
        Advisory Notice: Scores are generated for underwriting decision support only — protected demographic attributes are strictly excluded.
      </p>
    </div>
  );
};
