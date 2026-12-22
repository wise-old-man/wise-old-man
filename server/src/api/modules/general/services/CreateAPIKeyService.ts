import { createId } from '@paralleldrive/cuid2';
import { jobManager, JobType } from '../../../../jobs';
import prisma from '../../../../prisma';
import { getAPIKeySuffix } from '../general.utils';

export async function createAPIKey(discordId: string, application: string, developer: string) {
  const key = await prisma.$transaction(async tx => {
    // Serialize suffix allocation per Discord user, even across API instances.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${discordId}, 0))`;

    const keys = await tx.apiKey.findMany({ where: { discordId }, select: { id: true } });
    const usedSuffixes = new Set(keys.map(key => getAPIKeySuffix(key.id)));

    for (let attempt = 0; attempt < 10; attempt++) {
      const id = createId();
      if (usedSuffixes.has(getAPIKeySuffix(id))) continue;

      return tx.apiKey.create({ data: { id, application, developer, discordId } });
    }

    throw new Error('Could not generate a unique API key suffix.');
  });

  await jobManager.add(JobType.SYNC_API_KEYS, {});
  return key;
}
