import { ApiKey } from '../../../types';

export const API_KEY_SUFFIX_LENGTH = 4;

export function getAPIKeySuffix(id: string) {
  return id.slice(-API_KEY_SUFFIX_LENGTH);
}

export function formatAPIKeyResponse(key: ApiKey) {
  return {
    keySuffix: getAPIKeySuffix(key.id),
    master: key.master,
    active: key.active,
    developer: key.developer,
    discordId: key.discordId,
    application: key.application,
    createdAt: key.createdAt
  };
}
