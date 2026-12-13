import { AsyncResult, complete, errored } from '@attio/fetchable';
import prisma from '../../../../prisma';
import { Competition, CompetitionMetric, CompetitionStatus, Group } from '../../../../types';

async function findGroupCompetitions(
  groupId: number,
  status?: CompetitionStatus
): AsyncResult<
  Array<{
    competition: Competition & { metrics: CompetitionMetric[]; participantCount: number };
    group: Group & { memberCount: number };
  }>,
  { code: 'GROUP_NOT_FOUND' }
> {
  const group = await prisma.group.findFirst({
    where: { id: groupId },
    include: {
      _count: {
        select: {
          memberships: true
        }
      }
    }
  });

  if (group === null) {
    return errored({ code: 'GROUP_NOT_FOUND' });
  }

  const statusCondition = (() => {
    if (!status) return {};
    const now = new Date();

    if (status === CompetitionStatus.FINISHED) {
      return { endsAt: { lt: now } };
    } else if (status === CompetitionStatus.UPCOMING) {
      return { startsAt: { gt: now } };
    } else {
      return { startsAt: { lt: now }, endsAt: { gt: now } };
    }
  })();

  const competitions = await prisma.competition.findMany({
    where: {
      groupId,
      ...statusCondition
    },
    include: {
      metrics: {
        where: {
          deletedAt: null
        },
        orderBy: {
          createdAt: 'asc'
        }
      }
    }
  });

  const participantCounts = await prisma.participation.groupBy({
    by: ['competitionId'],
    where: {
      competitionId: {
        in: competitions.map(c => c.id)
      }
    },
    _count: true
  });

  const participantCountsMap = new Map(participantCounts.map(p => [p.competitionId, p._count]));

  const sortedCompetitions = sortCompetitions(
    competitions.map(c => {
      return {
        competition: {
          ...c,
          participantCount: participantCountsMap.get(c.id) ?? 0
        },
        group: {
          ...group,
          memberCount: group._count.memberships
        }
      };
    })
  );

  return complete(sortedCompetitions);
}

function sortCompetitions<T extends { competition: Pick<Competition, 'startsAt' | 'endsAt'> }>(
  competitions: T[]
): T[] {
  const finished: T[] = [];
  const upcoming: T[] = [];
  const ongoing: T[] = [];

  competitions.forEach(c => {
    if (c.competition.endsAt.getTime() < Date.now()) {
      finished.push(c);
    } else if (c.competition.startsAt.getTime() < Date.now()) {
      ongoing.push(c);
    } else {
      upcoming.push(c);
    }
  });

  return [
    ...ongoing.sort((a, b) => {
      return a.competition.endsAt.getTime() - b.competition.endsAt.getTime();
    }),
    ...upcoming.sort((a, b) => {
      return a.competition.startsAt.getTime() - b.competition.startsAt.getTime();
    }),
    ...finished.sort((a, b) => {
      return b.competition.endsAt.getTime() - a.competition.endsAt.getTime();
    })
  ];
}

export { findGroupCompetitions };
