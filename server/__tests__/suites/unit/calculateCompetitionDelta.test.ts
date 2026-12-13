import { calculateCompetitionDelta } from '../../../src/utils/calculate-competition-delta.util';
import { calculateWeightedMetricHistory } from '../../../src/utils/calculate-weighted-metric-history.util';
import { Metric, Player, PlayerBuild, PlayerStatus, PlayerType, Snapshot } from '../../../src/types';

const player: Player = {
  id: 1,
  username: 'test',
  displayName: 'test',
  type: PlayerType.REGULAR,
  build: PlayerBuild.MAIN,
  status: PlayerStatus.ACTIVE,
  country: null,
  patron: false,
  exp: 0,
  ehp: 0,
  ehb: 0,
  ttm: 0,
  tt200m: 0,
  registeredAt: new Date(0),
  updatedAt: null,
  lastChangedAt: null,
  lastImportedAt: null,
  latestSnapshotDate: null
};

describe('Util - Calculate Competition Delta', () => {
  it('applies each metric weight to its gained value without weighting the start or end values', () => {
    const startSnapshot = {
      zulrahKills: 100,
      vorkathKills: 40
    } as Snapshot;
    const endSnapshot = {
      ...startSnapshot,
      zulrahKills: 110,
      vorkathKills: 50
    };

    const { valuesDiff } = calculateCompetitionDelta(
      [
        { metric: Metric.ZULRAH, weight: 1.5 },
        { metric: Metric.VORKATH, weight: 0.5 }
      ],
      player,
      startSnapshot,
      endSnapshot
    );

    expect(valuesDiff).toEqual({ start: 140, end: 160, gained: 20 });
  });

  describe('Util - Calculate Weighted Metric History', () => {
    it('returns the weighted score and its raw metric values', () => {
      const point = calculateWeightedMetricHistory(
        {
          zulrahKills: 10,
          vorkathKills: 20
        } as Snapshot,
        [
          { metric: Metric.ZULRAH, weight: 1.5 },
          { metric: Metric.VORKATH, weight: 0.5 }
        ]
      );

      expect(point).toEqual({
        value: 25,
        metrics: [
          { metric: Metric.ZULRAH, value: 10, weight: 1.5 },
          { metric: Metric.VORKATH, value: 20, weight: 0.5 }
        ]
      });
    });

    it('keeps a zero-weight score at zero without marking it unranked', () => {
      const point = calculateWeightedMetricHistory({ zulrahKills: 10 } as Snapshot, [
        { metric: Metric.ZULRAH, weight: 0 }
      ]);

      expect(point.value).toBe(0);
      expect(point.metrics[0]).toMatchObject({ metric: Metric.ZULRAH, value: 10, weight: 0 });
    });
  });

  it('allows a zero weight to exclude a metric gain', () => {
    const startSnapshot = { zulrahKills: 100 } as Snapshot;
    const endSnapshot = { ...startSnapshot, zulrahKills: 110 };

    const { valuesDiff } = calculateCompetitionDelta(
      [{ metric: Metric.ZULRAH, weight: 0 }],
      player,
      startSnapshot,
      endSnapshot
    );

    expect(valuesDiff).toEqual({ start: 100, end: 110, gained: 0 });
  });
});
