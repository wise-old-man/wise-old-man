import { isErrored } from '@attio/fetchable';
import { Router } from 'express';
import { z } from 'zod';
import { logger } from '../../../services/logger.service';
import { NameChangeStatus } from '../../../types';
import { assertNever } from '../../../utils/assert-never.util';
import { BadRequestErrorZ, NotFoundErrorZ, ServiceUnavailableError } from '../../errors';
import { formatNameChangeResponse } from '../../responses';
import { checkAdminPermission } from '../../util/middlewares';
import { getRequestIpHash } from '../../util/request';
import { executeRequest, validateRequest } from '../../util/routing';
import { getPaginationSchema, idSchema } from '../../util/validation';
import { approveNameChange } from './services/ApproveNameChangeService';
import { bulkSubmitNameChanges } from './services/BulkSubmitNameChangesService';
import { clearNameChangeHistory } from './services/ClearNameChangeHistoryService';
import { denyNameChange } from './services/DenyNameChangeService';
import { fetchNameChangeDetails } from './services/FetchNameChangeDetailsService';
import { searchNameChanges } from './services/SearchNameChangesService';
import { submitNameChange } from './services/SubmitNameChangeService';

const router = Router();

router.get(
  '/names',
  validateRequest({
    query: z
      .object({
        username: z.optional(z.string()),
        status: z.optional(z.nativeEnum(NameChangeStatus))
      })
      .merge(getPaginationSchema())
  }),
  executeRequest(async (req, res) => {
    const { username, status, limit, offset } = req.query;

    const nameChanges = await searchNameChanges(username, status, { limit, offset });
    const response = nameChanges.map(formatNameChangeResponse);

    res.status(200).json(response);
  })
);

router.post(
  '/names',
  validateRequest({
    body: z.object({
      oldName: z.string(),
      newName: z.string()
    })
  }),
  executeRequest(async (req, res) => {
    const { oldName, newName } = req.body;

    const result = await submitNameChange(oldName, newName);

    logger.info(`Submitted name change ${result.oldName} -> ${result.newName}`, {
      timestamp: new Date().toISOString(),
      ipHash: getRequestIpHash(req)
    });

    const response = formatNameChangeResponse(result);

    res.status(201).json(response);
  })
);

router.post(
  '/names/bulk',
  validateRequest({
    body: z
      .array(
        z.object(
          { oldName: z.string(), newName: z.string() },
          { invalid_type_error: 'All name change objects must have "oldName" and "newName" properties.' }
        ),
        { invalid_type_error: 'Invalid name change list format.' }
      )
      .nonempty('Empty name change list.')
  }),
  executeRequest(async (req, res) => {
    const entries = req.body as Array<{ oldName: string; newName: string }>;

    const result = await bulkSubmitNameChanges(entries);
    res.status(201).json(result);
  })
);

router.get(
  '/names/:id',
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const result = await fetchNameChangeDetails(id);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'FAILED_TO_LOAD_HISCORES':
          throw new ServiceUnavailableError(result.error);
        case 'OLD_STATS_NOT_FOUND':
        case 'NAME_CHANGE_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
      }
    }

    res.status(200).json(result.value);
  })
);

router.post(
  '/names/:id/approve',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const result = await approveNameChange(id);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
        case 'NAME_CHANGE_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'NAME_CHANGE_NOT_PENDING':
          throw new BadRequestErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const response = formatNameChangeResponse(result.value);

    res.status(200).json(response);
  })
);

router.post(
  '/names/:id/deny',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      id: idSchema
    })
  }),
  executeRequest(async (req, res) => {
    const { id } = req.params;

    const result = await denyNameChange(id, { reason: 'manual_review' });
    const response = formatNameChangeResponse(result);

    res.status(200).json(response);
  })
);

router.post(
  '/names/:username/clear-history',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      username: z.string()
    })
  }),
  executeRequest(async (req, res) => {
    const { username } = req.params;

    const { count } = await clearNameChangeHistory(username);

    res.status(200).json({
      count,
      message: `Successfully deleted ${count} name changes.`
    });
  })
);

export default router;
