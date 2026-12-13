"use client";

import { formatNumber, MetricProps } from "@wise-old-man/utils";
import { MetricIconSmall } from "../Icon";
import { cn } from "~/utils/styling";
import { WeightedMetricContribution } from "~/utils/weighted-competition";

export function CompetitionWeightedBreakdown({
  items,
  className,
  totalValue,
}: {
  items: WeightedMetricContribution[];
  className?: string;
  totalValue?: number;
}) {
  return (
    <div className={cn("max-h-64 overflow-y-auto", className)}>
      <div className="mb-1 text-[10px] text-gray-300">
        Metric: raw gain × weight = weighted contribution
      </div>
      {totalValue !== undefined && (
        <div className="mb-1 flex items-center justify-between border-b border-gray-600 pb-1.5 text-xs font-medium tabular-nums text-white">
          <span>Weighted score</span>
          <span>{formatSignedNumber(totalValue)}</span>
        </div>
      )}
      {items.map(({ metric, rawGained, weight, weightedGained }) => (
        <div
          key={metric}
          className="flex items-center justify-between gap-x-4 py-1 text-xs tabular-nums"
        >
          <div className="flex min-w-0 items-center gap-x-2">
            <MetricIconSmall metric={metric} />
            <span className="truncate">{MetricProps[metric].name}</span>
          </div>
          <div className="flex shrink-0 items-center gap-x-1.5">
            <span>{formatSignedNumber(rawGained)}</span>
            <span className="text-gray-300">× {formatNumber(weight, false)}</span>
            <span className="text-gray-300">=</span>
            <span className={cn(weightedGained > 0 && "text-green-500")}>
              {formatSignedNumber(weightedGained)}
            </span>
            {weight === 0 && (
              <span className="ml-1 rounded border border-gray-500 px-1 text-[10px] text-gray-200">
                Excluded
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function formatSignedNumber(value: number) {
  const formatted = formatNumber(value, false);
  return value > 0 ? `+${formatted}` : formatted;
}
