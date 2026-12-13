import { useQuery } from "@tanstack/react-query";
import { useCompetitionPageContext } from "~/components/competitions/CompetitionPageContext";
import { convertToWeightedDiffTimeseries } from "~/utils/calcs";
import { useWOMClient } from "./useWOMClient";

export function useCompetitionTopHistory(options: { limit: number; enabled?: boolean }) {
  const { competition, selectedMetric, effectiveMetrics } = useCompetitionPageContext();

  const client = useWOMClient();

  const metrics = selectedMetric === "total" ? effectiveMetrics : [selectedMetric];
  const weights = metrics.map(
    (metric) => competition.metrics.find((m) => m.metric === metric)?.weight ?? 1,
  );

  return useQuery({
    queryKey: ["competition-top-history", competition.id, metrics, weights, options.limit],
    queryFn: () => client.competitions.getCompetitionTopHistory(competition.id, metrics, options.limit),
    select: (topHistory) =>
      topHistory.map((p) => ({
        name: p.player.displayName,
        data: convertToWeightedDiffTimeseries(p.history),
      })),
    enabled: options.enabled === undefined || options.enabled,
    staleTime: 60_000,
  });
}
