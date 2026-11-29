import postgres from 'postgres';
import { env } from '@/lib/env';

export type Sql = postgres.Sql;
export type Tx = postgres.TransactionSql;
export type Db = Sql | Tx;

const g = globalThis as unknown as { __rrSql?: Sql; __rrOwnerSql?: Sql };

function connect(url: string, max: number): Sql {
  return postgres(url, {
    max,
    idle_timeout: 30,
    connect_timeout: 10,
    onnotice: () => {},
    types: { bigint: postgres.BigInt },
    // "Today" for queues, appointments and shift reports must follow the hospital's clock, not UTC.
    connection: { TimeZone: process.env.HOSPITAL_TIMEZONE || 'Africa/Nairobi' },
  });
}

/** App connection pool: runs as the non-owner role, which cannot rewrite audit_log. */
export function db(): Sql {
  g.__rrSql ??= connect(env().databaseUrl, 10);
  return g.__rrSql;
}

/** Owner connection, for migrations and reset only. */
export function ownerDb(): Sql {
  g.__rrOwnerSql ??= connect(env().databaseOwnerUrl, 2);
  return g.__rrOwnerSql;
}

export async function closeDb(): Promise<void> {
  await Promise.all([g.__rrSql?.end({ timeout: 5 }), g.__rrOwnerSql?.end({ timeout: 5 })]);
  g.__rrSql = undefined;
  g.__rrOwnerSql = undefined;
}

export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const e = err as { code?: string; constraint_name?: string };
  return e?.code === '23505' && (!constraint || e.constraint_name === constraint);
}

export function pgCode(err: unknown): string | undefined {
  return (err as { code?: string })?.code;
}

/**
 * After a schema reset or a migration that recreates types, pooled connections hold prepared statements bound
 * to type OIDs that no longer exist, and Postgres answers XX000 "cache lookup failed for type".
 */
export function isStaleTypeCacheError(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  return e?.code === 'XX000' && typeof e.message === 'string' && e.message.includes('cache lookup failed');
}

let resetting: Promise<void> | null = null;

/** Drops the app pools so the next db() call opens fresh connections. Concurrent callers share one reset. */
export function resetDbPools(): Promise<void> {
  resetting ??= (async () => {
    const old = [g.__rrSql, g.__rrOwnerSql];
    g.__rrSql = undefined;
    g.__rrOwnerSql = undefined;
    await Promise.all(old.map((p) => p?.end({ timeout: 5 }).catch(() => undefined)));
  })().finally(() => {
    resetting = null;
  });
  return resetting;
}
