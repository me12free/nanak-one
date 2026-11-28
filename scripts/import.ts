import { readFile } from 'node:fs/promises';
import { AdapterId } from '../src/lib/contracts';
import { checkEnvOrExit } from '../src/lib/env';
import { closeDb } from '../src/lib/db/client';
import { getAdapter, importRecords } from '../src/lib/adapters';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  checkEnvOrExit();
  const adapterArg = AdapterId.safeParse(arg('adapter') ?? 'json');
  const valueFlags = new Set(['--adapter', '--mapping']);
  const file = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !valueFlags.has(all[i - 1] ?? '')).pop();
  if (!adapterArg.success || !file) {
    console.error('Usage: import --adapter csv|json [--mapping mapping.json] <file>');
    process.exit(2);
  }
  const mappingPath = arg('mapping');
  const mapping = mappingPath ? (JSON.parse(await readFile(mappingPath, 'utf8')) as Record<string, string>) : undefined;
  const payload = await readFile(file, 'utf8');
  const result = await importRecords(getAdapter(adapterArg.data).parse(payload, { mapping }), {
    adapter: adapterArg.data,
    actor: null,
    startedBy: null,
  });
  console.info(
    JSON.stringify({
      batchId: result.batchId,
      received: result.received,
      inserted: result.inserted,
      duplicates: result.duplicates,
      rejected: result.rejected.length,
      matchingCreated: result.matchingCreated,
    }),
  );
  for (const r of result.rejected.slice(0, 50)) console.info(`line ${r.line}: ${r.error}`);
}

main()
  .catch((err: unknown) => {
    const e = err as { name?: string; code?: string };
    console.error(`Import failed: ${e?.name ?? 'Error'} ${e?.code ?? ''}`);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
