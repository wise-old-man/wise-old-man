import { AsyncResult, complete, errored } from '@attio/fetchable';
import { jobManager, JobType } from '../../../../jobs';
import prisma from '../../../../prisma';
import { Patron } from '../../../../types';
import { standardizeUsername } from '../../players/player.utils';

export async function claimPatreonBenefits(
  discordId: string,
  username: string | undefined,
  groupId: number | undefined
): AsyncResult<
  Patron,
  | { code: 'NO_USERNAME_OR_GROUP_ID_PROVIDED' }
  | { code: 'PATRON_NOT_FOUND' }
  | { code: 'GROUP_NOT_FOUND' }
  | { code: 'PLAYER_NOT_FOUND' }
  | { code: 'INSUFFICIENT_PATRON_TIER' }
> {
  if (!username && !groupId) {
    return errored({ code: 'NO_USERNAME_OR_GROUP_ID_PROVIDED' });
  }

  const patronage = await prisma.patron.findFirst({
    where: { discordId }
  });

  if (patronage === null) {
    return errored({ code: 'PATRON_NOT_FOUND' });
  }

  if (patronage.tier !== 2 && groupId) {
    return errored({ code: 'INSUFFICIENT_PATRON_TIER' });
  }

  let playerId;

  if (username) {
    const player = await prisma.player.findFirst({
      where: { username: standardizeUsername(username) }
    });

    if (player === null) {
      return errored({ code: 'PLAYER_NOT_FOUND' });
    }

    playerId = player.id;
  }

  if (groupId) {
    const group = await prisma.group.findFirst({
      where: { id: groupId }
    });

    if (group === null) {
      return errored({ code: 'GROUP_NOT_FOUND' });
    }
  }

  const updatedPatron = await prisma.patron.update({
    where: {
      id: patronage.id
    },
    data: {
      groupId: groupId ?? null,
      playerId
    }
  });

  jobManager.add(JobType.SYNC_PATRONS, {});

  return complete(updatedPatron);
}
