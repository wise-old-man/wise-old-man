import { AsyncResult, complete, errored } from '@attio/fetchable';
import prisma from '../../../../prisma';
import { Player, PlayerArchive } from '../../../../types';
import { standardizeUsername } from '../player.utils';

export async function findPlayerArchives(username: string): AsyncResult<
  Array<{
    archive: PlayerArchive;
    player: Player;
  }>,
  { code: 'PLAYER_NOT_FOUND' }
> {
  const archives = await prisma.playerArchive.findMany({
    where: {
      previousUsername: standardizeUsername(username),
      restoredAt: null
    },
    include: {
      player: true
    },
    orderBy: { createdAt: 'desc' }
  });

  if (archives.length === 0) {
    const player = await prisma.player.findFirst({
      where: {
        username: standardizeUsername(username)
      }
    });

    if (player === null) {
      return errored({ code: 'PLAYER_NOT_FOUND' });
    }
  }

  return complete(
    archives.map(({ player, ...archive }) => ({
      archive,
      player
    }))
  );
}
