import { AsyncResult, complete, errored, isErrored, Result } from '@attio/fetchable';
import prisma from '../../../../prisma';
import { Period } from '../../../../types';
import { parsePeriodExpression } from '../../../../utils/shared/parse-period-expression.util';
import { PlayerDeltasMapResponse } from '../../../responses';
import { standardizeUsername } from '../../players/player.utils';
import { calculatePlayerDeltas, emptyPlayerDelta } from '../delta.utils';

export async function findPlayerDeltas(
  username: string,
  period?: Period | string,
  minDate?: Date,
  maxDate?: Date
): AsyncResult<
  {
    startsAt: Date | null;
    endsAt: Date | null;
    data: PlayerDeltasMapResponse;
  },
  { code: 'PLAYER_NOT_FOUND' } | { code: 'INVALID_DATE_RANGE' } | { code: 'INVALID_PERIOD' }
> {
  if (!period && (!minDate || !maxDate)) {
    return errored({ code: 'INVALID_DATE_RANGE' });
  }

  if (minDate && maxDate && minDate >= maxDate) {
    return errored({ code: 'INVALID_DATE_RANGE' });
  }

  const player = await prisma.player.findFirst({
    where: {
      username: standardizeUsername(username)
    },
    include: {
      // If fetching by period (not custom time range), the "end" snapshots will always be
      // the player's latest snapshots. So it's cheaper to just pull them from the "latestSnapshot" relation
      latestSnapshot: !!period
    }
  });

  if (player === null) {
    return errored({ code: 'PLAYER_NOT_FOUND' });
  }

  const startDateResult = parseStartDate(period, minDate);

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
        createdAt: period ? undefined : { lte: maxDate }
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

function parseStartDate(
  period: Period | string | undefined,
  minDate?: Date
): Result<Date, { code: 'INVALID_DATE_RANGE' } | { code: 'INVALID_PERIOD' }> {
  if (period) {
    const parsedPeriod = parsePeriodExpression(period);

    if (!parsedPeriod) {
      return errored({ code: 'INVALID_PERIOD' as const });
    }

    return complete(new Date(Date.now() - parsedPeriod.durationMs));
  }

  if (!minDate) {
    return errored({ code: 'INVALID_DATE_RANGE' as const });
  }

  return complete(minDate);
}
