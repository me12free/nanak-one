import { closeDb, db } from '../../src/lib/db/client';
import { blindIndex, encrypt, normalizeId } from '../../src/lib/crypto';
import { DEMO_BIRTH_CERTIFICATES } from './specimen-patients';

/** Records the synthetic birth certificate numbers printed on the demo specimens. Idempotent; never overwrites. */
async function main() {
  const sql = db();
  for (const [mrn, number] of Object.entries(DEMO_BIRTH_CERTIFICATES)) {
    const r = await sql`
      UPDATE patients SET birth_cert_enc = ${encrypt(normalizeId(number), 'birth_cert')}, birth_cert_bidx = ${blindIndex('national_id', number)}
      WHERE mrn = ${mrn} AND birth_cert_bidx IS NULL`;
    console.info(`${mrn}: ${r.count ? 'birth certificate recorded' : 'already set or not found'}`);
  }
  await closeDb();
}

void main();
