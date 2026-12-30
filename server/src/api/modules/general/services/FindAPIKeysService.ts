import prisma from '../../../../prisma';

export function findAPIKeys(discordId: string) {
  return prisma.apiKey.findMany({
    where: { discordId },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }]
  });
}
