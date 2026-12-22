export type ServiceDeskErrorKind =
  /** System down / timeout / network failure, even after the retries. */
  | 'unavailable'
  | 'not_found'
  | 'forbidden'
  | 'unauthorized'
  /** Business rule: duplicate, closed ticket, reopening window… (see `code`). */
  | 'conflict'
  | 'validation'
  /** Response outside the contract. */
  | 'invalid_response'
  | 'unknown';

export class ServiceDeskError extends Error {
  constructor(
    readonly kind: ServiceDeskErrorKind,
    message: string,
    readonly options: {
      readonly status?: number;
      /** Stable code from the service, e.g. "possible_duplicate". */
      readonly code?: string;
      readonly details?: unknown;
      readonly attempts?: number;
      readonly cause?: unknown;
    } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ServiceDeskError';
  }

  get status(): number | undefined {
    return this.options.status;
  }

  get code(): string | undefined {
    return this.options.code;
  }

  get details(): unknown {
    return this.options.details;
  }
}

export function kindFromStatus(status: number): ServiceDeskErrorKind {
  if (status === 400 || status === 422) return 'validation';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (isTransientStatus(status)) return 'unavailable';
  return 'unknown';
}

/** Is it worth trying again? Only for transient failures and for "too many requests". */
export const isTransientStatus = (status: number): boolean => [429, 502, 503, 504].includes(status);
