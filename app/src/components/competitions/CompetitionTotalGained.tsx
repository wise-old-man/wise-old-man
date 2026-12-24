"use client";

import { formatNumber } from "@wise-old-man/utils";
import { MetricIcon } from "../Icon";
import ImageWithFallback from "../ImageWithFallback";
import { useCompetitionPageContext } from "./CompetitionPageContext";
import { cn } from "~/utils/styling";
import { CompetitionWeightedBreakdown } from "./CompetitionWeightedBreakdown";
import { getAggregateWeightedMetricBreakdown, getWeightedMetrics } from "~/utils/weighted-competition";
import { Tooltip, TooltipContent, TooltipTrigger } from "../Tooltip";

export function CompetitionTotalGained() {
  const { competition, effectiveMetrics, selectedMetric } = useCompetitionPageContext();
  const weightedMetrics = getWeightedMetrics(
    competition,
    selectedMetric === "total" ? effectiveMetrics : [selectedMetric],
  );

  const sum = competition.participations.reduce(
    (acc, p) => acc + (p.deltas.find((d) => d.metric === selectedMetric)?.values.gained ?? 0),
    0,
  );

  return (
    <div
      className={cn(
        "relative flex h-20 w-full items-center gap-x-3 overflow-hidden rounded-lg border border-gray-500 px-6 @container",
        selectedMetric === "total" && "bg-gray-800",
      )}
    >
      <ImageWithFallback
        alt={selectedMetric}
        fill
        className="pointer-events-none z-0 object-cover"
        src={`/img/backgrounds/${selectedMetric === "total" ? "overall" : selectedMetric}.png`}
      />
      {selectedMetric !== "total" && (
        <div className="z-1 relative mr-2 hidden shrink-0 scale-125 @[10rem]:block">
          <MetricIcon metric={selectedMetric} />
        </div>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label="Show weighted score breakdown"
            className="z-1 relative flex min-w-0 items-center gap-x-2 text-left"
          >
            <span className="flex min-w-0 flex-col gap-y-0.5">
              <span className="line-clamp-1 text-xs text-gray-100">Weighted score</span>
              <span className="line-clamp-1 text-xl font-medium">{formatNumber(sum)}</span>
            </span>
          </button>
        </TooltipTrigger>
        <TooltipContent className="min-w-[16rem] max-w-lg">
          <CompetitionWeightedBreakdown
            totalValue={sum}
            items={getAggregateWeightedMetricBreakdown(competition.participations, weightedMetrics)}
          />
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
