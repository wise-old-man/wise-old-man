import { AsyncResult, complete, isErrored } from '@attio/fetchable';
import prisma from '../../../../prisma';
import { Metric, Player, Snapshot } from '../../../../types';
import { calculateWeightedMetricHistory } from '../../../../utils/calculate-weighted-metric-history.util';
import { getMetricValueKey } from '../../../../utils/get-metric-value-key.util';
import { CompetitionTopHistoryResponse } from '../../../responses/competition-top-history.response';
import { fetchCompetitionDetails } from './FetchCompetitionDetailsService';

export async function fetchCompetitionTopHistory({
  id,
  metrics,
  limit
}: {
  id: number;
  metrics?: Metric[];
  limit: number;
}): AsyncResult<
  Array<{
    player: Player;
    history: CompetitionTopHistoryResponse['history'];
  }>,
  { code: 'COMPETITION_NOT_FOUND' } | { code: 'INVALID_DATE_RANGE' }
> {
  const detailsResult = await fetchCompetitionDetails({
    id,
    metrics
  });

  if (isErrored(detailsResult)) {
    return detailsResult;
  }

  const { competition, participations, metrics: competitionMetrics } = detailsResult.value;

  const topPlayers = participations.slice(0, limit).map(p => p.player);
  const weightedMetrics = (metrics ?? competitionMetrics.map(m => m.metric)).map(metric => ({
    metric,
    weight: Number(competitionMetrics.find(m => m.metric === metric)?.weight ?? 1)
  }));
  const metricValueKeys = weightedMetrics.map(({ metric }) => metric);

  const snapshots = (await prisma.snapshot.findMany({
    where: {
      playerId: {
        in: topPlayers.map(t => t.id)
      },
      createdAt: {
        gte: competition.startsAt,
        lte: competition.endsAt
      }
    },
    select: {
      playerId: true,
      createdAt: true,
      ...Object.fromEntries(metricValueKeys.map(metric => [getMetricValueKey(metric), true]))
    }
  })) as unknown as Snapshot[];

  const playerSnapshotMap = new Map<number, Snapshot[]>();

  snapshots.forEach(snapshot => {
    const playerSnapshots = playerSnapshotMap.get(snapshot.playerId);
    if (playerSnapshots) {
      playerSnapshots.push(snapshot);
    } else {
      playerSnapshotMap.set(snapshot.playerId, [snapshot]);
    }
  });

  return complete(
    topPlayers.map(player => {
      const snapshots = playerSnapshotMap.get(player.id) || [];

      const history = snapshots
        .map(s => {
          return {
            ...calculateWeightedMetricHistory(s, weightedMetrics),
            date: s.createdAt
          };
        })
        .sort((a, b) => b.date.getTime() - a.date.getTime());

      return { player, history };
    })
  );
}
