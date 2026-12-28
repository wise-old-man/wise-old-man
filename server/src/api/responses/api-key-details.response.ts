/**
 * Response types are used to format the data returned by the API.
 *
 * Although sometimes very similar to our database models,
 * they often include transformations, additional properties or sensitive field omissions.
 */
import { ApiKey } from '../../types';
import { pick } from '../../utils/pick.util';
import { getAPIKeySuffix } from '../modules/general/general.utils';

// Omits the full key (id), exposing only its suffix
export type ApiKeyDetailsResponse = Omit<ApiKey, 'id'> & {
  keySuffix: string;
};

export function formatApiKeyDetailsResponse(apiKey: ApiKey): ApiKeyDetailsResponse {
  return {
    keySuffix: getAPIKeySuffix(apiKey.id),
    ...pick(apiKey, 'master', 'active', 'developer', 'discordId', 'application', 'createdAt')
  };
}
