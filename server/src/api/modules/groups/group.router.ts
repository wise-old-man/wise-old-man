import { isErrored } from '@attio/fetchable';
import { Router } from 'express';
import { z } from 'zod';
import { logger } from '../../../services/logger.service';
import { GroupRole, Metric, Period } from '../../../types';
import { assertNever } from '../../../utils/assert-never.util';
import { BadRequestErrorZ, ForbiddenErrorZ, NotFoundErrorZ } from '../../errors';
import {
  formatAchievementResponse,
  formatCompetitionResponse,
  formatGroupDetailsResponse,
  formatGroupHiscoresEntryResponse,
  formatGroupResponse,
  formatMemberActivityResponse,
  formatMembershipResponse,
  formatNameChangeResponse,
  formatPlayerResponse,
  formatRecordResponse,
  formatSnapshotResponse
} from '../../responses';
import { checkAdminPermission, checkGroupVerificationCode } from '../../util/middlewares';
import { getRequestIpHash } from '../../util/request';
import { executeRequest, validateRequest } from '../../util/routing';
import {
  MAX_INT_4,
  getDateSchema,
  getPaginationSchema,
  groupRoleOrderSchema,
  idSchema,
  memberSchema,
  socialLinksSchema
} from '../../util/validation';
import { findGroupAchievements } from '../achievements/services/FindGroupAchievementsService';
import { findGroupCompetitions } from '../competitions/services/FindGroupCompetitionsService';
import { findBulkGroupDeltas } from '../deltas/services/FindBulkGroupDeltasService';
import { findGroupDeltas } from '../deltas/services/FindGroupDeltasService';
import { getPlayerEfficiencyMap } from '../efficiency/efficiency.utils';
import { findGroupNameChanges } from '../name-changes/services/FindGroupNameChangesService';
import { findGroupRecords } from '../records/services/FindGroupRecordsService';
import { addMembers } from './services/AddMembersService';
import { changeMemberRole } from './services/ChangeMemberRoleService';
import { createGroup } from './services/CreateGroupService';
import { deleteGroup } from './services/DeleteGroupService';
import { editGroup } from './services/EditGroupService';
import { fetchBulkGroupHiscores } from './services/FetchBulkGroupHiscoresService';
import { fetchGroupActivity } from './services/FetchGroupActivityService';
import { fetchGroupDetails } from './services/FetchGroupDetailsService';
import { fetchGroupHiscores } from './services/FetchGroupHiscoresService';
import { fetchGroupStatistics } from './services/FetchGroupStatisticsService';
import { fetchGroupMembersCSV } from './services/FetchMembersCSVService';
import { removeMembers } from './services/RemoveMembersService';
import { resetGroupCode } from './services/ResetGroupCodeService';
import { searchGroups } from './services/SearchGroupsService';
import { toggleGroupVisibility } from './services/ToggleGroupVisibilityService';
import { updateAllMembers } from './services/UpdateAllMembersService';
import { verifyGroup } from './services/VerifyGroupService';

const router = Router();

router.get(
  '/groups',
  validateRequest({
    query: z
      .object({
        name: z.optional(z.string())
      })
      .merge(getPaginationSchema())
  }),
  executeRequest(async (req, res) => {
    const { name, limit, offset } = req.query;

    const groups = await searchGroups(name, { limit, offset });
    const response = groups.map(g => formatGroupResponse(g.group, g.memberCount));

    res.status(200).json(response);
  })
);

router.post(
  '/groups',
  validateRequest({
    body: z.object({
      name: z.string().min(1).max(30),
      clanChat: z.optional(z.string().min(1).max(12)),
      homeworld: z.optional(z.number().int().positive().max(MAX_INT_4)),
      description: z.optional(z.string().min(1).max(100)),
      members: z.array(memberSchema)
    })
  }),
  executeRequest(async (req, res) => {
    const ipHash = getRequestIpHash(req);

    const createResult = await createGroup(req.body, ipHash);

    logger.info(`Created group ${createResult.group.id}`, {
      timestamp: new Date().toISOString(),
      ipHash
    });

    const detailsResult = await fetchGroupDetails(createResult.group.id);

    if (isErrored(detailsResult)) {
      switch (detailsResult.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(detailsResult.error);
        default:
          assertNever(detailsResult.error.code);
      }
    }

    const response = {
      verificationCode: createResult.verificationCode,
      group: formatGroupDetailsResponse(detailsResult.value)
    };

    res.status(201).json(response);
  })
);

router.put(
  '/groups/:id',
  checkGroupVerificationCode,
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    body: z.object({
      name: z.optional(z.string().min(1).max(30)),
      clanChat: z.optional(z.string().min(1).max(12)),
      homeworld: z.optional(z.number().int().positive().max(MAX_INT_4)),
      description: z.optional(z.string().min(1).max(100)),
      bannerImage: z.optional(
        z.preprocess(
          str => (str === '' ? null : str),
          z.string().max(255).url().or(z.null())
        ) as unknown as z.ZodUnion<[z.ZodString, z.ZodNull]>
      ),
      profileImage: z.optional(z.string().max(255).url()),
      socialLinks: z.optional(socialLinksSchema),
      members: z.optional(z.array(memberSchema)),
      roleOrders: z.optional(z.array(groupRoleOrderSchema))
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const updateResult = await editGroup(id, req.body);

    if (isErrored(updateResult)) {
      switch (updateResult.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(updateResult.error);
        case 'NOTHING_TO_UPDATE':
        case 'GROUP_NOT_PATRON':
        case 'INVALID_USERNAMES_FOUND':
        case 'GROUP_NAME_ALREADY_EXISTS':
        case 'CLAN_CHAT_HAS_INVALID_CHARACTERS':
        case 'IMAGES_MUST_BE_INTERNALLY_HOSTED':
        case 'ROLE_ORDER_MUST_HAVE_UNIQUE_ROLES':
        case 'ROLE_ORDER_MUST_HAVE_UNIQUE_INDEXES':
          throw new BadRequestErrorZ(updateResult.error);
        case 'OPTED_OUT_MEMBERS_FOUND':
          throw new ForbiddenErrorZ(updateResult.error);
        case 'FAILED_TO_UPDATE_GROUP':
          throw updateResult.error;
        default:
          assertNever(updateResult.error);
      }
    }

    logger.info(`Edited group ${updateResult.value.id}`, {
      timestamp: new Date().toISOString(),
      ipHash: getRequestIpHash(req)
    });

    const detailsResult = await fetchGroupDetails(updateResult.value.id);

    if (isErrored(detailsResult)) {
      switch (detailsResult.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(detailsResult.error);
        default:
          assertNever(detailsResult.error.code);
      }
    }

    const response = formatGroupDetailsResponse(detailsResult.value);

    res.status(200).json(response);
  })
);

router.get(
  '/groups/:id',
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const detailsResult = await fetchGroupDetails(id);

    if (isErrored(detailsResult)) {
      switch (detailsResult.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(detailsResult.error);
        default:
          assertNever(detailsResult.error.code);
      }
    }

    const response = formatGroupDetailsResponse(detailsResult.value);

    res.status(200).json(response);
  })
);

router.delete(
  '/groups/:id',
  checkGroupVerificationCode,
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const result = await deleteGroup(id);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'FAILED_TO_DELETE_GROUP':
          throw result.error;
        default:
          assertNever(result.error);
      }
    }

    res.status(200).json({
      message: `Successfully deleted group: ${result.value.name}`
    });
  })
);

router.post(
  '/groups/:id/members',
  checkGroupVerificationCode,
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    body: z.object({
      members: z.array(memberSchema).nonempty()
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { members } = req.body;

    const { count } = await addMembers(id, members);

    res.status(200).json({
      count,
      message: `Successfully added ${count} members.`
    });
  })
);

router.delete(
  '/groups/:id/members',
  checkGroupVerificationCode,
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    body: z.object({
      members: z.array(z.coerce.string()).nonempty()
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { members } = req.body;

    const { count } = await removeMembers(id, members);

    res.status(200).json({
      count,
      message: `Successfully removed ${count} members.`
    });
  })
);

router.put(
  '/groups/:id/role',
  checkGroupVerificationCode,
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    body: z.object({
      username: z.string(),
      role: z.nativeEnum(GroupRole)
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { username, role } = req.body;

    const result = await changeMemberRole(id, username, role);

    const response = {
      ...formatMembershipResponse(result.updatedMembership),
      player: formatPlayerResponse(result.player)
    };

    res.status(200).json(response);
  })
);

router.get(
  '/groups/:id/csv',
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const result = await fetchGroupMembersCSV(id);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        default:
          assertNever(result.error.code);
      }
    }

    res.status(200).end(result.value);
  })
);

router.get(
  '/groups/:id/hiscores',
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    query: z.object({
      metric: z.nativeEnum(Metric)
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { metric } = req.query;

    const hiscoresResult = await fetchGroupHiscores(id, metric);

    if (isErrored(hiscoresResult)) {
      switch (hiscoresResult.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(hiscoresResult.error);
        default:
          assertNever(hiscoresResult.error.code);
      }
    }

    const response = hiscoresResult.value.map(entry =>
      formatGroupHiscoresEntryResponse(entry.player, entry.data)
    );

    res.status(200).json(response);
  })
);

router.get(
  '/groups/:id/bulk-hiscores',
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const result = await fetchBulkGroupHiscores(id);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        default:
          assertNever(result.error.code);
      }
    }

    const response = result.value.map(({ player, snapshot }) => ({
      player: formatPlayerResponse(player),
      data: formatSnapshotResponse(snapshot, getPlayerEfficiencyMap(snapshot, player))
    }));

    res.status(200).json(response);
  })
);

router.get(
  '/groups/:id/activity',
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    query: getPaginationSchema()
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { limit, offset } = req.query;

    const result = await fetchGroupActivity(id, {
      limit,
      offset
    });

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        default:
          assertNever(result.error.code);
      }
    }

    const response = result.value.map(a => ({
      ...formatMemberActivityResponse(a.activity),
      player: formatPlayerResponse(a.player)
    }));

    res.status(200).json(response);
  })
);

router.get(
  '/groups/:id/statistics',
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const result = await fetchGroupStatistics(id);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'GROUP_HAS_NO_MEMBERS':
          throw new BadRequestErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    res.status(200).json(result.value);
  })
);

router.get(
  '/groups/:id/competitions',
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const result = await findGroupCompetitions(id);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        default:
          assertNever(result.error.code);
      }
    }

    const response = result.value.map(c => formatCompetitionResponse(c.competition, c.group));

    res.status(200).json(response);
  })
);

router.get(
  '/groups/:id/gained',
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    query: z
      .object({
        metric: z.nativeEnum(Metric)
      })
      .and(
        z.union([
          z.object({
            period: z.nativeEnum(Period).or(z.string())
          }),
          z.object({
            startDate: getDateSchema('startDate'),
            endDate: getDateSchema('endDate')
          })
        ])
      )
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { metric } = req.query;

    const result = await findGroupDeltas(
      id,
      metric,
      'period' in req.query
        ? req.query
        : {
            minDate: req.query.startDate,
            maxDate: req.query.endDate
          }
    );

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'INVALID_PERIOD':
        case 'INVALID_DATE_RANGE':
          throw new BadRequestErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const response = result.value.map(r => ({
      player: formatPlayerResponse(r.player),
      startDate: r.startDate,
      endDate: r.endDate,
      data: r.data
    }));

    res.status(200).json(response);
  })
);

router.get(
  '/groups/:id/bulk-gained',
  validateRequest({
    params: z.object({
      id: idSchema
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
    const { id } = req.params;

    const result = await findBulkGroupDeltas(
      id,
      'period' in req.query
        ? req.query
        : {
            minDate: req.query.startDate,
            maxDate: req.query.endDate
          }
    );

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'INVALID_PERIOD':
        case 'INVALID_DATE_RANGE':
          throw new BadRequestErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const response = result.value.map(r => ({
      player: formatPlayerResponse(r.player),
      startDate: r.startDate,
      endDate: r.endDate,
      data: r.data
    }));

    res.status(200).json(response);
  })
);

router.get(
  '/groups/:id/records',
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    query: z
      .object({
        period: z.nativeEnum(Period),
        metric: z.nativeEnum(Metric)
      })
      .merge(getPaginationSchema())
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { metric, period, limit, offset } = req.query;

    const result = await findGroupRecords(id, metric, period, { limit, offset });

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        default:
          assertNever(result.error.code);
      }
    }

    const response = result.value.map(r => ({
      ...formatRecordResponse(r.record),
      player: formatPlayerResponse(r.player)
    }));

    res.status(200).json(response);
  })
);

router.get(
  '/groups/:id/achievements',
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    query: getPaginationSchema()
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { limit, offset } = req.query;

    const result = await findGroupAchievements(id, { limit, offset });

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        default:
          assertNever(result.error.code);
      }
    }

    const response = result.value.map(a => ({
      ...formatAchievementResponse(a.achievement),
      player: formatPlayerResponse(a.player)
    }));

    res.status(200).json(response);
  })
);

router.get(
  '/groups/:id/name-changes',
  validateRequest({
    params: z.object({
      id: idSchema
    }),
    query: getPaginationSchema()
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;
    const { limit, offset } = req.query;

    const result = await findGroupNameChanges(id, { limit, offset });

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        default:
          assertNever(result.error.code);
      }
    }

    const response = result.value.map(n => ({
      ...formatNameChangeResponse(n.nameChange),
      player: formatPlayerResponse(n.player)
    }));

    res.status(200).json(response);
  })
);

router.post(
  '/groups/:id/update-all',
  checkGroupVerificationCode,
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const result = await updateAllMembers(id);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'NO_OUTDATED_MEMBERS':
          throw new BadRequestErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const outdatedCount = result.value;

    res.status(200).json({
      count: outdatedCount,
      message: `${outdatedCount} outdated (updated > 24h ago) players are being updated. This can take up to a few minutes.`
    });
  })
);

router.put(
  '/groups/:id/reset-code',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const result = await resetGroupCode(id);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'FAILED_TO_RESET_GROUP_CODE':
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
  '/groups/:id/verify',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const result = await verifyGroup(id);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'FAILED_TO_VERIFY_GROUP':
          throw result.error;
        default:
          assertNever(result.error);
      }
    }

    const { group, memberCount } = result.value;
    const response = formatGroupResponse(group, memberCount);

    res.status(200).json(response);
  })
);

router.put(
  '/groups/:id/visibility',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const result = await toggleGroupVisibility(req.params.id);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'GROUP_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'FAILED_TO_UPDATE_GROUP':
          throw result.error;
        default:
          assertNever(result.error);
      }
    }

    const action = result.value.visible ? 'unhid' : 'hid';

    res.status(200).json({ message: `Successfully ${action} group: ${result.value.name}` });
  })
);

export default router;
