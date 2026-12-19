/**
 * Typed error model — docs/03-architecture.md §9.
 * Every failure the server surfaces to a client is one of these codes,
 * with machine-readable details so agents can branch deterministically.
 */

export type ErrorCode =
  | 'RATE_LIMITED'
  | 'NETWORK_DOW'
  | 'QUOTE_STALE'
  | 'PRICE_SOURCE_DISAGREEMENT'
  | 'POLICY_DENIED'
  | 'SIMULATION_FAILED'
  | 'USER_DECLINED'
  | 'STALE_TX'
  | 'ADAPTER_UNAVAILABLE'
  | 'CONFIG_MISSING'
  | 'UNSUPPORTED_NETWORK'
  | 'UPSTREAM_ERROR'
  | 'VALIDATION'
  | 'DATA_UNAVAILABLE'
  | 'NOT_IMPLEMENTED'
  | 'INTERNAL';

export class TypedError extends Error {
  readonly code: ErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'TypedError';
    this.code = code;
    this.details = details;
  }

  toJSON(): { error: ErrorCode; message: string; details?: Record<string, unknown> } {
    return { error: this.code, message: this.message, ...(this.details ? { details: this.details } : {}) };
  }
}

/** Normalize any thrown value into a TypedError (fail-closed: unknown errors become INTERNAL). */
export function typedError(e: unknown): TypedError {
  if (e instanceof TypedError) return e;
  if (e instanceof Error) return new TypedError('INTERNAL', e.message, { cause: e.name });
  return new TypedError('INTERNAL', String(e));
}

export function assert(
  cond: unknown,
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
): asserts cond {
  if (!cond) throw new TypedError(code, message, details);
}