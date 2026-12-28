import { AsyncResult, complete, errored } from '@attio/fetchable';
import prisma, { PrismaTypes } from '../../../../prisma';
import { Metric, Period, PlayerAnnotationType, Record } from '../../../../types';
import { standardizeUsername } from '../../players/player.utils';

export async function findPlayerRecords(
  username: string,
  period?: Period,
  metric?: Metric
): AsyncResult<Record[], { code: 'PLAYER_NOT_FOUND' } | { code: 'PLAYER_OPTED_OUT' }> {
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

  const query: PrismaTypes.RecordWhereInput = {
    player: {
      username: standardizeUsername(username)
    }
  };

  if (period) query.period = period;
  if (metric) query.metric = metric;

  const records = await prisma.record.findMany({
    where: { ...query },
    orderBy: { updatedAt: 'desc' }
  });

  return complete(records);
}
