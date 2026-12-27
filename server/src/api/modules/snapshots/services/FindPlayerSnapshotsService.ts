import { AsyncResult, complete, errored } from '@attio/fetchable';
import prisma, { PrismaTypes } from '../../../../prisma';
import { Period, Player, PlayerAnnotationType, Snapshot } from '../../../../types';
import { parsePeriodExpression } from '../../../../utils/shared/parse-period-expression.util';
import { PaginationOptions } from '../../../util/validation';
import { standardizeUsername } from '../../players/player.utils';

type TimeFilter =
  | {
      period: Period | string;
    }
  | {
      minDate: Date;
      maxDate: Date;
    };

export async function findPlayerSnapshots(
  username: string,
  timeFilter?: TimeFilter,
  pagination?: PaginationOptions
): AsyncResult<
  {
    player: Player;
    snapshots: Snapshot[];
  },
  | { code: 'PLAYER_NOT_FOUND' }
  | { code: 'PLAYER_OPTED_OUT' }
  | { code: 'INVALID_PERIOD' }
  | { code: 'INVALID_DATE_RANGE' }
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

  const snapshots = await prisma.snapshot.findMany({
    where: { playerId: player.id, ...dateQuery },
    orderBy: { createdAt: 'desc' },
    take: pagination?.limit,
    skip: pagination?.offset
  });

  return complete({
    player,
    snapshots
  });
}
