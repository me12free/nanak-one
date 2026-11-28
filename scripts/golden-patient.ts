import type { Session } from '../src/lib/auth/types';
import type { SourceRecordInput } from '../src/lib/contracts/import';
import { db } from '../src/lib/db/client';
import { writeAudit } from '../src/lib/audit';
import { sealIdentifier } from '../src/lib/crypto';
import { runImport } from '../src/lib/services/imports';
import { handoverNote, type HandoverFact } from '../src/lib/ai/handover';

export const GOLDEN_MRN = 'DEMO-000417';

const ID = { rawName: 'Mohamed Ahmed', rawDob: '1958-10-11', rawSex: 'male' as const, mrn: GOLDEN_MRN };

function monthsAgo(m: number, day = 10): string {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - m, day);
  d.setUTCHours(7, 30, 0, 0);
  return d.toISOString();
}

function visit(n: number, m: number, sys: number, dia: number, kg: number, hba1c?: number): SourceRecordInput[] {
  const at = monthsAgo(m);
  const out: SourceRecordInput[] = [
    {
      origin: 'outpatient',
      originRef: `GOLD-OPD-${n}`,
      title: 'Diabetes and hypertension clinic review',
      recordedAt: at,
      identity: ID,
      clinical: {
        observations: [
          { code: 'BP_SYS', rawName: 'Systolic blood pressure', valueNum: sys, unit: 'mmHg', refHigh: 139, flag: sys > 139 ? 'H' : 'N', effectiveAt: at },
          { code: 'BP_DIA', rawName: 'Diastolic blood pressure', valueNum: dia, unit: 'mmHg', refHigh: 89, flag: dia > 89 ? 'H' : 'N', effectiveAt: at },
          { code: 'PULSE', rawName: 'Pulse', valueNum: 76 + n, unit: '/min', effectiveAt: at },
          { code: 'WEIGHT', rawName: 'Weight', valueNum: kg, unit: 'kg', effectiveAt: at },
        ],
        conditions: [
          { category: 'diagnosis', code: 'E11', text: 'Type 2 diabetes mellitus' },
          { category: 'diagnosis', code: 'I10', text: 'Hypertension' },
          ...(n === 1 ? [{ category: 'allergy' as const, code: 'PENICILLIN', text: 'Penicillin allergy (rash and facial swelling)' }] : []),
        ],
        medications: [
          { drug: 'Metformin', drugCode: 'METFORMIN', dose: '1 g', route: 'oral', frequency: 'twice daily' },
          { drug: 'Amlodipine', drugCode: 'AMLODIPINE', dose: '10 mg', route: 'oral', frequency: 'once daily' },
        ],
        notes: [{ kind: 'clinic', text: `Clinic review ${n} of 6. Diet and adherence discussed.` }],
      },
    },
  ];
  if (hba1c !== undefined) {
    out.push({
      origin: 'lab',
      originRef: `GOLD-LAB-${n}`,
      title: 'HbA1c, haemoglobin and creatinine',
      recordedAt: at,
      identity: ID,
      clinical: {
        observations: [
          { code: 'HBA1C', rawName: 'HbA1c', valueNum: hba1c, unit: '%', refHigh: 6.5, flag: hba1c > 6.5 ? 'H' : 'N', effectiveAt: at },
          { code: 'HB', rawName: 'Haemoglobin', valueNum: 13.1 + n / 10, unit: 'g/dL', refLow: 13, refHigh: 17, flag: 'N', effectiveAt: at },
          { code: 'CREAT', rawName: 'Creatinine', valueNum: 88 + n * 2, unit: 'umol/L', refLow: 62, refHigh: 106, flag: 'N', effectiveAt: at },
        ],
      },
    });
  }
  out.push({
    origin: 'pharmacy',
    originRef: `GOLD-RX-${n}`,
    title: 'Dispensing record',
    recordedAt: at,
    identity: ID,
    clinical: {
      medications: [
        { drug: 'Metformin', drugCode: 'METFORMIN', dose: '1 g', route: 'oral', frequency: 'twice daily', status: 'dispensed' },
        { drug: 'Amlodipine', drugCode: 'AMLODIPINE', dose: '10 mg', route: 'oral', frequency: 'once daily', status: 'dispensed' },
      ],
    },
  });
  return out;
}

/**
 * The golden record: two years of history for AHMED, Mohamed (bed 9, the main demo patient). His current
 * admission is left untouched so the ward story still works; the earlier stay carries the bed move,
 * handover and discharge with a follow-up.
 */
export async function ensureGoldenPatient(clerk: Session, nurse: Session): Promise<void> {
  const sql = db();
  const [p] = await sql<{ id: string }[]>`SELECT id FROM patients WHERE mrn = ${GOLDEN_MRN}`;
  if (!p) return;
  const [done] = await sql<{ id: string }[]>`SELECT id FROM source_records WHERE origin = 'outpatient' AND origin_ref = 'GOLD-OPD-1'`;
  if (done) {
    console.info(`Golden record already in place for ${GOLDEN_MRN}.`);
    return;
  }

  const records: SourceRecordInput[] = [
    ...visit(1, 24, 162, 98, 91, 9.1),
    ...visit(2, 20, 154, 94, 90),
    ...visit(3, 16, 148, 92, 88, 8.2),
    ...visit(4, 12, 142, 88, 87),
    ...visit(5, 8, 136, 84, 86, 7.4),
    ...visit(6, 5, 134, 82, 86),
    {
      origin: 'radiology',
      originRef: 'GOLD-CXR-1',
      title: 'Chest X-ray report',
      recordedAt: monthsAgo(14, 4),
      identity: ID,
      clinical: { notes: [{ kind: 'imaging_report', text: 'Chest X-ray PA: heart size normal, lungs clear, no effusion.' }] },
    },
  ];
  const res = await runImport(clerk, { adapter: 'json', payload: JSON.stringify(records) });
  const refs = records.map((r) => `${r.origin}:${r.originRef}`);
  await sql.begin(async (tx) => {
    const srs = await tx<{ id: string }[]>`SELECT id FROM source_records WHERE (origin::text || ':' || origin_ref) = ANY(${refs})`;
    for (const sr of srs) {
      await tx`UPDATE record_links SET status = 'rejected', decided_by = ${clerk.userId}, decided_at = now(), decision_reason = 'Belongs to the golden record patient'
        WHERE source_record_id = ${sr.id} AND patient_id <> ${p.id} AND status = 'candidate'`;
      const [own] = await tx<{ id: string }[]>`SELECT id FROM record_links WHERE source_record_id = ${sr.id} AND patient_id = ${p.id} AND status IN ('candidate','confirmed')`;
      if (own) {
        await tx`UPDATE record_links SET status = 'confirmed', method = 'manual', decided_by = ${clerk.userId}, decided_at = now(), decision_reason = 'Clinic history confirmed by records'
          WHERE id = ${own.id} AND status = 'candidate'`;
      } else {
        await tx`INSERT INTO record_links (source_record_id, patient_id, status, score, band, features, conflicts, engine_version, method, decided_by, decided_at, decision_reason)
          VALUES (${sr.id}, ${p.id}, 'confirmed', 100, 'strong', ${tx.json([])}, ${tx.array([] as string[])}, 'm1', 'manual', ${clerk.userId}, now(), 'Clinic history confirmed by records')`;
      }
      await writeAudit(tx, { actor: { userId: clerk.userId, role: clerk.role, requestId: clerk.requestId }, action: 'link.confirm', entityType: 'record_link', entityId: sr.id, patientId: p.id, details: { source: 'golden_history' } });
    }
  });
  console.info(`Golden history imported for ${GOLDEN_MRN}: ${res.inserted} records inserted, ${res.rejected.length} rejected.`);

  const [g] = await sql<{ id: string }[]>`SELECT id FROM patient_guardians WHERE patient_id = ${p.id}`;
  if (!g) {
    const phone = sealIdentifier('phone', '+254700000071');
    await sql.begin(async (tx) => {
      await tx`INSERT INTO patient_guardians (patient_id, guardian_name, relation, phone_enc, phone_bidx, is_primary, created_by)
        VALUES (${p.id}, 'Amina Ahmed', 'spouse', ${phone?.enc ?? null}, ${phone?.bidx ?? null}, true, ${clerk.userId})`;
      await writeAudit(tx, { actor: { userId: clerk.userId, role: clerk.role, requestId: clerk.requestId }, action: 'identity.profile_update', entityType: 'patient', entityId: p.id, patientId: p.id, details: { guardianAdded: 'spouse' } });
    });
  }

  const wards = await sql<{ id: string; code: string; name: string }[]>`SELECT id, code, name FROM wards WHERE code IN ('SUR','MED')`;
  const sur = wards.find((w) => w.code === 'SUR');
  const med = wards.find((w) => w.code === 'MED');
  if (!sur || !med) return;
  const admittedAt = monthsAgo(10, 3);
  const movedAt = monthsAgo(10, 4);
  const dischargedAt = monthsAgo(10, 8);
  const [adm] = await sql<{ id: string }[]>`
    INSERT INTO admissions (patient_id, ward_id, bed_label, admitted_at, discharged_at, attending, primary_diagnosis)
    VALUES (${p.id}, ${med.id}, '14', ${admittedAt}, ${dischargedAt}, 'Dr. Demo Physician', 'Infected diabetic foot ulcer, after debridement')
    RETURNING id`;
  const facts: HandoverFact[] = [
    { id: 'F1', section: 'who', text: '68 years, male.' },
    { id: 'F2', section: 'why', text: 'Admitted for an infected diabetic foot ulcer, after debridement.' },
    { id: 'F3', section: 'medicines', text: 'Metformin 1 g twice daily. Amlodipine 10 mg once daily.' },
    { id: 'F4', section: 'identity', text: 'Moved from bed 5 (Surgical Ward) to bed 14 (Medical Ward). Check two identifiers, not the bed number.' },
    { id: 'F5', section: 'identity', text: 'The destination ward already has a patient with a similar name in bed 3. A name alert will be raised.' },
    { id: 'F6', section: 'flags', text: 'Recorded allergy: penicillin.' },
  ];
  const note = await handoverNote(facts, sur.name, new Date(movedAt), {}, ['Mohamed', 'Mohammed', 'Ahmed']);
  await sql.begin(async (tx) => {
    await tx`INSERT INTO admission_moves (admission_id, patient_id, from_ward_id, from_bed, to_ward_id, to_bed, reason, moved_by, moved_at, handover)
      VALUES (${adm.id}, ${p.id}, ${sur.id}, '5', ${med.id}, '14', 'Blood sugar control by the medical team', ${nurse.userId}, ${movedAt}, ${tx.json(JSON.parse(JSON.stringify(note)))})`;
    await tx`INSERT INTO appointments (patient_id, admission_id, appt_date, service_point, reason, status, created_by, created_at, arrived_at)
      VALUES (${p.id}, ${adm.id}, ${monthsAgo(9, 20).slice(0, 10)}, 'OPD-GENERAL', 'Wound and sugar review after discharge', 'arrived', ${nurse.userId}, ${dischargedAt}, ${monthsAgo(9, 20)})`;
    await tx`INSERT INTO appointments (patient_id, appt_date, service_point, reason, status, created_by)
      VALUES (${p.id}, (now() AT TIME ZONE 'Africa/Nairobi')::date + 14, 'OPD-GENERAL', 'Diabetes clinic after this admission', 'booked', ${nurse.userId})`;
    await writeAudit(tx, { actor: { userId: nurse.userId, role: nurse.role, requestId: nurse.requestId }, action: 'admission.transfer', entityType: 'admission', entityId: adm.id, patientId: p.id, details: { history: true } });
  });
  console.info('Golden record: earlier stay with bed move, handover, discharge and follow-up added; next clinic booked in 14 days.');
}

export async function ensureGoldenLanguage(): Promise<void> {
  await db()`UPDATE patients SET preferred_language = 'Kiswahili' WHERE mrn = ${GOLDEN_MRN} AND preferred_language IS NULL`;
}
