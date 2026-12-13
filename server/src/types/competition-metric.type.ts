import { Metric } from './metric.enum';

export interface WeightedMetric {
  metric: Metric;
  weight?: number | { toNumber(): number } | null;
}

export interface CompetitionMetric extends WeightedMetric {
  competitionId: number;
  createdAt: Date;
  deletedAt: Date | null;
}
