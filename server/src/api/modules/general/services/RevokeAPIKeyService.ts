import { AsyncResult, complete, errored } from '@attio/fetchable';
import { jobManager, JobType } from '../../../../jobs';
import prisma from '../../../../prisma';
import { ApiKey } from '../../../../types';

export async function revokeAPIKey(
  discordId: string,
  keySuffix: string
): AsyncResult<ApiKey, { code: 'API_KEY_NOT_FOUND' } | { code: 'API_KEY_AMBIGUOUS' }> {
  const matches = await prisma.apiKey.findMany({
    where: { discordId, active: true, id: { endsWith: keySuffix } },
    select: { id: true },
    take: 2
  });

  if (matches.length === 0) return errored({ code: 'API_KEY_NOT_FOUND' });
  if (matches.length > 1) return errored({ code: 'API_KEY_AMBIGUOUS' });

  const [key] = await prisma.apiKey.updateManyAndReturn({
    where: { id: matches[0].id, discordId, active: true },
    data: { active: false }
  });

  if (!key) return errored({ code: 'API_KEY_NOT_FOUND' });

  await jobManager.add(JobType.SYNC_API_KEYS, {});
  return complete(key);
}
