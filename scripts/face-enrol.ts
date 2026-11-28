/** Computes encrypted face templates for every patient with a photo on file. Safe to re-run: unchanged photos are skipped. */
import { checkEnvOrExit } from '../src/lib/env';
import { closeDb, db } from '../src/lib/db/client';
import { enrolFromPhoto } from '../src/lib/services/face';

async function main() {
  checkEnvOrExit();
  const sql = db();
  const rows = await sql<{ patient_id: string }[]>`SELECT patient_id FROM patient_photos WHERE retired_at IS NULL ORDER BY patient_id`;
  const counts: Record<string, number> = {};
  for (const r of rows) {
    const out = await enrolFromPhoto(sql, r.patient_id, null);
    counts[out] = (counts[out] ?? 0) + 1;
    if (out === 'unavailable') break;
  }
  console.info(`face enrolment: ${JSON.stringify(counts)} of ${rows.length} photos`);
}

main()
  .then(() => closeDb())
  .catch(async (e: unknown) => {
    console.error(`face enrolment failed: ${(e as Error).message}`);
    await closeDb();
    process.exit(1);
  });
