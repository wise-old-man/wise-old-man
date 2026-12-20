import { AsyncResult, complete, errored } from '@attio/fetchable';
import prisma, { PrismaTypes } from '../../../../prisma';
import { Metric, Period, Record } from '../../../../types';
import { standardizeUsername } from '../../players/player.utils';

export async function findPlayerRecords(
  username: string,
  period?: Period,
  metric?: Metric
): AsyncResult<Record[], { code: 'PLAYER_NOT_FOUND' }> {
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

  if (records.length === 0) {
    const player = await prisma.player.findFirst({
      where: { username: standardizeUsername(username) }
    });

    if (player === null) {
      return errored({ code: 'PLAYER_NOT_FOUND' });
    }
  }

  return complete(records);
}
