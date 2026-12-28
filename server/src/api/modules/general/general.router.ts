import { isErrored } from '@attio/fetchable';
import { Router } from 'express';
import { z } from 'zod';
import { assertNever } from '../../../utils/assert-never.util';
import { ConflictErrorZ, NotFoundErrorZ } from '../../errors';
import { formatApiKeyDetailsResponse } from '../../responses';
import { checkAdminPermission } from '../../util/middlewares';
import { executeRequest, validateRequest } from '../../util/routing';
import { allowUserActions } from './services/AllowUserActionsService';
import { blockUserActions } from './services/BlockUserActionsService';
import { createAPIKey } from './services/CreateAPIKeyService';
import { fetchTableCounts } from './services/FetchTableCountsService';
import { findAPIKeys } from './services/FindAPIKeysService';
import { revokeAPIKey } from './services/RevokeAPIKeyService';

const router = Router();

router.post(
  '/developers/:discordId/api-keys',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      discordId: z.string()
    }),
    body: z.object({
      application: z.string().trim().min(1),
      discordUsername: z.string().trim().min(1)
    })
  }),
  executeRequest(async (req, res) => {
    const { application, discordUsername } = req.body;

    const apiKey = await createAPIKey(req.params.discordId, application, discordUsername);

    res.status(201).json({
      key: apiKey.id,
      details: formatApiKeyDetailsResponse(apiKey)
    });
  })
);

router.get(
  '/developers/:discordId/api-keys',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      discordId: z.string()
    })
  }),
  executeRequest(async (req, res) => {
    const keys = await findAPIKeys(req.params.discordId);
    const response = keys.map(formatApiKeyDetailsResponse);

    res.status(200).json(response);
  })
);

router.delete(
  '/developers/:discordId/api-keys/:keySuffix',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      discordId: z.string(),
      keySuffix: z.string()
    })
  }),
  executeRequest(async (req, res) => {
    const { discordId, keySuffix } = req.params;
    const result = await revokeAPIKey(discordId, keySuffix);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'API_KEY_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'API_KEY_AMBIGUOUS':
          throw new ConflictErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    const response = formatApiKeyDetailsResponse(result.value);

    res.status(200).json(response);
  })
);

router.get(
  '/stats',
  executeRequest(async (_, res) => {
    const stats = await fetchTableCounts();
    res.status(200).json(stats);
  })
);

router.post(
  '/block-actions',
  checkAdminPermission,
  validateRequest({
    body: z.object({
      ipHash: z.string()
    })
  }),
  executeRequest(async (req, res) => {
    await blockUserActions(req.body.ipHash);
    res.status(200).json(true);
  })
);

router.post(
  '/allow-actions',
  checkAdminPermission,
  validateRequest({
    body: z.object({
      ipHash: z.string()
    })
  }),
  executeRequest(async (req, res) => {
    await allowUserActions(req.body.ipHash);
    res.status(200).json(true);
  })
);

export default router;
