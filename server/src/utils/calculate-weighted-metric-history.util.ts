import { Snapshot, WeightedMetric } from '../types';
import { getMetricValueKey } from './get-metric-value-key.util';

export function calculateWeightedMetricHistory(snapshot: Snapshot, metrics: WeightedMetric[]) {
  const metricValues = metrics.map(({ metric, weight }) => ({
    metric,
    value: Number(snapshot[getMetricValueKey(metric)] ?? 0),
    weight: Number(weight ?? 1)
  }));

  const allUnranked = metricValues.every(m => m.value === -1);
  const value = allUnranked
    ? -1
    : metricValues.reduce((sum, m) => sum + (m.value < 0 ? 0 : m.value) * m.weight, 0);

  return { value, metrics: metricValues };
}
