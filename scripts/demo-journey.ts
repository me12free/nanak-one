import { checkEnvOrExit } from '../src/lib/env';
import { closeDb, db } from '../src/lib/db/client';
import type { Session } from '../src/lib/auth/types';
import { ensureGoldenLanguage, ensureGoldenPatient } from './golden-patient';
import { dischargeAdmission, listFreeBeds, transferAdmission } from '../src/lib/services/patientFlow';

const MRN = 'DEMO-001229';
const STAYING_MRN = 'DEMO-000604';

async function session(username: string): Promise<Session> {
  const [u] = await db()<{ id: string; role: Session['role']; display_name: string }[]>`
    SELECT id, role, display_name FROM users WHERE username = ${username}`;
  if (!u) throw new Error(`Demo user ${username} is missing; run the seed first.`);
  return { sessionId: 'demo', userId: u.id, username, displayName: u.display_name, role: u.role, mustChangePassword: false, expiresAt: new Date(Date.now() + 60_000), requestId: 'demo-journey', ip: null };
}

/** Stands in for the two-identifier check a nurse or doctor does at the bedside before moving or discharging. */
async function bedsideCheck(s: Session, patientId: string): Promise<void> {
  await db()`
    INSERT INTO verification_events (patient_id, user_id, context, entry, plan, steps, passes, required_passes, result, valid_until)
    VALUES (${patientId}, ${s.userId}, 'chart_open', 'search', ${db().json({ source: 'demo-journey' })}, ${db().json([{ method: 'name_dob', ok: true }, { method: 'mrn', ok: true }])},
            2, 2, 'verified', now() + interval '10 minutes')`;
}

/** A second patient who stays on the Medical Ward after a move, so the moved badge and handover note show on the board. */
async function stayingPatient(nurse: Session): Promise<void> {
  const sql = db();
  const [p] = await sql<{ id: string }[]>`SELECT id FROM patients WHERE mrn = ${STAYING_MRN}`;
  if (!p) return;
  const [recent] = await sql<{ id: string }[]>`SELECT id FROM admission_moves WHERE patient_id = ${p.id} AND moved_at > now() - interval '20 hours'`;
  if (recent) return;
  const wards = await listFreeBeds(nurse);
  const sur = wards.find((w) => w.ward.code === 'SUR');
  const med = wards.find((w) => w.ward.code === 'MED');
  if (!sur?.freeBeds.length || !med?.freeBeds.length) return;
  let [adm] = await sql<{ id: string; ward_id: string }[]>`SELECT id, ward_id FROM admissions WHERE patient_id = ${p.id} AND discharged_at IS NULL`;
  if (adm && adm.ward_id === med.ward.id) return;
  if (!adm) {
    [adm] = await sql<{ id: string; ward_id: string }[]>`
      INSERT INTO admissions (patient_id, ward_id, bed_label, admitted_at, attending, primary_diagnosis)
      VALUES (${p.id}, ${sur.ward.id}, ${sur.freeBeds[0]}, now() - interval '2 days', 'Dr. Demo Surgeon', 'Cholecystitis, after laparoscopic cholecystectomy')
      RETURNING id, ward_id`;
  }
  await bedsideCheck(nurse, p.id);
  const r = await transferAdmission(nurse, adm.id, { toWardId: med.ward.id, toBedLabel: med.freeBeds[0], reason: 'New-onset atrial fibrillation, medical team to manage' });
  await sql`UPDATE admission_moves SET moved_at = now() - interval '2 hours' WHERE admission_id = ${adm.id} AND moved_at > now() - interval '1 minute'`;
  console.info(`Staying patient ${STAYING_MRN} moved to ${med.ward.name}, bed ${med.freeBeds[0]}. ${r.warnings.map((w) => w.message).join(' ') || 'No name alert.'}`);
}

async function main() {
  checkEnvOrExit();
  const sql = db();
  const nurse = await session('nurse.demo');
  const doctor = await session('doctor.demo');
  const [p] = await sql<{ id: string; given_name: string; family_name: string }[]>`SELECT id, given_name, family_name FROM patients WHERE mrn = ${MRN}`;
  if (!p) throw new Error(`Patient ${MRN} is missing; run the seed first.`);

  await stayingPatient(nurse);
  await ensureGoldenPatient(await session('clerk.demo'), nurse);
  await ensureGoldenLanguage();
  const [done] = await sql<{ id: string }[]>`
    SELECT id FROM appointments WHERE patient_id = ${p.id} AND service_point = 'OPD-GENERAL' AND appt_date = (now() AT TIME ZONE 'Africa/Nairobi')::date`;
  if (done) {
    console.info(`Demo journey already in place for ${p.given_name} ${p.family_name} (${MRN}). Nothing to do.`);
    return;
  }

  const wards = await listFreeBeds(nurse);
  const sur = wards.find((w) => w.ward.code === 'SUR');
  const med = wards.find((w) => w.ward.code === 'MED');
  if (!sur || !med || !sur.freeBeds.length || !med.freeBeds.length) throw new Error('Surgical or Medical ward has no free bed.');

  let [adm] = await sql<{ id: string }[]>`SELECT id FROM admissions WHERE patient_id = ${p.id} AND discharged_at IS NULL`;
  if (!adm) {
    [adm] = await sql<{ id: string }[]>`
      INSERT INTO admissions (patient_id, ward_id, bed_label, admitted_at, attending, primary_diagnosis)
      VALUES (${p.id}, ${sur.ward.id}, ${sur.freeBeds[0]}, now() - interval '3 days', 'Dr. Demo Surgeon', 'Acute appendicitis, after appendicectomy')
      RETURNING id`;
    console.info(`Admitted to ${sur.ward.name}, bed ${sur.freeBeds[0]}.`);
  }

  await bedsideCheck(nurse, p.id);
  const moved = await transferAdmission(nurse, adm.id, {
    toWardId: med.ward.id,
    toBedLabel: med.freeBeds[0],
    reason: 'Post-operative fever, medical review requested',
  });
  await sql`UPDATE admission_moves SET moved_at = now() - interval '1 day' WHERE admission_id = ${adm.id} AND moved_at > now() - interval '1 minute'`;
  console.info(`Moved to ${med.ward.name}, bed ${med.freeBeds[0]}. ${moved.warnings.map((w) => w.message).join(' ') || 'No name alert.'}`);

  await bedsideCheck(doctor, p.id);
  const today = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
  await dischargeAdmission(doctor, adm.id, { followUp: { date: today, servicePoint: 'OPD-GENERAL', reason: 'Wound check and review after discharge' } });
  console.info(`Discharged with a follow-up today at OPD-GENERAL. Patient: ${p.given_name} ${p.family_name} (${MRN}).`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
