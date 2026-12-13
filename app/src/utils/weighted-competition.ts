import { CompetitionDetailsResponse, Metric, MetricDelta } from "@wise-old-man/utils";

type Participation = CompetitionDetailsResponse["participations"][number];

export interface WeightedMetric {
  metric: Metric;
  weight: number;
}

export interface WeightedMetricContribution extends WeightedMetric {
  rawGained: number;
  weightedGained: number;
}

export function getWeightedMetrics(
  competition: CompetitionDetailsResponse,
  metrics: Metric[],
): WeightedMetric[] {
  return metrics.map((metric) => ({
    metric,
    weight: competition.metrics.find((m) => m.metric === metric)?.weight ?? 1,
  }));
}

export function getWeightedMetricBreakdown(
  deltas: Participation["deltas"],
  metrics: WeightedMetric[],
): WeightedMetricContribution[] {
  return metrics
    .flatMap(({ metric, weight }) => {
      const delta = deltas.find((d) => d.metric === metric);

      if (!delta) return [];

      return [
        {
          metric,
          weight,
          rawGained: getRawGained(metric, delta.values),
          weightedGained: delta.values.gained,
        },
      ];
    })
    .sort((a, b) => b.weightedGained - a.weightedGained);
}

export function getAggregateWeightedMetricBreakdown(
  participations: Participation[],
  metrics: WeightedMetric[],
): WeightedMetricContribution[] {
  return metrics
    .map(({ metric, weight }) => {
      const metricDeltas = participations.flatMap((participation) => {
        const delta = participation.deltas.find((d) => d.metric === metric);
        return delta ? [delta.values] : [];
      });

      return {
        metric,
        weight,
        rawGained: metricDeltas.reduce((sum, values) => sum + getRawGained(metric, values), 0),
        weightedGained: metricDeltas.reduce((sum, values) => sum + values.gained, 0),
      };
    })
    .sort((a, b) => b.weightedGained - a.weightedGained);
}

function getRawGained(metric: Metric, values: MetricDelta) {
  if (values.end < 0 || (metric === Metric.OVERALL && values.start < 0)) return 0;
  return Math.max(0, values.end - Math.max(0, values.start));
}
