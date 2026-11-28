import { db } from '@/lib/db/client';
import { scanDuplicates } from './duplicates';
import { runConsistency } from './consistency';

const INTERVAL_MS = 5 * 60_000;
const LOCK_KEY = 4343;

function logFailure(stage: string, err: unknown): void {
  const e = err as { name?: string; code?: string };
  console.error(JSON.stringify({ level: 'error', kind: 'sweep', stage, name: e?.name ?? 'Error', pgCode: e?.code }));
}

/** Duplicate scan then consistency sweep. Single-flight across processes through a session advisory lock. */
export async function runBackgroundSweep(): Promise<void> {
  const conn = await db().reserve();
  try {
    const [{ got }] = await conn<{ got: boolean }[]>`SELECT pg_try_advisory_lock(${LOCK_KEY}) AS got`;
    if (!got) return;
    try {
      await scanDuplicates(null).catch((e) => logFailure('duplicates', e));
      await runConsistency(null, {}).catch((e) => logFailure('consistency', e));
    } finally {
      await conn`SELECT pg_advisory_unlock(${LOCK_KEY})`;
    }
  } finally {
    conn.release();
  }
}

const g = globalThis as unknown as { __rrSweep?: ReturnType<typeof setInterval> };

export function startSweepInterval(): void {
  if (g.__rrSweep || process.env.NEXT_PHASE === 'phase-production-build') return;
  const tick = () => void runBackgroundSweep().catch((e) => logFailure('sweep', e));
  g.__rrSweep = setInterval(tick, INTERVAL_MS);
  g.__rrSweep.unref?.();
  setTimeout(tick, 30_000).unref?.();
}
