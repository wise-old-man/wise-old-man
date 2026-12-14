"use client";

import { useState } from "react";
import { formatNumber, Metric, MetricProps, MetricType } from "@wise-old-man/utils";
import { MetricIconSmall } from "~/components/Icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "~/components/Tooltip";
import { useCompetitionPageContext } from "./CompetitionPageContext";
import { METRIC_COLOR_MAP } from "~/utils/metrics";

export function CompetitionValueDistribution() {
  const { competition, effectiveMetrics } = useCompetitionPageContext();
  const [isTooltipOpen, setIsTooltipOpen] = useState(false);

  if (effectiveMetrics.length < 2) {
    return null;
  }

  const metricTypes = new Set(effectiveMetrics.map((m) => MetricProps[m].type));
  const metricType = metricTypes.size === 1 ? MetricProps[effectiveMetrics[0]].type : null;

  let total = 0;
  const aggregates = new Map<Metric, number>();

  for (const participant of competition.participations) {
    for (const delta of participant.deltas) {
      const gained = delta.values.gained;

      if (delta.metric === "total") {
        total += gained;
      } else {
        aggregates.set(delta.metric, (aggregates.get(delta.metric) ?? 0) + gained);
      }
    }
  }

  const mappedEntries = Array.from(aggregates.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([metric, value]) => ({
      percent: total > 0 ? (value / total) * 100 : 0,
      metric,
      value,
    }));

  const labels = getLabels(metricType);

  if (total <= 0) {
    return (
      <div className="flex w-full flex-col gap-3 rounded-lg border border-gray-500 bg-gray-800 p-3 shadow-md">
        <span className="text-sm font-medium text-white">{labels.title}</span>
        <span className="text-xs text-gray-200">No gains to show.</span>
      </div>
    );
  }

  return (
    <div className="relative flex w-full flex-col gap-3 rounded-lg border border-gray-500 bg-gray-800 p-3 shadow-md">
      <span className="text-sm font-medium text-white">{labels.title}</span>
      <Tooltip open={isTooltipOpen} onOpenChange={setIsTooltipOpen}>
        <TooltipTrigger
          className="-my-1 w-full py-1"
          onClick={(e) => {
            // Radix closes tooltips on click by default, open it instead so touch devices can see it
            e.preventDefault();
            setIsTooltipOpen(true);
          }}
        >
          <div className="flex h-1.5 w-full gap-x-0.5 overflow-hidden rounded bg-gray-500">
            {mappedEntries.map((e) => (
              <div
                key={e.metric}
                style={{
                  background: METRIC_COLOR_MAP[e.metric],
                  height: `100%`,
                  width: `${e.percent}%`,
                }}
              />
            ))}
          </div>
        </TooltipTrigger>
        <TooltipContent align="start" className="min-w-[15rem] border border-gray-500 p-0">
          <div className="flex flex-col p-2">
            {mappedEntries.map((e) => (
              <div
                key={e.metric}
                className="flex h-7 flex-row items-center justify-between gap-x-6 rounded px-1.5"
              >
                <div className="flex min-w-0 flex-row items-center gap-x-1.5">
                  <MetricIconSmall metric={e.metric} />
                  <span className="truncate text-xs text-white">{MetricProps[e.metric].name}</span>
                </div>
                <span className="shrink-0 text-xs font-medium tabular-nums text-white">
                  {formatNumber(e.value, true)}
                  <span className="ml-1.5 font-normal text-gray-200">
                    ({e.percent.toFixed(1)}%
                    <span className="mx-1 text-base" style={{ color: METRIC_COLOR_MAP[e.metric] }}>
                      ●
                    </span>
                    )
                  </span>
                </span>
              </div>
            ))}
          </div>
          <div className="flex h-9 flex-row items-center justify-between gap-x-6 border-t border-gray-500 px-3.5 text-xs">
            <span className="text-white">Total</span>
            <span className="font-medium tabular-nums text-white">{formatNumber(total, true)}</span>
          </div>
        </TooltipContent>
      </Tooltip>
    </div>
  );
}

function getLabels(metricType: MetricType | null) {
  switch (metricType) {
    case null:
      return {
        title: "Gains distribution",
        description: "Which metrics the gains came from.",
      };
    case MetricType.SKILL:
      return {
        title: "Exp distribution",
        description: "Which skills the gains came from.",
      };
    case MetricType.BOSS:
      return {
        title: "Kills distribution",
        description: "Which bosses the gains came from.",
      };
    case MetricType.ACTIVITY:
      return {
        title: "Score distribution",
        description: "Which activities the gains came from.",
      };
    case MetricType.COMPUTED:
      return {
        title: "Value distribution",
        description: "Which metrics the gains came from.",
      };
  }
}
