import { isErrored } from '@attio/fetchable';
import { Router } from 'express';
import { z } from 'zod';
import { JobType, jobManager } from '../../../jobs';
import prisma from '../../../prisma';
import { CompetitionStatus, Metric, Period, PlayerAnnotationType } from '../../../types';
import { assertNever } from '../../../utils/assert-never.util';
import {
  BadRequestErrorZ,
  ConflictErrorZ,
  ForbiddenErrorZ,
  NotFoundError,
  NotFoundErrorZ,
  RateLimitErrorZ,
  ServerError,
  ServiceUnavailableError
} from '../../errors';
import {
  formatAchievementProgressResponse,
  formatAchievementResponse,
  formatCompetitionResponse,
  formatGroupResponse,
  formatMembershipResponse,
  formatNameChangeResponse,
  formatParticipationResponse,
  formatPlayerAnnotationResponse,
  formatPlayerArchiveResponse,
  formatPlayerCompetitionStandingResponse,
  formatPlayerDetailsResponse,
  formatPlayerResponse,
  formatRecordResponse,
  formatSnapshotResponse
} from '../../responses';
import { checkAdminPermission, detectRuneLiteNameChange } from '../../util/middlewares';
import { executeRequest, validateRequest } from '../../util/routing';
import { getDateSchema, getPaginationSchema, idSchema } from '../../util/validation';
import { findPlayerAchievementProgress } from '../achievements/services/FindPlayerAchievementProgressService';
import { findPlayerAchievements } from '../achievements/services/FindPlayerAchievementsService';
import { findPlayerParticipations } from '../competitions/services/FindPlayerParticipationsService';
import { findPlayerParticipationsStandings } from '../competitions/services/FindPlayerParticipationsStandingsService';
import { findPlayerDeltas } from '../deltas/services/FindPlayerDeltasService';
import { getPlayerEfficiencyMap } from '../efficiency/efficiency.utils';
import { findPlayerMemberships } from '../groups/services/FindPlayerMembershipsService';
import { findPlayerNameChanges } from '../name-changes/services/FindPlayerNameChangesService';
import { findPlayerRecords } from '../records/services/FindPlayerRecordsService';
import { findPlayerSnapshotTimeline } from '../snapshots/services/FindPlayerSnapshotTimelineService';
import { findPlayerSnapshots } from '../snapshots/services/FindPlayerSnapshotsService';
import { rollbackSnapshotMetricValues } from '../snapshots/services/RollbackSnapshotMetricValuesService';
import { rollbackSnapshots } from '../snapshots/services/RollbackSnapshotsService';
import { standardizeUsername } from './player.utils';
import { archivePlayer } from './services/ArchivePlayerService';
import { assertPlayerType } from './services/AssertPlayerTypeService';
import { changePlayerCountry } from './services/ChangePlayerCountryService';
import { createPlayerAnnotation } from './services/CreateAnnotationService';
import { deletePlayerAnnotation } from './services/DeleteAnnotationService';
import { deletePlayer } from './services/DeletePlayerService';
import { fetchPlayerDetails } from './services/FetchPlayerDetailsService';
import { findPlayerArchives } from './services/FindPlayerArchivesService';
import { searchPlayers } from './services/SearchPlayersService';
import { updatePlayer } from './services/UpdatePlayerService';

const router = Router();

router.get(
  '/players/search',
  validateRequest({
    query: z
      .object({
        username: z.string().min(1)
      })
      .merge(getPaginationSchema())
  }),
  executeRequest(async (req, res) => {
    const { username, limit, offset } = req.query;

    const players = await searchPlayers(username, { limit, offset });
    const response = players.map(formatPlayerResponse);

    res.status(200).json(response);
  })
);

router.post(
  '/players/:username',
  detectRuneLiteNameChange,
  (req, res, next) => {
    if (req.body.force) return checkAdminPermission(req, res, next);
    next();
  },
  validateRequest({
    params: z.object({
      username: z.string()
    }),
    body: z.object({
      force: z.optional(z.boolean())
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;
    const { force } = req.body;

    const updateResult = await updatePlayer(username, force);

    if (isErrored(updateResult)) {
      switch (updateResult.error.code) {
        case 'HISCORES_USERNAME_NOT_FOUND':
        case 'INVALID_USERNAME':
          throw new BadRequestErrorZ(updateResult.error);
        case 'PLAYER_IS_RATE_LIMITED': {
          const nextAvailableIn = Math.ceil(
            (60_000 - (Date.now() - updateResult.error.lastUpdatedAt.getTime())) / 1000
          );

          res.set({
            'RateLimit-Limit': 1,
            'RateLimit-Remaining': 0,
            'RateLimit-Reset': nextAvailableIn,
            'Retry-After': nextAvailableIn
          });

          throw new RateLimitErrorZ(updateResult.error);
        }
        case 'HISCORES_SERVICE_UNAVAILABLE':
        case 'HISCORES_UNEXPECTED_ERROR':
          throw new ServiceUnavailableError(updateResult.error);
        case 'PLAYER_IS_BLOCKED':
        case 'PLAYER_OPTED_OUT':
        case 'PLAYER_IS_ARCHIVED':
        case 'PLAYER_IS_FLAGGED':
          throw new ForbiddenErrorZ(updateResult.error);

        default:
          assertNever(updateResult.error);
      }
    }

    const playerDetailsResult = await fetchPlayerDetails(username);

    if (isErrored(playerDetailsResult)) {
      switch (playerDetailsResult.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(playerDetailsResult.error);
        case 'PLAYER_OPTED_OUT':
          throw new ForbiddenErrorZ(playerDetailsResult.error);
        default:
          assertNever(playerDetailsResult.error);
      }
    }

    const response = formatPlayerDetailsResponse(playerDetailsResult.value);

    res.status(updateResult.value.isNew ? 201 : 200).json(response);
  })
);

router.get(
  '/players/:username',
  validateRequest({
    params: z.object({
      username: z.string()
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;

    const playerDetailsResult = await fetchPlayerDetails(username);

    if (isErrored(playerDetailsResult)) {
      switch (playerDetailsResult.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(playerDetailsResult.error);
        case 'PLAYER_OPTED_OUT':
          throw new ForbiddenErrorZ(playerDetailsResult.error);
        default:
          assertNever(playerDetailsResult.error);
      }
    }

    const response = formatPlayerDetailsResponse(playerDetailsResult.value);

    res.status(200).json(response);
  })
);

router.get(
  '/players/id/:id',
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    // Find the username for this player ID.
    const player = await prisma.player.findFirst({
      where: { id },
      select: { username: true }
    });

    if (!player) {
      throw new NotFoundErrorZ({ code: 'PLAYER_NOT_FOUND' });
    }

    const playerDetailsResult = await fetchPlayerDetails(player.username);

    if (isErrored(playerDetailsResult)) {
      switch (playerDetailsResult.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(playerDetailsResult.error);
        case 'PLAYER_OPTED_OUT':
          throw new ForbiddenErrorZ(playerDetailsResult.error);
        default:
          assertNever(playerDetailsResult.error);
      }
    }

    const response = formatPlayerDetailsResponse(playerDetailsResult.value);

    res.status(200).json(response);
  })
);

router.post(
  '/players/:username/assert-type',
  validateRequest({
    params: z.object({
      username: z.string()
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;

    const player = await prisma.player.findFirst({
      where: { username: standardizeUsername(username) },
      include: { annotations: true }
    });

    if (player === null) {
      throw new NotFoundError('Player not found.');
    }

    if (player.annotations.some(a => a.type === PlayerAnnotationType.OPT_OUT)) {
      throw new ForbiddenErrorZ({ code: 'PLAYER_OPTED_OUT' });
    }

    const assertionResult = await assertPlayerType(player);

    if (isErrored(assertionResult)) {
      throw new ServerError('Failed to assert player type.');
    }

    const response = {
      changed: assertionResult.value.changed,
      player: formatPlayerResponse(
        assertionResult.value.changed ? assertionResult.value.updatedPlayer : player
      )
    };

    res.status(200).json(response);
  })
);

router.put(
  '/players/:username/country',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      username: z.string()
    }),
    body: z.object({
      country: z.string().min(2).or(z.null())
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;
    const { country } = req.body;

    const result = await changePlayerCountry(username, country);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'INVALID_COUNTRY':
          throw new BadRequestErrorZ(result.error);
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'FAILED_TO_UPDATE_PLAYER':
          throw result.error;
        default:
          assertNever(result.error);
      }
    }

    const response = formatPlayerResponse(result.value);

    res.status(200).json(response);
  })
);

router.post(
  '/players/:username/rollback',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      username: z.string()
    }),
    body: z.object({
      untilLastChange: z.optional(z.boolean())
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;
    const { untilLastChange } = req.body;

    const player = await prisma.player.findFirst({
      where: { username: standardizeUsername(username) }
    });

    if (!player) {
      throw new NotFoundError('Player not found.');
    }

    const rollbackResult = await rollbackSnapshots(
      player.id,
      untilLastChange && player.lastChangedAt ? new Date(player.lastChangedAt.getTime() + 1000) : undefined
    );

    if (isErrored(rollbackResult)) {
      switch (rollbackResult.error.code) {
        case 'NO_SNAPSHOTS_TO_DELETE':
          throw new BadRequestErrorZ(rollbackResult.error);
        case 'FAILED_TO_ROLLBACK_SNAPSHOTS':
          throw rollbackResult.error;
        default:
          assertNever(rollbackResult.error);
      }
    }

    const updateResult = await updatePlayer(username);

    if (isErrored(updateResult)) {
      throw new ServerError('Failed to update player after rollback.');
    }

    jobManager.add(JobType.SCHEDULE_FLAGGED_PLAYER_REVIEW, {}, { delay: 5_000 });

    res.status(200).json({
      message: `Successfully rolled back player: ${updateResult.value.player.displayName}`
    });
  })
);

router.post(
  '/players/:username/rollback-snapshot-metric-values',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      username: z.string()
    }),
    body: z.object({
      metric: z.nativeEnum(Metric)
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;
    const { metric } = req.body;

    const rollbackResult = await rollbackSnapshotMetricValues(username, metric);

    if (isErrored(rollbackResult)) {
      switch (rollbackResult.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(rollbackResult.error);
        default:
          throw new ServerError('Failed to rollback snapshot metric values');
      }
    }

    const updateResult = await updatePlayer(username);

    if (isErrored(updateResult)) {
      throw new ServerError('Failed to update player after rollback.');
    }

    jobManager.add(JobType.SCHEDULE_FLAGGED_PLAYER_REVIEW, {}, { delay: 5_000 });

    res.status(200).json({
      message: `Successfully rolled back ${rollbackResult.value.count} snapshot(s) (${metric}) values`
    });
  })
);

router.post(
  '/players/:username/archive',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      username: z.string()
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;

    const player = await prisma.player.findFirst({
      where: { username: standardizeUsername(username) }
    });

    if (!player) {
      throw new NotFoundError('Player not found.');
    }

    const { archivedPlayer } = await archivePlayer(player);

    try {
      await updatePlayer(username);
    } catch (_e) {
      throw new ServerError('Failed to update new player post-archive.');
    }

    jobManager.add(JobType.SCHEDULE_FLAGGED_PLAYER_REVIEW, {}, { delay: 5_000 });

    const response = formatPlayerResponse(archivedPlayer);

    res.status(200).json(response);
  })
);

router.delete(
  '/players/:username',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      username: z.string()
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;

    const result = await deletePlayer(username);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'FAILED_TO_DELETE_PLAYER':
          throw result.error;
        default:
          assertNever(result.error);
      }
    }

    res.status(200).json({
      message: `Successfully deleted player: ${result.value.displayName}`
    });
  })
);

router.get(
  '/players/:username/snapshots',
  validateRequest({
    params: z.object({
      username: z.string()
    }),
    query: z
      .object({
        period: z.optional(z.nativeEnum(Period).or(z.string())),
        startDate: z.optional(getDateSchema('startDate')),
        endDate: z.optional(getDateSchema('endDate'))
      })
      .merge(getPaginationSchema(200))
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;
    const { period, startDate, endDate, ...pagination } = req.query;

    const timeFilter =
      startDate && endDate
        ? {
            minDate: startDate,
            maxDate: endDate
          }
        : period
          ? { period }
          : undefined;

    const result = await findPlayerSnapshots(username, timeFilter, pagination);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'INVALID_PERIOD':
        case 'INVALID_DATE_RANGE':
          throw new BadRequestErrorZ(result.error);
        case 'PLAYER_OPTED_OUT':
          throw new ForbiddenErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const { player, snapshots } = result.value;

    const response = snapshots.map(snapshot =>
      formatSnapshotResponse(snapshot, getPlayerEfficiencyMap(snapshot, player))
    );

    res.status(200).json(response);
  })
);

router.get(
  '/players/:username/snapshots/timeline',
  validateRequest({
    params: z.object({
      username: z.string()
    }),
    query: z.object({
      metric: z.nativeEnum(Metric),
      period: z.optional(z.nativeEnum(Period).or(z.string())),
      startDate: z.optional(getDateSchema('startDate')),
      endDate: z.optional(getDateSchema('endDate'))
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;
    const { metric, period, startDate, endDate } = req.query;

    const timeFilter =
      startDate && endDate
        ? {
            minDate: startDate,
            maxDate: endDate
          }
        : period
          ? { period }
          : undefined;

    const result = await findPlayerSnapshotTimeline(username, metric, timeFilter);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'PLAYER_OPTED_OUT':
          throw new ForbiddenErrorZ(result.error);
        case 'INVALID_PERIOD':
        case 'INVALID_DATE_RANGE':
          throw new BadRequestErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    res.status(200).json(result.value);
  })
);

router.get(
  '/players/:username/archives',
  validateRequest({
    params: z.object({
      username: z.string()
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;

    const result = await findPlayerArchives(username);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'PLAYER_OPTED_OUT':
          throw new ForbiddenErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const response = result.value.map(a => ({
      ...formatPlayerArchiveResponse(a.archive),
      player: formatPlayerResponse(a.player)
    }));

    res.status(200).json(response);
  })
);

router.get(
  '/players/:username/groups',
  validateRequest({
    params: z.object({
      username: z.string()
    }),
    query: getPaginationSchema()
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;
    const { limit, offset } = req.query;

    const result = await findPlayerMemberships(username, { limit, offset });

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'PLAYER_OPTED_OUT':
          throw new ForbiddenErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const response = result.value.map(m => ({
      ...formatMembershipResponse(m.membership),
      group: formatGroupResponse(m.group, m.group.memberCount)
    }));

    res.status(200).json(response);
  })
);

router.get(
  '/players/:username/competitions',
  validateRequest({
    params: z.object({
      username: z.string()
    }),
    query: z.object({
      status: z.optional(z.nativeEnum(CompetitionStatus))
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;
    const { status } = req.query;

    const result = await findPlayerParticipations(username, status);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'PLAYER_OPTED_OUT':
          throw new ForbiddenErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const response = result.value.map(p => ({
      ...formatParticipationResponse(p.participation),
      competition: formatCompetitionResponse(p.competition, p.group)
    }));

    res.status(200).json(response);
  })
);

router.get(
  '/players/:username/competitions/standings',
  validateRequest({
    params: z.object({
      username: z.string()
    }),
    query: z.object({
      status: z.enum([CompetitionStatus.ONGOING, CompetitionStatus.FINISHED])
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;
    const { status } = req.query;

    const result = await findPlayerParticipationsStandings(username, status);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'PLAYER_OPTED_OUT':
          throw new ForbiddenErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const response = result.value.map(s =>
      formatPlayerCompetitionStandingResponse(
        s.participation,
        s.competition,
        s.group,
        s.progress,
        s.levels,
        s.rank
      )
    );

    res.status(200).json(response);
  })
);

router.get(
  '/players/:username/names',
  validateRequest({
    params: z.object({
      username: z.string()
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;

    const result = await findPlayerNameChanges(username);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'PLAYER_OPTED_OUT':
          throw new ForbiddenErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const response = result.value.map(formatNameChangeResponse);

    res.status(200).json(response);
  })
);

router.get(
  '/players/:username/gained',
  validateRequest({
    params: z.object({
      username: z.string()
    }),
    query: z.union([
      z.object({
        period: z.nativeEnum(Period).or(z.string())
      }),
      z.object({
        startDate: getDateSchema('startDate'),
        endDate: getDateSchema('endDate')
      })
    ])
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;

    const result = await findPlayerDeltas(
      username,
      'period' in req.query
        ? req.query
        : {
            minDate: req.query.startDate,
            maxDate: req.query.endDate
          }
    );

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'INVALID_PERIOD':
        case 'INVALID_DATE_RANGE':
          throw new BadRequestErrorZ(result.error);
        case 'PLAYER_OPTED_OUT':
          throw new ForbiddenErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    res.status(200).json(result.value);
  })
);

router.get(
  '/players/:username/records',
  validateRequest({
    params: z.object({
      username: z.string()
    }),
    query: z.object({
      metric: z.optional(z.nativeEnum(Metric)),
      period: z.optional(z.nativeEnum(Period))
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;
    const { metric, period } = req.query;

    const result = await findPlayerRecords(username, period, metric);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'PLAYER_OPTED_OUT':
          throw new ForbiddenErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const response = result.value.map(formatRecordResponse);

    res.status(200).json(response);
  })
);

router.get(
  '/players/:username/achievements',
  validateRequest({
    params: z.object({
      username: z.string()
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;

    const result = await findPlayerAchievements(username);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'PLAYER_OPTED_OUT':
          throw new ForbiddenErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const response = result.value.map(formatAchievementResponse);

    res.status(200).json(response);
  })
);

router.get(
  '/players/:username/achievements/progress',
  validateRequest({
    params: z.object({
      username: z.string()
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;

    const result = await findPlayerAchievementProgress(username);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'PLAYER_OPTED_OUT':
          throw new ForbiddenErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const response = result.value.map(formatAchievementProgressResponse);

    res.status(200).json(response);
  })
);

router.post(
  '/players/:username/annotation',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      username: z.string().min(1)
    }),
    body: z.object({
      annotationType: z.nativeEnum(PlayerAnnotationType)
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;
    const { annotationType } = req.body;

    const result = await createPlayerAnnotation(username, annotationType);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'DUPLICATE_PLAYER_ANNOTATION':
          throw new ConflictErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const response = formatPlayerAnnotationResponse(result.value);

    res.status(201).json(response);
  })
);

router.delete(
  '/players/:username/annotation',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      username: z.string().min(1)
    }),
    body: z.object({
      annotationType: z.nativeEnum(PlayerAnnotationType)
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;
    const { annotationType } = req.body;

    const result = await deletePlayerAnnotation(username, annotationType);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
        case 'PLAYER_ANNOTATION_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    res.status(200).json(`Annotation ${result.value.type} deleted for player ${username}`);
  })
);

export default router;
