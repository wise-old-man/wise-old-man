import { AsyncResult, complete, errored } from '@attio/fetchable';
import prisma, { PrismaTypes } from '../../../../prisma';
import { Metric, Period, PlayerAnnotationType, Snapshot } from '../../../../types';
import { getMetricRankKey } from '../../../../utils/get-metric-rank-key.util';
import { getMetricValueKey } from '../../../../utils/get-metric-value-key.util';
import { parsePeriodExpression } from '../../../../utils/shared/parse-period-expression.util';
import { standardizeUsername } from '../../players/player.utils';

type Datapoint = {
  value: number;
  rank: number;
  date: Date;
};

type TimeFilter =
  | {
      period: Period | string;
    }
  | {
      minDate: Date;
      maxDate: Date;
    };

export async function findPlayerSnapshotTimeline(
  username: string,
  metric: Metric,
  timeFilter?: TimeFilter
): AsyncResult<
  Array<Datapoint>,
  | { code: 'PLAYER_NOT_FOUND' }
  | { code: 'PLAYER_OPTED_OUT' }
  | { code: 'INVALID_DATE_RANGE' }
  | { code: 'INVALID_PERIOD' }
> {
  if (timeFilter && !('period' in timeFilter) && timeFilter.minDate >= timeFilter.maxDate) {
    return errored({ code: 'INVALID_DATE_RANGE' });
  }

  const player = await prisma.player.findFirst({
    where: {
      username: standardizeUsername(username)
    },
    include: {
      annotations: true
    }
  });

  if (player === null) {
    return errored({ code: 'PLAYER_NOT_FOUND' });
  }

  if (player.annotations.some(a => a.type === PlayerAnnotationType.OPT_OUT)) {
    return errored({ code: 'PLAYER_OPTED_OUT' });
  }

  const dateQuery: PrismaTypes.SnapshotWhereInput = {};

  if (timeFilter && 'period' in timeFilter) {
    const parsedPeriod = parsePeriodExpression(timeFilter.period);

    if (!parsedPeriod) {
      return errored({ code: 'INVALID_PERIOD' });
    }

    dateQuery.createdAt = {
      gte: new Date(Date.now() - parsedPeriod.durationMs),
      lte: new Date()
    };
  } else if (timeFilter) {
    dateQuery.createdAt = {
      gte: timeFilter.minDate,
      lte: timeFilter.maxDate
    };
  }

  const metricRankKey = getMetricRankKey(metric);
  const metricValueKey = getMetricValueKey(metric);

  const snapshots = (await prisma.snapshot.findMany({
    select: {
      [metricValueKey]: true,
      [metricRankKey]: true,
      createdAt: true
    },
    where: { playerId: player.id, ...dateQuery },
    orderBy: { createdAt: 'desc' }
  })) as unknown as Snapshot[];

  const history = snapshots.map(snapshot => {
    return {
      value: snapshot[metricValueKey],
      rank: snapshot[metricRankKey],
      date: snapshot.createdAt
    };
  });

  return complete(history);
}
