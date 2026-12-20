import { AsyncResult, complete, errored, fromPromise, isErrored } from '@attio/fetchable';
import prisma, { PrismaTypes } from '../../../../prisma';
import { Competition } from '../../../../types';

export async function deleteCompetition(
  id: number
): AsyncResult<Competition, { code: 'COMPETITION_NOT_FOUND' } | { code: 'FAILED_TO_DELETE_COMPETITION' }> {
  const deleteResult = await fromPromise(
    prisma.competition.delete({
      where: { id }
    })
  );

  if (isErrored(deleteResult)) {
    if (
      deleteResult.error instanceof PrismaTypes.PrismaClientKnownRequestError &&
      deleteResult.error.code === 'P2025'
    ) {
      return errored({ code: 'COMPETITION_NOT_FOUND' });
    }

    return errored({ code: 'FAILED_TO_DELETE_COMPETITION' });
  }

  return complete(deleteResult.value);
}
