import { AsyncResult, complete, errored } from '@attio/fetchable';
import prisma from '../../../../prisma';
import { MemberActivity, Player } from '../../../../types';
import { PaginationOptions } from '../../../util/validation';

export async function fetchGroupActivity(
  groupId: number,
  pagination: PaginationOptions
): AsyncResult<Array<{ activity: MemberActivity; player: Player }>, { code: 'GROUP_NOT_FOUND' }> {
  const group = await prisma.group.findFirst({
    where: { id: groupId, deletedAt: null }
  });

  if (group === null) {
    return errored({ code: 'GROUP_NOT_FOUND' });
  }

  const activities = await prisma.memberActivity.findMany({
    where: {
      groupId
    },
    include: {
      player: true
    },
    orderBy: {
      createdAt: 'desc'
    },
    take: pagination.limit,
    skip: pagination.offset
  });

  if (!activities || activities.length === 0) {
    return complete([]);
  }

  return complete(
    activities.map(({ player, ...activity }) => ({
      activity,
      player
    }))
  );
}
