import { AsyncResult, complete, errored } from '@attio/fetchable';
import prisma from '../../../../prisma';
import {
  Competition,
  CompetitionMetric,
  Group,
  Metric,
  Participation,
  Player,
  Snapshot,
  WeightedMetric
} from '../../../../types';
import { MetricDelta } from '../../../../types/metric-delta.type';
import { calculateCompetitionDelta } from '../../../../utils/calculate-competition-delta.util';
import {
  getRequiredSnapshotFields,
  selectRequiredSnapshotFields
} from '../../../../utils/get-required-snapshot-fields.util';
import { standardizeUsername } from '../../players/player.utils';
import { findGroupSnapshots } from '../../snapshots/services/FindGroupSnapshotsService';

type Filter = {
  usernames?: string[];
  minDate?: Date;
  maxDate?: Date;
};

type ReturnType = {
  competition: Competition;
  metrics: CompetitionMetric[];
  group: (Group & { memberCount: number }) | null;
  participations: Array<{
    participation: Participation;
    player: Player;
    deltas: Array<{
      metric: Metric | 'total';
      values: MetricDelta;
      levels: MetricDelta;
    }>;
  }>;
};

export async function fetchCompetitionDetails({
  id,
  metrics,
  filter = {}
}: {
  id: number;
  metrics?: Metric[];
  filter?: Filter;
}): AsyncResult<ReturnType, { code: 'COMPETITION_NOT_FOUND' } | { code: 'INVALID_DATE_RANGE' }> {
  if (filter.minDate && filter.maxDate && filter.minDate >= filter.maxDate) {
    return errored({ code: 'INVALID_DATE_RANGE' });
  }

  const competition = await prisma.competition.findFirst({
    where: {
      id
    },
    include: {
      group: {
        include: {
          _count: {
            select: {
              memberships: true
            }
          }
        }
      },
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

  if (competition === null) {
    return errored({ code: 'COMPETITION_NOT_FOUND' });
  }

  // Deltas can only be calculated from within the competition's own period, so a filter
  // range that doesn't overlap with it has nothing to offer.
  if (
    (filter.minDate && filter.minDate >= competition.endsAt) ||
    (filter.maxDate && filter.maxDate <= competition.startsAt)
  ) {
    return errored({ code: 'INVALID_DATE_RANGE' });
  }

  const competitionMetrics = competition.metrics.map(m => ({
    metric: m.metric,
    weight: m.weight
  }));
  const selectedMetrics =
    metrics?.map(metric => ({
      metric,
      weight: competitionMetrics.find(m => m.metric === metric)?.weight ?? 1
    })) ?? competitionMetrics;

  const participants = calculateParticipantDeltas(
    await fetchParticipantData(
      competition,
      selectedMetrics.map(m => m.metric),
      filter
    ),
    selectedMetrics
  );

  const sortedStandings = participants.sort(
    (a, b) =>
      b.deltas[0].values.gained - a.deltas[0].values.gained ||
      b.deltas[0].values.start - a.deltas[0].values.start ||
      a.player.id - b.player.id
  );

  return complete({
    competition,
    metrics: competition.metrics,
    group: competition.group
      ? {
          ...competition.group,
          memberCount: competition.group._count.memberships
        }
      : null,
    participations: sortedStandings
  });
}

async function fetchParticipantData(
  competition: Competition,
  metrics: Metric[],
  filter: Filter
): Promise<
  Array<
    Participation & {
      player: Player;
      startSnapshot: Snapshot | null;
      endSnapshot: Snapshot | null;
    }
  >
> {
  // Deltas are always bound to the competition's own period, so any filter dates
  // that reach outside of it get clamped into it. The range is guaranteed to overlap
  // with the period, so clamping can never collapse it into a single instant.
  const rangeStart = clampToPeriod(filter.minDate ?? competition.startsAt, competition);
  const rangeEnd = clampToPeriod(filter.maxDate ?? competition.endsAt, competition);

  // If the clamped range still covers the competition's own period, then the participations'
  // cached start/end snapshots already hold the answer, and we can skip querying for them.
  const useCachedStartSnapshots = rangeStart.getTime() === competition.startsAt.getTime();
  const useCachedEndSnapshots = rangeEnd.getTime() === competition.endsAt.getTime();

  const selectedSnapshotFields = selectRequiredSnapshotFields(metrics);

  const participants = await prisma.participation.findMany({
    where: {
      competitionId: competition.id,
      ...(filter.usernames && {
        player: {
          username: {
            in: filter.usernames.map(standardizeUsername)
          }
        }
      })
    },
    include: {
      player: true,
      ...(useCachedStartSnapshots && {
        startSnapshot: {
          select: selectedSnapshotFields
        }
      }),
      ...(useCachedEndSnapshots && {
        endSnapshot: {
          select: selectedSnapshotFields
        }
      })
    }
  });

  const startSnapshotMap = new Map<number, Snapshot>();
  const endSnapshotMap = new Map<number, Snapshot>();

  // Prisma types these relations as always present, but they're only fetched when
  // the flags above are true, so these checks are required.
  for (const p of participants) {
    if (p.startSnapshot) {
      startSnapshotMap.set(p.playerId, p.startSnapshot);
    }

    if (p.endSnapshot) {
      endSnapshotMap.set(p.playerId, p.endSnapshot);
    }
  }

  const startSnapshotPlayerIds = participants
    .filter(p => !useCachedStartSnapshots || !p.startSnapshot)
    .map(p => p.playerId);
  const endSnapshotPlayerIds = participants
    .filter(p => !useCachedEndSnapshots || !p.endSnapshot)
    .map(p => p.playerId);

  const snapshotFields = getRequiredSnapshotFields(metrics);

  const [startSnapshots, endSnapshots] = await Promise.all([
    startSnapshotPlayerIds.length === 0
      ? []
      : findGroupSnapshots(startSnapshotPlayerIds, {
          pick: 'first',
          select: snapshotFields,
          minDate: rangeStart,
          maxDate: rangeEnd
        }),
    endSnapshotPlayerIds.length === 0
      ? []
      : findGroupSnapshots(endSnapshotPlayerIds, {
          pick: 'last',
          select: snapshotFields,
          minDate: rangeStart,
          maxDate: rangeEnd
        })
  ]);

  for (const snapshot of startSnapshots) {
    startSnapshotMap.set(snapshot.playerId, snapshot);
  }

  for (const snapshot of endSnapshots) {
    endSnapshotMap.set(snapshot.playerId, snapshot);
  }

  return participants.map(p => ({
    ...p,
    startSnapshot: startSnapshotMap.get(p.playerId) ?? null,
    endSnapshot: endSnapshotMap.get(p.playerId) ?? null
  }));
}

function clampToPeriod(date: Date, competition: Competition) {
  if (date.getTime() < competition.startsAt.getTime()) {
    return competition.startsAt;
  }

  if (date.getTime() > competition.endsAt.getTime()) {
    return competition.endsAt;
  }

  return date;
}

function calculateParticipantDeltas(
  participants: Array<
    Participation & {
      player: Player;
      startSnapshot: Snapshot | null;
      endSnapshot: Snapshot | null;
    }
  >,
  metrics: WeightedMetric[]
) {
  const includeTotalDeltas = metrics.length > 1;

  return participants.map(p => {
    const { player, startSnapshot, endSnapshot, ...participation } = p;

    if (!startSnapshot || !endSnapshot) {
      const emptyDeltas = [
        ...(includeTotalDeltas ? ['total' as const] : []),
        ...metrics.map(m => m.metric)
      ].map(metric => ({
        metric,
        values: { gained: 0, start: -1, end: -1 },
        levels: { gained: 0, start: -1, end: -1 }
      }));

      return {
        participation,
        player,
        deltas: emptyDeltas
      };
    }

    const deltas: Array<{
      metric: Metric | 'total';
      values: MetricDelta;
      levels: MetricDelta;
    }> = [];

    if (includeTotalDeltas) {
      // Calculate "total" deltas
      const { valuesDiff, levelsDiff } = calculateCompetitionDelta(
        metrics,
        player,
        startSnapshot,
        endSnapshot
      );

      deltas.push({
        metric: 'total',
        values: valuesDiff,
        levels: levelsDiff
      });
    }

    // Calculate deltas for each metric separately
    for (const weightedMetric of metrics) {
      const { valuesDiff, levelsDiff } = calculateCompetitionDelta(
        [weightedMetric],
        player,
        startSnapshot,
        endSnapshot
      );

      deltas.push({
        metric: weightedMetric.metric,
        values: valuesDiff,
        levels: levelsDiff
      });
    }

    return {
      participation,
      player,
      deltas
    };
  });
}
