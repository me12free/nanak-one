import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { ConfirmIdentifier, Role } from '../src/lib/contracts';
import { SeedExtras } from '../src/lib/contracts';
import { checkEnvOrExit } from '../src/lib/env';
import { closeDb, db } from '../src/lib/db/client';
import { decrypt, encrypt, randomToken, sealIdentifier, sha256 } from '../src/lib/crypto';
import { hashPassword } from '../src/lib/auth/password';
import type { Session } from '../src/lib/auth/types';
import { writeAudit } from '../src/lib/audit';
import { explainPair } from '../src/lib/matching';
import { getAdapter, importRecords } from '../src/lib/adapters';
import { runBackgroundSweep } from '../src/lib/services/sweep';
import { createTicket } from '../src/lib/services/queues';
import { z } from 'zod';

const QueueFixture = z.object({
  servicePoints: z.array(z.object({ code: z.string().regex(/^[A-Z0-9-]{2,20}$/), name: z.string().min(1).max(80), room: z.string().min(1).max(40).nullish() })),
  tickets: z.array(z.object({ servicePoint: z.string().regex(/^[A-Z0-9-]{2,20}$/), ticketNo: z.string().regex(/^[A-Z]?\d{1,4}$/), mrn: z.string(), arrivedAt: z.string() })),
});
import { getMatchContext, invalidateMatchContext } from '../src/lib/services/_shared';
import { attachOrderPatient, patientIdentity, recordIdentity } from '../src/lib/services/matching';
import { confirmLink } from '../src/lib/services/links';

const FIXTURES_DIR = process.env.FIXTURES_DIR ?? path.join(process.cwd(), 'scripts/fixtures');
const MAX_PHOTO_BYTES = 307_200;
const FIXTURE_NOW = '2026-11-29T06:00:00Z';

const USERS: { username: string; displayName: string; role: Role }[] = [
  { username: 'nurse.demo', displayName: 'Nurse Demo One', role: 'nurse' },
  { username: 'nurse2.demo', displayName: 'Nurse Demo Two', role: 'nurse' },
  { username: 'doctor.demo', displayName: 'Doctor Demo', role: 'doctor' },
  { username: 'clerk.demo', displayName: 'Records Clerk Demo', role: 'records_clerk' },
  { username: 'lab.demo', displayName: 'Lab Technician Demo', role: 'lab' },
  { username: 'pharmacist.demo', displayName: 'Pharmacist Demo', role: 'pharmacist' },
  { username: 'admin.demo', displayName: 'Administrator Demo', role: 'admin' },
  { username: 'auditor.demo', displayName: 'Auditor Demo', role: 'auditor' },
];

function fixturePath(rel: string): string {
  const full = path.resolve(FIXTURES_DIR, rel);
  if (!full.startsWith(path.resolve(FIXTURES_DIR) + path.sep)) throw new Error('fixture path escapes the fixtures folder');
  return full;
}

async function main() {
  const env = checkEnvOrExit();
  if (process.argv.includes('--reset')) {
    console.error('Use `npm run db:reset` (or migrate.mjs --reset then seed.mjs) to reset the database.');
    process.exit(2);
  }
  if (env.seedUserPassword.length < 12) {
    console.error('FATAL: SEED_USER_PASSWORD invalid');
    process.exit(1);
  }
  const sql = db();
  const [{ n: userCount }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM users`;
  if (process.argv.includes('--if-empty') && userCount > 0) {
    console.info('Database already has users; seed skipped.');
    return;
  }

  const pwHash = await hashPassword(env.seedUserPassword);
  for (const u of USERS) {
    await sql`
      INSERT INTO users (username, display_name, role, password_hash)
      VALUES (${u.username}, ${u.displayName}, ${u.role}, ${pwHash}) ON CONFLICT (username) DO NOTHING`;
  }
  const [clerk] = await sql<{ id: string }[]>`SELECT id FROM users WHERE username = 'clerk.demo'`;
  const session: Session = {
    sessionId: 'seed',
    userId: clerk.id,
    username: 'clerk.demo',
    displayName: 'Records Clerk Demo',
    role: 'records_clerk',
    mustChangePassword: false,
    expiresAt: new Date(Date.now() + 3_600_000),
    requestId: 'seed',
    ip: null,
  };
  const actor = { userId: clerk.id, role: 'records_clerk' as const, requestId: 'seed' };

  const extrasFile = path.join(FIXTURES_DIR, 'extras.json');
  const extras = existsSync(extrasFile) ? SeedExtras.parse(JSON.parse(await readFile(extrasFile, 'utf8'))) : null;
  if (!extras) console.warn('No extras.json in fixtures; wards, profiles, photos and wristbands skipped.');

  for (const w of extras?.wards ?? []) {
    await sql`INSERT INTO wards (code, name) VALUES (${w.code}, ${w.name}) ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name`;
  }

  const recordsFile = path.join(FIXTURES_DIR, 'records.json');
  let imported = { received: 0, inserted: 0, duplicates: 0, rejected: 0, matchingCreated: 0 };
  if (existsSync(recordsFile)) {
    const payload = await readFile(recordsFile, 'utf8');
    const r = await importRecords(getAdapter('json').parse(payload), { adapter: 'json', actor, startedBy: clerk.id, runSweep: false });
    imported = { received: r.received, inserted: r.inserted, duplicates: r.duplicates, rejected: r.rejected.length, matchingCreated: r.matchingCreated };
    for (const rej of r.rejected.slice(0, 20)) console.warn(`records.json line ${rej.line}: ${rej.error}`);
  } else console.warn('No records.json in fixtures.');

  const mrnRows = await sql<{ id: string; mrn: string }[]>`SELECT id, mrn FROM patients`;
  const byMrn = new Map(mrnRows.map((r) => [r.mrn, r.id]));
  const pid = (mrn: string): string | null => {
    const id = byMrn.get(mrn) ?? null;
    if (!id) console.warn(`Unknown MRN in extras: ${mrn}`);
    return id;
  };
  const counts = { profiles: 0, guardians: 0, photos: 0, wristbands: 0, confirmed: 0, queue: 0 };

  for (const p of extras?.profiles ?? []) {
    const id = pid(p.mrn);
    if (!id) continue;
    await sql.begin(async (tx) => {
      await tx`
        INSERT INTO patient_id_profiles (patient_id, flags, updated_by) VALUES (${id}, ${tx.array(p.flags)}, ${clerk.id})
        ON CONFLICT (patient_id) DO UPDATE SET flags = EXCLUDED.flags, updated_by = EXCLUDED.updated_by, updated_at = now()`;
      await writeAudit(tx, { actor, action: 'identity.profile_update', entityType: 'patient', entityId: id, patientId: id, details: { flags: p.flags } });
    });
    counts.profiles += 1;
  }

  for (const g of extras?.guardians ?? []) {
    const id = pid(g.mrn);
    if (!id) continue;
    const guardianPatientId = g.guardianMrn ? pid(g.guardianMrn) : null;
    const phone = sealIdentifier('phone', g.phone);
    await sql.begin(async (tx) => {
      await tx`
        INSERT INTO patient_guardians (patient_id, guardian_patient_id, guardian_name, relation, phone_enc, phone_bidx, is_primary, created_by)
        VALUES (${id}, ${guardianPatientId}, ${g.guardianName}, ${g.relation}, ${phone?.enc ?? null}, ${phone?.bidx ?? null}, ${g.isPrimary}, ${clerk.id})`;
      await writeAudit(tx, { actor, action: 'identity.profile_update', entityType: 'patient', entityId: id, patientId: id, details: { guardianAdded: g.relation } });
    });
    counts.guardians += 1;
  }

  for (const ph of extras?.photos ?? []) {
    const id = pid(ph.mrn);
    if (!id) continue;
    let bytes: Buffer | null = null;
    try {
      bytes = await readFile(fixturePath(ph.file));
    } catch {
      bytes = null;
    }
    if (!bytes) {
      console.warn(`Photo file missing: ${ph.file}`);
      continue;
    }
    if (bytes.length > MAX_PHOTO_BYTES) {
      console.warn(`Photo over 300 KB skipped: ${ph.file}`);
      continue;
    }
    await sql.begin(async (tx) => {
      await tx`UPDATE patient_photos SET retired_at = now() WHERE patient_id = ${id} AND retired_at IS NULL`;
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO patient_photos (patient_id, image_enc, mime, byte_size, sha256, synthetic, consent_recorded, captured_by)
        VALUES (${id}, ${encrypt(bytes, 'photo')}, ${ph.mime}, ${bytes.length}, ${sha256(bytes)}, true, true, ${clerk.id}) RETURNING id`;
      await writeAudit(tx, { actor, action: 'photo.capture', entityType: 'patient_photo', entityId: row.id, patientId: id, details: { synthetic: true } });
    });
    counts.photos += 1;
  }

  for (const wb of extras?.wristbands ?? []) {
    const id = pid(wb.mrn);
    if (!id) continue;
    await sql.begin(async (tx) => {
      for (let i = 0; i < wb.revokedReprints; i++) {
        await tx`
          INSERT INTO wristbands (patient_id, token, issued_by, issued_at, revoked_at, revoke_reason)
          VALUES (${id}, ${randomToken(16)}, ${clerk.id}, now() - interval '2 days', now() - interval '1 day', 'reprint')`;
      }
      await tx`UPDATE wristbands SET revoked_at = now(), revoke_reason = 'reprint' WHERE patient_id = ${id} AND revoked_at IS NULL`;
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO wristbands (patient_id, token, issued_by) VALUES (${id}, ${randomToken(16)}, ${clerk.id}) RETURNING id`;
      await writeAudit(tx, { actor, action: 'wristband.issue', entityType: 'wristband', entityId: row.id, patientId: id, details: { reprints: wb.revokedReprints } });
    });
    counts.wristbands += 1;
  }

  invalidateMatchContext();
  const ctx = await getMatchContext(sql);
  for (const cl of extras?.confirmLinks ?? []) {
    const patientId = pid(cl.mrn);
    if (!patientId) continue;
    const [rec] = await sql<{ id: string }[]>`SELECT id FROM source_records WHERE origin = ${cl.origin} AND origin_ref = ${cl.originRef}`;
    if (!rec) {
      console.warn(`confirmLinks: no source record ${cl.origin}/${cl.originRef}`);
      continue;
    }
    const [already] = await sql<{ patient_id: string }[]>`
      SELECT patient_id FROM record_links WHERE source_record_id = ${rec.id} AND status = 'confirmed'`;
    if (already) {
      if (already.patient_id !== patientId) console.warn(`confirmLinks: ${cl.origin}/${cl.originRef} already confirmed to another patient`);
      continue;
    }
    let [link] = await sql<{ id: string; version: number }[]>`
      SELECT id, version FROM record_links WHERE source_record_id = ${rec.id} AND patient_id = ${patientId} AND status = 'candidate'`;
    if (!link) {
      const [r] = await sql.unsafe<Parameters<typeof recordIdentity>[0][]>(
        `SELECT id, raw_name, name_search, name_phonetic, parsed_dob::text AS dob, dob_precision, raw_sex, national_id_bidx, sha_bidx, phone_bidx
         FROM source_records WHERE id = $1`,
        [rec.id],
      );
      const [p] = await sql.unsafe<Parameters<typeof patientIdentity>[0][]>(
        `SELECT p.id, p.given_name, p.middle_names, p.family_name, p.other_names, p.dob::text AS dob, p.dob_precision, p.sex,
                p.national_id_bidx, p.sha_bidx, p.phone_bidx FROM patients p WHERE p.id = $1`,
        [patientId],
      );
      const e = explainPair(recordIdentity(r), patientIdentity(p), ctx);
      const score = Math.max(0, Math.min(100, Math.round(e.score)));
      [link] = await sql<{ id: string; version: number }[]>`
        INSERT INTO record_links (source_record_id, patient_id, status, score, band, features, conflicts, engine_version, method, suggested_by)
        VALUES (${rec.id}, ${patientId}, 'candidate', ${score}, ${score >= 60 ? 'strong' : 'possible'},
                ${sql.json(e.features as unknown as Parameters<typeof sql.json>[0])}, ${sql.array(e.conflicts as string[])}, 'm1', 'manual', ${clerk.id})
        RETURNING id, version`;
    }
    // Seeded history models a clerk who read two identifiers off the record, which name-alert patients require.
    const [onFile] = await sql<{ mrn: string; dob: string | null; dob_precision: string; phone_enc: Buffer | null; national_id_enc: Buffer | null }[]>`
      SELECT mrn, dob::text AS dob, dob_precision, phone_enc, national_id_enc FROM patients WHERE id = ${patientId}`;
    const second: ConfirmIdentifier | null =
      onFile.dob && onFile.dob_precision === 'day'
        ? { kind: 'dob', value: onFile.dob }
        : onFile.phone_enc
          ? { kind: 'phone_last4', value: decrypt(onFile.phone_enc, 'phone').toString('utf8').slice(-4) }
          : onFile.national_id_enc
            ? { kind: 'national_id', value: decrypt(onFile.national_id_enc, 'national_id').toString('utf8') }
            : null;
    const mrnLast4: ConfirmIdentifier = { kind: 'mrn_last4', value: onFile.mrn.slice(-4) };
    await confirmLink(session, link.id, {
      expectedVersion: link.version,
      reason: second ? 'Seed history' : 'Seed history, temporary MRN only',
      identifiers: second ? [mrnLast4, second] : [mrnLast4],
    });
    await sql.begin((tx) => attachOrderPatient(tx, rec.id));
    counts.confirmed += 1;
  }

  for (const q of extras?.queue ?? []) {
    const patientId = pid(q.mrn);
    if (!patientId) continue;
    await createTicket(session, q.servicePoint, { patientId });
    counts.queue += 1;
  }
  const queueFile = path.join(FIXTURES_DIR, 'queue.json');
  if (existsSync(queueFile)) {
    const qf = QueueFixture.parse(JSON.parse(await readFile(queueFile, 'utf8')));
    for (const sp of qf.servicePoints) {
      await sql`INSERT INTO service_points (code, name, room) VALUES (${sp.code}, ${sp.name}, ${sp.room ?? null}) ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, room = EXCLUDED.room`;
    }
    for (const t of [...qf.tickets].sort((a, b) => a.arrivedAt.localeCompare(b.arrivedAt))) {
      const patientId = pid(t.mrn);
      if (!patientId) continue;
      await createTicket(session, t.servicePoint, { patientId }, { ticketLabel: t.ticketNo });
      counts.queue += 1;
    }
  }

  // Fixture orders are written against a fixed demo morning; move them so "due soon" means due soon whenever the seed runs.
  await sql`UPDATE orders SET ordered_at = ordered_at + (now() - ${FIXTURE_NOW}::timestamptz),
    due_at = due_at + (now() - ${FIXTURE_NOW}::timestamptz) WHERE status = 'active'`;

  // nurse2.demo works on the Medical Ward only, so ward scoping and break-the-glass can be shown; nurse.demo floats.
  await sql`
    INSERT INTO user_wards (user_id, ward_id)
    SELECT u.id, w.id FROM users u, wards w WHERE u.username = 'nurse2.demo' AND w.code = 'MED'
    ON CONFLICT DO NOTHING`;

  await runBackgroundSweep();

  const [summary] = await sql<{ patients: number; records: number; candidates: number; confirmed: number; orders: number; attached: number; duplicates: number; flags: number }[]>`
    SELECT (SELECT count(*)::int FROM patients) AS patients,
           (SELECT count(*)::int FROM source_records) AS records,
           (SELECT count(*)::int FROM record_links WHERE status = 'candidate') AS candidates,
           (SELECT count(*)::int FROM record_links WHERE status = 'confirmed') AS confirmed,
           (SELECT count(*)::int FROM orders) AS orders,
           (SELECT count(*)::int FROM orders WHERE patient_id IS NOT NULL) AS attached,
           (SELECT count(*)::int FROM duplicate_candidates WHERE status = 'candidate') AS duplicates,
           (SELECT count(*)::int FROM consistency_flags WHERE status = 'open') AS flags`;
  console.info(JSON.stringify({ users: USERS.length, imported, extras: counts, totals: summary }));
}

main()
  .catch((err: unknown) => {
    const e = err as { name?: string; code?: string; message?: string };
    console.error(`Seed failed: ${e?.name ?? 'Error'} ${e?.code ?? ''} ${e?.code ? '' : (e?.message ?? '')}`);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
