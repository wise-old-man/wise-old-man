import { isErrored } from '@attio/fetchable';
import { NextFunction, Request, Response, Router } from 'express';
import { z } from 'zod';
import { logger } from '../../../services/logger.service';
import { CompetitionCSVTableType, CompetitionStatus, CompetitionType, Metric } from '../../../types';
import { assertNever } from '../../../utils/assert-never.util';
import { BadRequestErrorZ, ForbiddenErrorZ, NotFoundErrorZ } from '../../errors';
import {
  formatCompetitionTopHistoryResponse,
  formatCompetitionDetailsResponse,
  formatCompetitionResponse
} from '../../responses';
import { checkAdminPermission, checkCompetitionVerificationCode } from '../../util/middlewares';
import { getRequestIpHash } from '../../util/request';
import { executeRequest, validateRequest } from '../../util/routing';
import {
  getDateSchema,
  getPaginationSchema,
  idSchema,
  queryParamMetricsArray,
  queryParamStringArray,
  teamSchema
} from '../../util/validation';
import { addParticipants } from './services/AddParticipantsService';
import { addTeams } from './services/AddTeamsService';
import { createCompetition } from './services/CreateCompetitionService';
import { deleteCompetition } from './services/DeleteCompetitionService';
import { editCompetition } from './services/EditCompetitionService';
import { fetchCompetitionCSV } from './services/FetchCompetitionCSVService';
import { fetchCompetitionDetails } from './services/FetchCompetitionDetailsService';
import { fetchCompetitionTopHistory } from './services/FetchTopHistoryService';
import { removeParticipants } from './services/RemoveParticipantsService';
import { removeTeams } from './services/RemoveTeamsService';
import { resetCompetitionCode } from './services/ResetCompetitionCodeService';
import { searchCompetitions } from './services/SearchCompetitionsService';
import { toggleCompetitionVisibility } from './services/ToggleCompetitionVisibilityService';
import { updateAllParticipants } from './services/UpdateAllParticipantsService';

const router = Router();

router.get(
  '/competitions',
  validateRequest({
    query: z
      .object({
        title: z.optional(z.string()),
        /**
         * @deprecated Use `metrics` instead
         */
        metric: z.optional(z.nativeEnum(Metric)),
        metrics: z.optional(queryParamMetricsArray),
        type: z.optional(z.nativeEnum(CompetitionType)),
        status: z.optional(z.nativeEnum(CompetitionStatus))
      })
      .merge(getPaginationSchema())
  }),
  executeRequest(async (req, res) => {
    const { title, metric, metrics, type, status, limit, offset } = req.query;

    const result = await searchCompetitions(
      {
        title,
        metrics: metric ? [metric] : metrics,
        type,
        status
      },
      {
        limit,
        offset
      }
    );

    const response = result.map(c => formatCompetitionResponse(c.competition, c.group));

    res.status(200).json(response);
  })
);

router.post(
  '/competitions',
  (req: Request, _res: Response, next: NextFunction) => {
    // Temporary middleware to support both `metric` and `metrics` properties in the request body.
    if (req.body.metrics !== undefined) {
      return next();
    }

    if (req.body.metric === undefined) {
      return next(
        new BadRequestErrorZ({
          code: 'VALIDATION_ERROR',
          message: "Parameter 'metric' is undefined."
        })
      );
    }

    const parsed = z.nativeEnum(Metric).safeParse(req.body.metric);

    if (!parsed.success) {
      return next(
        new BadRequestErrorZ({
          code: 'VALIDATION_ERROR',
          message: "Invalid enum value for 'metric'."
        })
      );
    }

    req.body.metrics = [{ metric: parsed.data, weight: 1 }];

    next();
  },
  validateRequest({
    body: z.object({
      title: z.string().min(1).max(50),
      metrics: z
        .array(
          z.object({
            metric: z.nativeEnum(Metric),
            weight: z.number().min(0)
          })
        )
        .min(1),
      startsAt: getDateSchema('startsAt'),
      endsAt: getDateSchema('endsAt'),
      groupId: z.optional(idSchema),
      groupVerificationCode: z.optional(z.string()),
      participants: z.optional(z.array(z.string())),
      teams: z.optional(z.array(teamSchema))
    })
  }),
  executeRequest(async (req, res) => {
    const ipHash = getRequestIpHash(req);

    const createResult = await createCompetition(req.body, ipHash);

    if (isErrored(createResult)) {
      switch (createResult.error.code) {
        case 'COMPETITION_START_DATE_AFTER_END_DATE':
        case 'COMPETITION_DATES_IN_THE_PAST':
        case 'PARTICIPANTS_AND_GROUP_MUTUALLY_EXCLUSIVE':
        case 'PARTICIPANTS_AND_TEAMS_MUTUALLY_EXCLUSIVE':
          throw new BadRequestErrorZ(createResult.error);
        case 'OPTED_OUT_PARTICIPANTS_FOUND':
          throw new ForbiddenErrorZ(createResult.error);
        case 'FAILED_TO_VALIDATE_PARTICIPANTS': {
          switch (createResult.error.subError.code) {
            case 'INVALID_USERNAMES_FOUND':
            case 'DUPLICATE_USERNAMES_FOUND':
              throw new BadRequestErrorZ(createResult.error.subError);
            default:
              throw assertNever(createResult.error.subError);
          }
        }
        case 'FAILED_TO_VALIDATE_TEAMS': {
          switch (createResult.error.subError.code) {
            case 'INVALID_USERNAMES_FOUND':
            case 'DUPLICATE_USERNAMES_FOUND':
            case 'DUPLICATE_TEAM_NAMES_FOUND':
              throw new BadRequestErrorZ(createResult.error.subError);
            default:
              throw assertNever(createResult.error.subError);
          }
        }
        case 'FAILED_TO_VERIFY_GROUP_VERIFICATION_CODE': {
          switch (createResult.error.subError.code) {
            case 'GROUP_NOT_FOUND':
              throw new NotFoundErrorZ(createResult.error.subError);
            case 'MISSING_GROUP_VERIFICATION_CODE':
              throw new BadRequestErrorZ(createResult.error.subError);
            case 'INCORRECT_GROUP_VERIFICATION_CODE':
              throw new ForbiddenErrorZ(createResult.error.subError);
            default:
              throw assertNever(createResult.error.subError);
          }
        }
        case 'FAILED_TO_CREATE_COMPETITION':
        case 'FAILED_TO_GENERATE_VERIFICATION_CODE':
          throw createResult.error;
        default:
          assertNever(createResult.error);
      }
    }

    const { competition, verificationCode } = createResult.value;

    logger.info(`Created competition ${competition.id}`, {
      timestamp: new Date().toISOString(),
      ipHash
    });

    const detailsResult = await fetchCompetitionDetails({ id: competition.id });

    if (isErrored(detailsResult)) {
      switch (detailsResult.error.code) {
        case 'COMPETITION_NOT_FOUND':
          throw new NotFoundErrorZ(detailsResult.error);
        case 'INVALID_DATE_RANGE':
          throw new BadRequestErrorZ(detailsResult.error);
        default:
          assertNever(detailsResult.error);
      }
    }

    const response = {
      verificationCode: verificationCode,
      competition: formatCompetitionDetailsResponse(detailsResult.value)
    };

    res.status(201).json(response);
  })
);

router.put(
  '/competitions/:id',
  checkCompetitionVerificationCode,
  (req: unknown, _res: Response, next: NextFunction) => {
    // Temporary middleware to support both `metric` and `metrics` properties in the request body.
    if ((req as Request).body.metric === undefined) {
      return next();
    }

    const parsed = z.nativeEnum(Metric).safeParse((req as Request).body.metric);

    if (!parsed.success) {
      return next(
        new BadRequestErrorZ({
          code: 'VALIDATION_ERROR',
          message: "Invalid enum value for 'metric'."
        })
      );
    }

    (req as Request).body.metrics = [parsed.data];

    next();
  },
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    body: z.object({
      title: z.optional(z.string().min(1).max(50)),
      metrics: z.optional(
        z
          .array(
            z.object({
              metric: z.nativeEnum(Metric),
              weight: z.number().min(0)
            })
          )
          .min(1)
      ),
      startsAt: z.optional(getDateSchema('startsAt')),
      endsAt: z.optional(getDateSchema('endsAt')),
      participants: z.optional(z.array(z.string())),
      teams: z.optional(z.array(teamSchema))
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const updateResult = await editCompetition(id, req.body);

    if (isErrored(updateResult)) {
      switch (updateResult.error.code) {
        case 'COMPETITION_NOT_FOUND':
          throw new NotFoundErrorZ(updateResult.error);
        case 'NOTHING_TO_UPDATE':
        case 'COMPETITION_TYPE_CANNOT_BE_CHANGED':
        case 'COMPETITION_START_DATE_AFTER_END_DATE':
        case 'PARTICIPANTS_AND_TEAMS_MUTUALLY_EXCLUSIVE':
          throw new BadRequestErrorZ(updateResult.error);
        case 'OPTED_OUT_PARTICIPANTS_FOUND':
          throw new ForbiddenErrorZ(updateResult.error);
        case 'FAILED_TO_VALIDATE_PARTICIPANTS': {
          switch (updateResult.error.subError.code) {
            case 'INVALID_USERNAMES_FOUND':
            case 'DUPLICATE_USERNAMES_FOUND':
              throw new BadRequestErrorZ(updateResult.error.subError);
            default:
              throw assertNever(updateResult.error.subError);
          }
        }
        case 'FAILED_TO_VALIDATE_TEAMS': {
          switch (updateResult.error.subError.code) {
            case 'INVALID_USERNAMES_FOUND':
            case 'DUPLICATE_USERNAMES_FOUND':
            case 'DUPLICATE_TEAM_NAMES_FOUND':
              throw new BadRequestErrorZ(updateResult.error.subError);
            default:
              throw assertNever(updateResult.error.subError);
          }
        }
        case 'FAILED_TO_UPDATE_COMPETITION':
          throw updateResult.error;
        default:
          assertNever(updateResult.error);
      }
    }

    logger.info(`Edited competition ${updateResult.value.id}`, {
      timestamp: new Date().toISOString(),
      ipHash: getRequestIpHash(req)
    });

    const detailsResult = await fetchCompetitionDetails({ id: updateResult.value.id });

    if (isErrored(detailsResult)) {
      switch (detailsResult.error.code) {
        case 'COMPETITION_NOT_FOUND':
          throw new NotFoundErrorZ(detailsResult.error);
        case 'INVALID_DATE_RANGE':
          throw new BadRequestErrorZ(detailsResult.error);
        default:
          assertNever(detailsResult.error);
      }
    }

    const response = formatCompetitionDetailsResponse(detailsResult.value);

    res.status(200).json(response);
  })
);

router.get(
  '/competitions/:id',
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    query: z.object({
      /**
       * @deprecated Use `metrics` instead
       */
      metric: z.optional(z.nativeEnum(Metric)),
      metrics: z.optional(queryParamMetricsArray),

      // Experimental - do NOT use for real applications
      usernames: z.optional(queryParamStringArray),
      minDate: z.optional(getDateSchema('minDate')),
      maxDate: z.optional(getDateSchema('maxDate'))
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { metric, metrics, usernames, minDate, maxDate } = req.query;

    const detailsResult = await fetchCompetitionDetails({
      id,
      metrics: metric ? [metric] : metrics,
      filter: {
        usernames,
        minDate,
        maxDate
      }
    });

    if (isErrored(detailsResult)) {
      switch (detailsResult.error.code) {
        case 'COMPETITION_NOT_FOUND':
          throw new NotFoundErrorZ(detailsResult.error);
        case 'INVALID_DATE_RANGE':
          throw new BadRequestErrorZ(detailsResult.error);
        default:
          assertNever(detailsResult.error);
      }
    }

    const response = formatCompetitionDetailsResponse(detailsResult.value);

    res.status(200).json(response);
  })
);

router.get(
  '/competitions/:id/csv',
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    query: z.object({
      /**
       * @deprecated Use `metrics` instead
       */
      metric: z.optional(z.nativeEnum(Metric)),
      metrics: z.optional(queryParamMetricsArray),
      teamName: z.optional(z.string()),
      table: z.optional(z.nativeEnum(CompetitionCSVTableType))
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { metric, metrics, table, teamName } = req.query;

    const result = await fetchCompetitionCSV({
      id,
      metrics: metric ? [metric] : metrics,
      table,
      teamName
    });

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'COMPETITION_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'INVALID_DATE_RANGE':
        case 'CANNOT_VIEW_TEAM_TABLES_FOR_CLASSIC_COMPETITION':
        case 'TEAM_NAME_IS_REQUIRED':
          throw new BadRequestErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    res.end(result.value);
  })
);

router.get(
  '/competitions/:id/top-history',
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    query: z.object({
      /**
       * @deprecated Use `metrics` instead
       */
      metric: z.optional(z.nativeEnum(Metric)),
      metrics: z.optional(queryParamMetricsArray),
      limit: z.optional(z.coerce.number().int().positive().max(5))
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { metric, metrics, limit } = req.query;

    const result = await fetchCompetitionTopHistory({
      id,
      metrics: metric ? [metric] : metrics,
      limit: limit ?? 5
    });

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'COMPETITION_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'INVALID_DATE_RANGE':
          throw new BadRequestErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const response = result.value.map(({ player, history }) =>
      formatCompetitionTopHistoryResponse(player, history)
    );

    res.status(200).json(response);
  })
);

router.delete(
  '/competitions/:id',
  checkCompetitionVerificationCode,
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const result = await deleteCompetition(id);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'COMPETITION_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'FAILED_TO_DELETE_COMPETITION':
          throw result.error;
        default:
          assertNever(result.error);
      }
    }

    res.status(200).json({
      message: `Successfully deleted competition: ${result.value.title}`
    });
  })
);

router.post(
  '/competitions/:id/participants',
  checkCompetitionVerificationCode,
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    body: z.object({
      participants: z.array(z.coerce.string()).nonempty()
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { participants } = req.body;

    const result = await addParticipants(id, participants);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'COMPETITION_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'ALL_PLAYERS_ALREADY_COMPETING':
        case 'CANNOT_ADD_PARTICIPANTS_TO_TEAM_COMPETITION':
        case 'DUPLICATE_USERNAMES_FOUND':
        case 'INVALID_USERNAMES_FOUND':
          throw new BadRequestErrorZ(result.error);
        case 'OPTED_OUT_PARTICIPANTS_FOUND':
          throw new ForbiddenErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const { count } = result.value;

    res.status(200).json({
      count,
      message: `Successfully added ${count} participants.`
    });
  })
);

router.delete(
  '/competitions/:id/participants',
  checkCompetitionVerificationCode,
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    body: z.object({
      participants: z.array(z.coerce.string()).nonempty()
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { participants } = req.body;

    const result = await removeParticipants(id, participants);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'COMPETITION_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'NO_VALID_PARTICIPANTS':
          throw new BadRequestErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const { count } = result.value;

    res.status(200).json({
      count,
      message: `Successfully removed ${count} participants.`
    });
  })
);

router.post(
  '/competitions/:id/teams',
  checkCompetitionVerificationCode,
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    body: z.object({
      teams: z.array(teamSchema).nonempty()
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { teams } = req.body;

    const result = await addTeams(id, teams);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'COMPETITION_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'ALL_PLAYERS_ALREADY_COMPETING':
        case 'CANNOT_ADD_TEAMS_TO_CLASSIC_COMPETITION':
        case 'DUPLICATE_USERNAMES_FOUND':
        case 'DUPLICATE_TEAM_NAMES_FOUND':
        case 'INVALID_USERNAMES_FOUND':
          throw new BadRequestErrorZ(result.error);
        case 'OPTED_OUT_PARTICIPANTS_FOUND':
          throw new ForbiddenErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const { count } = result.value;

    res.status(200).json({
      count,
      message: `Successfully added ${count} participants.`
    });
  })
);

router.delete(
  '/competitions/:id/teams',
  checkCompetitionVerificationCode,
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    body: z.object({
      teamNames: z.array(z.coerce.string()).nonempty()
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { teamNames } = req.body;

    const result = await removeTeams(id, teamNames);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'COMPETITION_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'NO_VALID_PARTICIPANTS':
        case 'CANNOT_REMOVE_TEAMS_FROM_CLASSIC_COMPETITION':
          throw new BadRequestErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const { count } = result.value;

    res.status(200).json({
      count,
      message: `Successfully removed ${count} participants.`
    });
  })
);

router.post(
  '/competitions/:id/update-all',
  checkCompetitionVerificationCode,
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const result = await updateAllParticipants(id);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'COMPETITION_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'COMPETITION_ENDED':
        case 'NO_OUTDATED_PARTICIPANTS':
          throw new BadRequestErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const { outdatedCount, cooldownDuration } = result.value;

    res.status(200).json({
      count: outdatedCount,
      message: `${outdatedCount} outdated (updated > ${cooldownDuration}h ago) players are being updated. This can take up to a few minutes.`
    });
  })
);

router.put(
  '/competitions/:id/reset-code',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const result = await resetCompetitionCode(id);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'COMPETITION_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'CANNOT_RESET_GROUP_COMPETITION_CODE':
          throw new BadRequestErrorZ(result.error);
        case 'FAILED_TO_GENERATE_VERIFICATION_CODE':
          throw result.error;
        default:
          assertNever(result.error);
      }
    }

    res.status(200).json(result.value);
  })
);

router.put(
  '/competitions/:id/visibility',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const result = await toggleCompetitionVisibility(req.params.id);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'COMPETITION_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'FAILED_TO_UPDATE_COMPETITION':
          throw result.error;
        default:
          assertNever(result.error);
      }
    }

    const action = result.value.visible ? 'unhid' : 'hid';

    res.status(200).json({ message: `Successfully ${action} competition: ${result.value.title}` });
  })
);

export default router;
