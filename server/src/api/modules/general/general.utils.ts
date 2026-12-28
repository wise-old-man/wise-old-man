export const API_KEY_SUFFIX_LENGTH = 4;

export function getAPIKeySuffix(id: string) {
  return id.slice(-API_KEY_SUFFIX_LENGTH);
}
