import { Metric, Player } from '../../types';
import { formatPlayerResponse, PlayerResponse } from './player.response';

export interface CompetitionTopHistoryResponse {
  player: PlayerResponse;
  history: Array<{
    value: number;
    date: Date;
    metrics: Array<{
      metric: Metric;
      value: number;
      weight: number;
    }>;
  }>;
}

export function formatCompetitionTopHistoryResponse(
  player: Player,
  history: CompetitionTopHistoryResponse['history']
): CompetitionTopHistoryResponse {
  return {
    player: formatPlayerResponse(player),
    history: history.map(({ value, date, metrics }) => ({
      value,
      date,
      metrics: metrics.map(({ metric, value, weight }) => ({ metric, value, weight }))
    }))
  };
}
