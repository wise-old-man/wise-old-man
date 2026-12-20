import { AsyncResult, complete, errored, fromPromise, isErrored } from '@attio/fetchable';
import prisma, { PrismaTypes } from '../../../../prisma';
import { Player } from '../../../../types';
import { standardizeUsername } from '../player.utils';

export async function deletePlayer(
  username: string
): AsyncResult<Player, { code: 'PLAYER_NOT_FOUND' } | { code: 'FAILED_TO_DELETE_PLAYER' }> {
  const deleteResult = await fromPromise(
    prisma.player.delete({
      where: {
        username: standardizeUsername(username)
      }
    })
  );

  if (isErrored(deleteResult)) {
    if (
      deleteResult.error instanceof PrismaTypes.PrismaClientKnownRequestError &&
      deleteResult.error.code === 'P2025'
    ) {
      return errored({ code: 'PLAYER_NOT_FOUND' });
    }

    return errored({ code: 'FAILED_TO_DELETE_PLAYER' });
  }

  return complete(deleteResult.value);
}
