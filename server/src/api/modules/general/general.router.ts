import { isErrored } from '@attio/fetchable';
import { Router } from 'express';
import { z } from 'zod';
import { assertNever } from '../../../utils/assert-never.util';
import { ConflictErrorZ, NotFoundErrorZ } from '../../errors';
import { checkAdminPermission } from '../../util/middlewares';
import { executeRequest, validateRequest } from '../../util/routing';
import { API_KEY_SUFFIX_LENGTH, formatAPIKeyResponse } from './general.utils';
import { allowUserActions } from './services/AllowUserActionsService';
import { blockUserActions } from './services/BlockUserActionsService';
import { createAPIKey } from './services/CreateAPIKeyService';
import { fetchTableCounts } from './services/FetchTableCountsService';
import { findAPIKeys } from './services/FindAPIKeysService';
import { revokeAPIKey } from './services/RevokeAPIKeyService';

const router = Router();

const apiKeyParams = z.object({ discordId: z.string().regex(/^\d+$/) });

router.post(
  '/api-keys/:discordId',
  checkAdminPermission,
  validateRequest({
    params: apiKeyParams,
    body: z.object({
      application: z.string().trim().min(1),
      discordUsername: z.string().trim().min(1)
    })
  }),
  executeRequest(async (req, res) => {
    const { application, discordUsername } = req.body;
    const key = await createAPIKey(req.params.discordId, application, discordUsername);

    res.status(201).json(key);
  })
);

router.get(
  '/api-keys/:discordId',
  checkAdminPermission,
  validateRequest({ params: apiKeyParams }),
  executeRequest(async (req, res) => {
    const keys = await findAPIKeys(req.params.discordId);
    res.set('Cache-Control', 'no-store').status(200).json(keys.map(formatAPIKeyResponse));
  })
);

router.delete(
  '/api-keys/:discordId/:keySuffix',
  checkAdminPermission,
  validateRequest({
    params: apiKeyParams.extend({
      keySuffix: z
        .string()
        .length(API_KEY_SUFFIX_LENGTH)
        .regex(/^[a-zA-Z0-9]+$/)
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

    res.status(200).json(formatAPIKeyResponse(result.value));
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
