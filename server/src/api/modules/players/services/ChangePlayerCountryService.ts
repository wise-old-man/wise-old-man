import { AsyncResult, complete, errored, fromPromise, isErrored } from '@attio/fetchable';
import prisma, { PrismaTypes } from '../../../../prisma';
import { Country, Player } from '../../../../types';
import { findCountry } from '../../../../utils/shared';
import { standardizeUsername } from '../player.utils';

export async function changePlayerCountry(
  username: string,
  country: string | null
): AsyncResult<
  Player,
  { code: 'PLAYER_NOT_FOUND' } | { code: 'INVALID_COUNTRY' } | { code: 'FAILED_TO_UPDATE_PLAYER' }
> {
  const countryObject = country ? findCountry(country) : null;
  const countryCode = countryObject?.code;

  if (countryObject !== null && !countryCode) {
    return errored({ code: 'INVALID_COUNTRY' });
  }

  if (countryCode && !(countryCode in Country)) {
    return errored({ code: 'INVALID_COUNTRY' });
  }

  const updateResult = await fromPromise(
    prisma.player.update({
      data: {
        country: countryCode ? countryCode : null
      },
      where: {
        username: standardizeUsername(username)
      }
    })
  );

  if (isErrored(updateResult)) {
    if (
      updateResult.error instanceof PrismaTypes.PrismaClientKnownRequestError &&
      updateResult.error.code === 'P2025'
    ) {
      return errored({ code: 'PLAYER_NOT_FOUND' });
    }

    return errored({ code: 'FAILED_TO_UPDATE_PLAYER' });
  }

  return complete(updateResult.value);
}
