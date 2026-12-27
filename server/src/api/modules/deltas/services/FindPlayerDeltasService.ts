import { AsyncResult, complete, errored, isErrored, Result } from '@attio/fetchable';
import prisma from '../../../../prisma';
import { Period, PlayerAnnotationType } from '../../../../types';
import { parsePeriodExpression } from '../../../../utils/shared/parse-period-expression.util';
import { PlayerDeltasMapResponse } from '../../../responses';
import { standardizeUsername } from '../../players/player.utils';
import { calculatePlayerDeltas, emptyPlayerDelta } from '../delta.utils';

type TimeFilter =
  | {
      period: Period | string;
    }
  | {
      minDate: Date;
      maxDate: Date;
    };

export async function findPlayerDeltas(
  username: string,
  timeFilter: TimeFilter
): AsyncResult<
  {
    startsAt: Date | null;
    endsAt: Date | null;
    data: PlayerDeltasMapResponse;
  },
  | { code: 'PLAYER_NOT_FOUND' }
  | { code: 'PLAYER_OPTED_OUT' }
  | { code: 'INVALID_DATE_RANGE' }
  | { code: 'INVALID_PERIOD' }
> {
  if (!('period' in timeFilter) && timeFilter.minDate >= timeFilter.maxDate) {
    return errored({ code: 'INVALID_DATE_RANGE' });
  }

  const player = await prisma.player.findFirst({
    where: {
      username: standardizeUsername(username)
    },
    include: {
      // If fetching by period (not custom time range), the "end" snapshots will always be
      // the player's latest snapshots. So it's cheaper to just pull them from the "latestSnapshot" relation
      latestSnapshot: 'period' in timeFilter,
      annotations: true
    }
  });

  if (player === null) {
    return errored({ code: 'PLAYER_NOT_FOUND' });
  }

  if (player.annotations.some(a => a.type === PlayerAnnotationType.OPT_OUT)) {
    return errored({ code: 'PLAYER_OPTED_OUT' });
  }

  const startDateResult = parseStartDate(timeFilter);

  if (isErrored(startDateResult)) {
    return startDateResult;
  }

  const startSnapshot = await prisma.snapshot.findFirst({
    where: {
      playerId: player.id,
      createdAt: { gte: startDateResult.value }
    },
    orderBy: {
      createdAt: 'asc'
    }
  });

  let endSnapshot = player.latestSnapshot;

  // If couldn't get the end snapshot via db joins, fetch it explicitly
  if (!endSnapshot) {
    endSnapshot = await prisma.snapshot.findFirst({
      where: {
        playerId: player.id,
        createdAt: 'period' in timeFilter ? undefined : { lte: timeFilter.maxDate }
      },
      orderBy: {
        createdAt: 'desc'
      }
    });
  }

  // Player was inactive during this period (no snapshots), return empty deltas
  if (!startSnapshot || !endSnapshot) {
    return complete({
      startsAt: null,
      endsAt: null,
      data: emptyPlayerDelta()
    });
  }

  return complete({
    startsAt: startSnapshot.createdAt,
    endsAt: endSnapshot.createdAt,
    data: calculatePlayerDeltas(startSnapshot, endSnapshot, player)
  });
}

function parseStartDate(timeFilter: TimeFilter): Result<Date, { code: 'INVALID_PERIOD' }> {
  if (!('period' in timeFilter)) {
    return complete(timeFilter.minDate);
  }

  const parsedPeriod = parsePeriodExpression(timeFilter.period);

  if (!parsedPeriod) {
    return errored({ code: 'INVALID_PERIOD' });
  }

  return complete(new Date(Date.now() - parsedPeriod.durationMs));
}
