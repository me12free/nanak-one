import type { ErrorCode } from '@/lib/contracts';

const DEFAULT_MESSAGES: Partial<Record<ErrorCode, string>> = {
  validation_error: 'Some fields are missing or invalid.',
  unauthenticated: 'Please sign in.',
  forbidden: 'Your role does not allow this.',
  not_found: 'Not found.',
  identity_check_required: 'Check the patient identity first.',
  already_confirmed: 'This record is already linked to a patient.',
  version_conflict: 'Someone else changed this item. Reload and try again.',
  rate_limited: 'Too many attempts. Wait a minute and try again.',
  internal_error: 'Something went wrong.',
};

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode,
    message?: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message ?? DEFAULT_MESSAGES[code] ?? code);
    this.name = 'HttpError';
  }
}

export const isHttpError = (e: unknown): e is HttpError => e instanceof HttpError;
