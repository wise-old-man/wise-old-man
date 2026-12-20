import { AsyncResult, complete, errored } from '@attio/fetchable';
import prisma, { PrismaTypes } from '../../../../prisma';
import { Metric, Period, Snapshot } from '../../../../types';
import { getMetricRankKey } from '../../../../utils/get-metric-rank-key.util';
import { getMetricValueKey } from '../../../../utils/get-metric-value-key.util';
import { parsePeriodExpression } from '../../../../utils/shared/parse-period-expression.util';
import { standardizeUsername } from '../../players/player.utils';

type Datapoint = {
  value: number;
  rank: number;
  date: Date;
};

export async function findPlayerSnapshotTimeline(
  username: string,
  metric: Metric,
  period?: Period | string,
  minDate?: Date,
  maxDate?: Date
): AsyncResult<
  Array<Datapoint>,
  { code: 'PLAYER_NOT_FOUND' } | { code: 'INVALID_DATE_RANGE' } | { code: 'INVALID_PERIOD' }
> {
  if (minDate && maxDate && minDate >= maxDate) {
    return errored({ code: 'INVALID_DATE_RANGE' });
  }

  const player = await prisma.player.findFirst({
    where: {
      username: standardizeUsername(username)
    }
  });

  if (player === null) {
    return errored({ code: 'PLAYER_NOT_FOUND' });
  }

  const dateQuery: PrismaTypes.SnapshotWhereInput = {};

  if (minDate && maxDate) {
    dateQuery.createdAt = {
      gte: minDate,
      lte: maxDate
    };
  } else if (period) {
    const parsedPeriod = parsePeriodExpression(period);

    if (!parsedPeriod) {
      return errored({ code: 'INVALID_PERIOD' as const });
    }

    dateQuery.createdAt = {
      gte: new Date(Date.now() - parsedPeriod.durationMs),
      lte: new Date()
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
