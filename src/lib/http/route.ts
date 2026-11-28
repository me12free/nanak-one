import { NextResponse } from 'next/server';
import { z } from 'zod';
import { env } from '@/lib/env';
import { isStaleTypeCacheError, resetDbPools } from '@/lib/db/client';
import { HttpError, isHttpError } from './errors';

const NO_STORE = { 'Cache-Control': 'no-store' };

export function json<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: NO_STORE });
}

export function noContent(): NextResponse {
  return new NextResponse(null, { status: 204, headers: NO_STORE });
}

export function errorResponse(err: unknown, requestId?: string | null): NextResponse {
  if (isHttpError(err)) {
    const safeDetails = err.code === 'validation_error' || err.code === 'verification_failed' || err.status === 428 ? err.details : undefined;
    return NextResponse.json(
      { error: { code: err.code, message: err.message, ...(requestId ? { requestId } : {}), ...(safeDetails ? { details: safeDetails } : {}) } },
      { status: err.status, headers: { ...NO_STORE, ...(err.status === 429 ? { 'Retry-After': '60' } : {}) } },
    );
  }
  const e = err as { name?: string; code?: string };
  console.error(JSON.stringify({ level: 'error', requestId, kind: 'unhandled', name: e?.name ?? 'Error', pgCode: e?.code }));
  return NextResponse.json(
    { error: { code: 'internal_error', message: 'Something went wrong.', ...(requestId ? { requestId } : {}) } },
    { status: 500, headers: NO_STORE },
  );
}

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

/**
 * Wraps a route handler: maps errors to the {error:{code,message}} contract. Each handler still calls guard() itself.
 * A stale type cache (after a schema reset) renews the pool; reads are retried once, and so are handlers marked
 * retryStaleTypes because their first database step is a read. Other mutations fail once and are not replayed.
 */
export function handle<C>(fn: Handler<C>, opts: { retryStaleTypes?: boolean } = {}): Handler<C> {
  return async (req, ctx) => {
    try {
      return await fn(req, ctx);
    } catch (err) {
      if (isStaleTypeCacheError(err)) {
        await resetDbPools();
        if (req.method === 'GET' || req.method === 'HEAD' || opts.retryStaleTypes) {
          try {
            return await fn(req, ctx);
          } catch (again) {
            return errorResponse(again, req.headers.get('x-request-id'));
          }
        }
      }
      return errorResponse(err, req.headers.get('x-request-id'));
    }
  };
}

function zodToHttp(error: z.ZodError): HttpError {
  return new HttpError(400, 'validation_error', 'Some fields are missing or invalid.', {
    fields: error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })),
  });
}

export function checkOrigin(req: Request): void {
  const origin = req.headers.get('origin');
  const allowed = env().appOrigin;
  const host = req.headers.get('host');
  const sameHost = (o: string) => {
    try {
      return new URL(o).host === host;
    } catch {
      return false;
    }
  };
  if (origin) {
    if (origin !== allowed && !sameHost(origin)) throw new HttpError(403, 'bad_origin', 'Request origin not allowed.');
    return;
  }
  const referer = req.headers.get('referer');
  if (!referer) throw new HttpError(403, 'bad_origin', 'Request origin not allowed.');
  let refOrigin: string;
  try {
    refOrigin = new URL(referer).origin;
  } catch {
    throw new HttpError(403, 'bad_origin', 'Request origin not allowed.');
  }
  if (refOrigin !== allowed && !sameHost(refOrigin)) throw new HttpError(403, 'bad_origin', 'Request origin not allowed.');
}

export async function parseBody<S extends z.ZodType>(req: Request, schema: S, maxBytes = 64 * 1024): Promise<z.infer<S>> {
  checkOrigin(req);
  const ct = req.headers.get('content-type') ?? '';
  if (!ct.toLowerCase().startsWith('application/json')) throw new HttpError(415, 'unsupported_media_type', 'Send JSON.');
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > maxBytes) throw new HttpError(413, 'payload_too_large', 'Request is too large.');
  const text = await req.text();
  if (Buffer.byteLength(text) > maxBytes) throw new HttpError(413, 'payload_too_large', 'Request is too large.');
  let raw: unknown;
  try {
    raw = text.length ? JSON.parse(text) : {};
  } catch {
    throw new HttpError(400, 'validation_error', 'Body is not valid JSON.');
  }
  const r = schema.safeParse(raw);
  if (!r.success) throw zodToHttp(r.error);
  return r.data;
}

/** For mutations without a body (logout): still enforce the Origin check. */
export function assertMutationOrigin(req: Request): void {
  checkOrigin(req);
}

export function parseQuery<S extends z.ZodType>(req: Request, schema: S): z.infer<S> {
  const url = new URL(req.url);
  const obj: Record<string, string> = {};
  url.searchParams.forEach((v, k) => {
    if (v !== '') obj[k] = v;
  });
  const r = schema.safeParse(obj);
  if (!r.success) throw zodToHttp(r.error);
  return r.data;
}

export async function parseParams<S extends z.ZodType>(params: Promise<unknown> | unknown, schema: S): Promise<z.infer<S>> {
  const r = schema.safeParse(await params);
  if (!r.success) throw new HttpError(404, 'not_found');
  return r.data;
}
