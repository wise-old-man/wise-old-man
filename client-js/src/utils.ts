export interface PaginationOptions {
  limit?: number;
  offset?: number;
}

interface APIErrorData {
  code?: string;
  message: string;
  data?: unknown;
}

function traverseTransform(input: unknown, transformation: (i: unknown) => unknown): unknown {
  if (Array.isArray(input)) {
    return input.map(item => traverseTransform(item, transformation));
  }

  if (input !== null && typeof input === 'object') {
    return Object.fromEntries(
      Object.keys(input).map(key => [key, traverseTransform(input[key], transformation)])
    );
  }

  return transformation(input);
}

function isValidISODate(input: unknown) {
  if (!input || typeof input !== 'string') return false;

  // Validate this input string is a ISO 8601 date
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(input);
}

export function transformDates(input: unknown) {
  return traverseTransform(input, val => (isValidISODate(val) ? new Date(val as string) : val));
}

export function handleError(status: number, path: string, data?: APIErrorData): never {
  // Error responses without a valid JSON body still throw, with a generic message.
  const params: ErrorParams = {
    resource: path,
    message: data?.message ?? 'Unexpected error',
    code: data?.code,
    data: data?.data
  };

  switch (status) {
    case 400:
      throw new BadRequestError(params);
    case 403:
      throw new ForbiddenError(params);
    case 404:
      throw new NotFoundError(params);
    case 409:
      throw new ConflictError(params);
    case 429:
      throw new RateLimitError(params);
    case 503:
      throw new ServiceUnavailableError(params);
    default:
      throw new InternalServerError(params);
  }
}

interface ErrorParams {
  resource: string;
  message: string;
  code?: string;
  data?: unknown;
}

abstract class APIError extends Error {
  abstract name: string;
  abstract statusCode: number;

  resource: string;
  code?: string;
  data?: unknown;

  constructor({ resource, message, code, data }: ErrorParams) {
    super(message);
    this.resource = resource;
    this.code = code;
    this.data = data;
  }
}

// Names are literal strings (not new.target.name)
// so they survive minification in consumer bundles.
class BadRequestError extends APIError {
  name = 'BadRequestError';
  statusCode = 400;
}

class ForbiddenError extends APIError {
  name = 'ForbiddenError';
  statusCode = 403;
}

class NotFoundError extends APIError {
  name = 'NotFoundError';
  statusCode = 404;
}

class ConflictError extends APIError {
  name = 'ConflictError';
  statusCode = 409;
}

class RateLimitError extends APIError {
  name = 'RateLimitError';
  statusCode = 429;
}

class ServiceUnavailableError extends APIError {
  name = 'ServiceUnavailableError';
  statusCode = 503;
}

class InternalServerError extends APIError {
  name = 'InternalServerError';
  statusCode = 500;
}
