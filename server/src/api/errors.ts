const ErrorMessageMap = {
  ALL_PLAYERS_ALREADY_COMPETING: `All players are already competing in this competition`,
  API_KEY_AMBIGUOUS: `Multiple active API keys match this suffix`,
  API_KEY_NOT_FOUND: `API key not found`,
  CANNOT_ADD_PARTICIPANTS_TO_TEAM_COMPETITION: `Cannot add participants to a team competition`,
  CANNOT_ADD_TEAMS_TO_CLASSIC_COMPETITION: `Cannot add teams to a classic competition`,
  CANNOT_REMOVE_TEAMS_FROM_CLASSIC_COMPETITION: `Cannot remove teams from a classic competition`,
  CANNOT_VIEW_TEAM_TABLES_FOR_CLASSIC_COMPETITION: `Cannot view team/teams table on a classic competition`,
  CLAN_CHAT_HAS_INVALID_CHARACTERS: `Invalid 'clanChat'. Cannot contain special characters`,
  CANNOT_RESET_GROUP_COMPETITION_CODE: `Cannot reset competition codes for group competitions. Please reset the group code instead.`,
  COMPETITION_DATES_IN_THE_PAST: `Start and end dates must be in the future`,
  COMPETITION_ENDED: `This competition has ended. Cannot update all.`,
  COMPETITION_NOT_FOUND: `Competition not found`,
  COMPETITION_START_DATE_AFTER_END_DATE: `Start date must be before the end date`,
  COMPETITION_TYPE_CANNOT_BE_CHANGED: `The competition type cannot be changed`,
  DUPLICATE_PLAYER_ANNOTATION: `Cannot add duplicate player annotations`,
  DUPLICATE_TEAM_NAMES_FOUND: `Duplicate team names found`,
  DUPLICATE_USERNAMES_FOUND: `Duplicate usernames found`,
  ENDPOINT_NOT_FOUND: `Endpoint not found`,
  FAILED_TO_LOAD_HISCORES: `Failed to load the hiscores`,
  GROUP_HAS_NO_MEMBERS: `Group has no members`,
  GROUP_NAME_ALREADY_EXISTS: `Group name already exists`,
  GROUP_NOT_FOUND: `Group not found`,
  GROUP_NOT_PATRON: `Group is not a patron group (cannot add images or links)`,
  HISCORES_SERVICE_UNAVAILABLE: `Jagex Hiscores Service is unavailable`,
  HISCORES_UNEXPECTED_ERROR: `Hiscores connection refused`,
  HISCORES_USERNAME_NOT_FOUND: `Player not found on the hiscores`,
  INSUFFICIENT_PATRON_TIER: `Insufficient patron tier`,
  IMAGES_MUST_BE_INTERNALLY_HOSTED: `Cannot upload images from external sources - Please upload an image via the website`,
  INCORRECT_ADMIN_PASSWORD: `Incorrect admin password`,
  INCORRECT_GROUP_VERIFICATION_CODE: `Incorrect group verification code`,
  INCORRECT_VERIFICATION_CODE: `Incorrect verification code`,
  INVALID_DATE_RANGE: `Invalid date range`,
  INVALID_COUNTRY: `Invalid country. You must either supply a valid code or name, according to the ISO 3166-1 standard. Please see: https://en.wikipedia.org/wiki/ISO_3166-1_alpha-2`,
  INVALID_PERIOD: `Invalid period`,
  INVALID_USERNAME: `Invalid username`,
  INVALID_USERNAMES_FOUND: `Invalid player usernames found`,
  MISSING_ADMIN_PASSWORD: `Required parameter 'adminPassword' is undefined`,
  MISSING_GROUP_VERIFICATION_CODE: `Required parameter 'groupVerificationCode' is undefined`,
  MISSING_VERIFICATION_CODE: `Required parameter 'verificationCode' is undefined`,
  NAME_CHANGE_NOT_FOUND: `Name change not found`,
  NAME_CHANGE_NOT_PENDING: 'Name change is not pending',
  NO_OUTDATED_MEMBERS: `This group has no outdated members (updated over 24h ago)`,
  NO_OUTDATED_PARTICIPANTS: `This competition has no outdated participants`,
  NO_SNAPSHOTS_TO_DELETE: `No snapshots found to delete`,
  NO_USERNAME_OR_GROUP_ID_PROVIDED: 'No username or group ID provided',
  NO_VALID_PARTICIPANTS: `No valid participants were found`,
  NOTHING_TO_UPDATE: `Nothing to update`,
  OLD_STATS_NOT_FOUND: `Old stats for this name change could not be found`,
  OPTED_OUT_MEMBERS_FOUND: `One or more members have opted out of joining groups`,
  OPTED_OUT_PARTICIPANTS_FOUND: `One or more participants have opted out of joining competitions`,
  PARTICIPANTS_AND_GROUP_MUTUALLY_EXCLUSIVE: `Properties "participants" and "groupId" are mutually exclusive`,
  PARTICIPANTS_AND_TEAMS_MUTUALLY_EXCLUSIVE: `Properties "participants" and "teams" are mutually exclusive`,
  PATRON_NOT_FOUND: 'Patron not found',
  PLAYER_ANNOTATION_NOT_FOUND: `Player annotation not found`,
  PLAYER_IS_ARCHIVED: `Player is archived`,
  PLAYER_IS_BLOCKED: `Player has been blocked, please contact us on Discord for more information`,
  PLAYER_IS_FLAGGED: `Player is flagged`,
  PLAYER_IS_RATE_LIMITED: `Player was updated too recently`,
  PLAYER_NOT_FOUND: 'Player not found',
  PLAYER_OPTED_OUT: `Player has opted out of tracking. If this is your account and you want to opt back in, contact us on Discord`,
  ROLE_ORDER_MUST_HAVE_UNIQUE_INDEXES: `Role Order must contain unique indexes for each role`,
  ROLE_ORDER_MUST_HAVE_UNIQUE_ROLES: `Role Order must contain unique roles`,
  RUNELITE_NAME_CHANGE_DETECTED: `Name change detected (RuneLite)`,
  TEAM_NAME_IS_REQUIRED: `Team name is a required parameter for the table type of "team"`,
  UNEXPECTED_DATABASE_ERROR: `An unexpected database error occurred. Please try again later.`,
  VALIDATION_ERROR: `Validation error`
} as const;

type ErrorCode = keyof typeof ErrorMessageMap;

interface ErrorParams {
  code: ErrorCode;
  subError?: unknown;
  message?: string;
  data?: unknown;
}

abstract class APIError extends Error {
  abstract statusCode: number;

  code: ErrorCode;
  data: unknown;
  subError: unknown;

  constructor({ message, code, data, subError }: ErrorParams) {
    super(message ?? ErrorMessageMap[code] ?? 'Unknown error');

    this.code = code;
    this.data = data;
    this.subError = subError;
    this.name = new.target.name;

    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class RateLimitErrorZ extends APIError {
  statusCode = 429;
}

export class ForbiddenErrorZ extends APIError {
  statusCode = 403;
}

export class BadRequestErrorZ extends APIError {
  statusCode = 400;
}

export class ConflictErrorZ extends APIError {
  statusCode = 409;
}

export class NotFoundErrorZ extends APIError {
  statusCode = 404;
}

export class ServerErrorZ extends APIError {
  statusCode = 500;
}

export class ServiceUnavailableError extends APIError {
  statusCode = 503;
}

export class BadRequestError extends Error {
  message: string;
  name: string;
  statusCode: number;
  data: unknown;

  constructor(message: string, data?: unknown) {
    super(message);
    this.message = message;
    this.name = 'BadRequestError';
    this.statusCode = 400;
    this.data = data;
  }
}

export class ConflictRequestError extends Error {
  message: string;
  name: string;
  statusCode: number;
  data: unknown;

  constructor(message: string, data?: unknown) {
    super(message);
    this.message = message;
    this.name = 'ConflictRequestError';
    this.statusCode = 409;
    this.data = data;
  }
}

export class ForbiddenError extends Error {
  message: string;
  name: string;
  statusCode: number;
  data: unknown;

  constructor(message: string, data?: unknown) {
    super(message);
    this.message = message;
    this.name = 'ForbiddenError';
    this.statusCode = 403;
    this.data = data;
  }
}

export class NotFoundError extends Error {
  message: string;
  name: string;
  statusCode: number;

  constructor(message: string) {
    super(message);
    this.message = message;
    this.name = 'NotFoundError';
    this.statusCode = 404;
  }
}

export class RateLimitError extends Error {
  message: string;
  name: string;
  statusCode: number;

  constructor(message: string) {
    super(message);
    this.message = message;
    this.name = 'RateLimitError';
    this.statusCode = 429;
  }
}

export class ServerError extends Error {
  message: string;
  name: string;
  statusCode: number;

  constructor(message: string) {
    super(message);
    this.message = message;
    this.name = 'ServerError';
    this.statusCode = 500;
  }
}
