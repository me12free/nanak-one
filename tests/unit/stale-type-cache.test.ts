import { beforeEach, describe, expect, it, vi } from 'vitest';

const reset = vi.fn(async () => undefined);
vi.mock('server-only', () => ({}));
vi.mock('@/lib/env', () => ({ env: () => ({ appOrigin: 'http://localhost:3000' }) }));
vi.mock('@/lib/db/client', async (orig) => {
  const real = await orig<typeof import('@/lib/db/client')>();
  return { ...real, resetDbPools: reset };
});

const { isStaleTypeCacheError } = await import('@/lib/db/client');
const { handle, json } = await import('@/lib/http/route');

const stale = Object.assign(new Error('cache lookup failed for type 16423'), { code: 'XX000' });
const req = (method: string) => new Request('http://localhost:3000/api/x', { method });

beforeEach(() => reset.mockClear());

describe('stale type cache recovery', () => {
  it('recognises only XX000 cache lookup failures', () => {
    expect(isStaleTypeCacheError(stale)).toBe(true);
    expect(isStaleTypeCacheError(Object.assign(new Error('other internal error'), { code: 'XX000' }))).toBe(false);
    expect(isStaleTypeCacheError(Object.assign(new Error('cache lookup failed'), { code: '23505' }))).toBe(false);
    expect(isStaleTypeCacheError(null)).toBe(false);
  });

  it('renews the pool and retries a read once', async () => {
    const fn = vi.fn().mockRejectedValueOnce(stale).mockResolvedValueOnce(json({ ok: true }));
    const res = await handle(fn)(req('GET'), undefined);
    expect(res.status).toBe(200);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('renews the pool but does not replay an unmarked mutation', async () => {
    const fn = vi.fn().mockRejectedValue(stale);
    const res = await handle(fn)(req('POST'), undefined);
    expect(res.status).toBe(500);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('retries a mutation marked retryStaleTypes (sign-in) once, and only once', async () => {
    const ok = vi.fn().mockRejectedValueOnce(stale).mockResolvedValueOnce(json({ ok: true }));
    expect((await handle(ok, { retryStaleTypes: true })(req('POST'), undefined)).status).toBe(200);
    const bad = vi.fn().mockRejectedValue(stale);
    expect((await handle(bad, { retryStaleTypes: true })(req('POST'), undefined)).status).toBe(500);
    expect(bad).toHaveBeenCalledTimes(2);
  });

  it('leaves other errors alone', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('boom'));
    expect((await handle(fn)(req('GET'), undefined)).status).toBe(500);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
  });
});
