import { AsyncResult, complete, errored } from '@attio/fetchable';
import prisma from '../../../../prisma';
import { MemberActivityType, PlayerAnnotation, PlayerAnnotationType } from '../../../../types';
import { eventEmitter, EventType } from '../../../events';
import { standardizeUsername } from '../player.utils';

export async function createPlayerAnnotation(
  username: string,
  annotationType: PlayerAnnotationType
): AsyncResult<PlayerAnnotation, { code: 'PLAYER_NOT_FOUND' } | { code: 'DUPLICATE_PLAYER_ANNOTATION' }> {
  const player = await prisma.player.findUnique({
    where: { username: standardizeUsername(username) },
    include: { annotations: true }
  });

  if (player === null) {
    return errored({ code: 'PLAYER_NOT_FOUND' });
  }

  if (player.annotations.some(a => a.type === annotationType)) {
    return errored({ code: 'DUPLICATE_PLAYER_ANNOTATION' });
  }

  const { annotation, leftGroupIds } = await prisma.$transaction(async tx => {
    let leftGroupIds: number[] = [];

    // If it's an opt out, we remove the profile from any groups and competitions.
    if (annotationType === PlayerAnnotationType.OPT_OUT) {
      const memberships = await tx.membership.findMany({
        where: { playerId: player.id },
        select: { groupId: true, role: true }
      });

      await tx.membership.deleteMany({
        where: {
          playerId: player.id
        }
      });

      await tx.memberActivity.createMany({
        data: memberships.map(m => ({
          playerId: player.id,
          groupId: m.groupId,
          type: MemberActivityType.LEFT,
          role: m.role
        }))
      });

      leftGroupIds = memberships.map(m => m.groupId);

      await tx.group.updateMany({
        where: { id: { in: leftGroupIds } },
        data: { updatedAt: new Date() }
      });

      await tx.participation.deleteMany({
        where: {
          playerId: player.id
        }
      });
    }

    const annotation = await tx.playerAnnotation.create({
      data: {
        playerId: player.id,
        type: annotationType
      }
    });

    return { annotation, leftGroupIds };
  });

  for (const groupId of leftGroupIds) {
    eventEmitter.emit(EventType.GROUP_UPDATED, {
      groupId
    });

    eventEmitter.emit(EventType.GROUP_MEMBERS_LEFT, {
      groupId,
      members: [{ playerId: player.id }]
    });
  }

  return complete(annotation);
}
