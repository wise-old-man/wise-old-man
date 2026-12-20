import { isErrored } from '@attio/fetchable';
import { Router } from 'express';
import { z } from 'zod';
import { assertNever } from '../../../utils/assert-never.util';
import { BadRequestErrorZ, ForbiddenErrorZ, NotFoundErrorZ } from '../../errors';
import { checkAdminPermission } from '../../util/middlewares';
import { executeRequest, validateRequest } from '../../util/routing';
import { idSchema } from '../../util/validation';
import { claimPatreonBenefits } from './services/ClaimPatreonBenefitsService';

const router = Router();

router.put(
  '/patrons/claim/:discordId',
  checkAdminPermission,
  validateRequest({
    params: z.object({
      discordId: z.string()
    }),
    body: z.object({
      username: z.optional(z.string()),
      groupId: z.optional(idSchema)
    })
  }),
  executeRequest(async (req, res) => {
    const { discordId } = req.params;
    const { username, groupId } = req.body;

    const result = await claimPatreonBenefits(discordId, username, groupId);

    if (isErrored(result)) {
      switch (result.error.code) {
        case 'PLAYER_NOT_FOUND':
        case 'GROUP_NOT_FOUND':
        case 'PATRON_NOT_FOUND':
          throw new NotFoundErrorZ(result.error);
        case 'INSUFFICIENT_PATRON_TIER':
          throw new ForbiddenErrorZ(result.error);
        case 'NO_USERNAME_OR_GROUP_ID_PROVIDED':
          throw new BadRequestErrorZ(result.error);
        default:
          assertNever(result.error);
      }
    }

    res.status(200).json(result.value);
  })
);

export default router;
