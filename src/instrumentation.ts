export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { checkEnvOrExit } = await import('@/lib/env');
    const e = checkEnvOrExit();
    if (!e.aiEnabled) console.info(JSON.stringify({ level: 'info', msg: 'AI features disabled; structured views only' }));
    if (process.env.DISABLE_SWEEP !== 'true') (await import('@/lib/services/sweep')).startSweepInterval();
  }
}

// Server-rendered pages do not go through handle(); renew the pool here so the next page load recovers.
export async function onRequestError(err: unknown) {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { isStaleTypeCacheError, resetDbPools } = await import('@/lib/db/client');
    if (isStaleTypeCacheError(err)) await resetDbPools();
  }
}
