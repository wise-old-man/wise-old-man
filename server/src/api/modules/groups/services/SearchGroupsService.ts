import prisma from '../../../../prisma';
import { Group } from '../../../../types';
import { PaginationOptions } from '../../../util/validation';

async function searchGroups(
  name: string | undefined,
  pagination: PaginationOptions
): Promise<
  Array<{
    group: Group;
    memberCount: number;
  }>
> {
  const trimmedName = name?.trim();

  const groups = await prisma.group.findMany({
    where: trimmedName
      ? {
          OR: [
            { name: { contains: trimmedName, mode: 'insensitive' } },
            { description: { contains: trimmedName, mode: 'insensitive' } }
          ]
        }
      : {},
    include: {
      _count: {
        select: {
          memberships: true
        }
      }
    },
    orderBy: [{ score: 'desc' }, { id: 'asc' }],
    take: pagination.limit,
    skip: pagination.offset
  });

  return groups.map(group => {
    return {
      group,
      memberCount: group._count.memberships
    };
  });
}

export { searchGroups };
