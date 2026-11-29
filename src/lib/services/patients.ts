import type {
  DobPrecision,
  GuardianRelation,
  IdFlag,
  NoPhotoReason,
  NameAlert,
  PatientDetail,
  PatientSearchItem,
  PatientSearchQuery,
  RevealInput,
  RevealOutput,
  Sex,
  VerifContext,
  VerifEntry,
} from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db, type Db } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { assertCan, findActiveVerification } from '@/lib/rbac/guard';
import { normalizeName } from '@/lib/matching';
import {
  ageOf,
  displayName,
  isoReq,
  maskedNationalId,
  maskedPhone,
  maskedSha,
  mrnTail,
  notFound,
  safeDecrypt,
  wardAlerts,
} from './_shared';

export interface PatientRow {
  id: string;
  mrn: string;
  given_name: string;
  middle_names: string | null;
  family_name: string;
  other_names: string[];
  dob: string | null;
  dob_precision: DobPrecision;
  sex: Sex;
  is_temporary: boolean;
  phone_enc: Buffer | null;
  national_id_enc: Buffer | null;
  sha_number_enc: Buffer | null;
}

export async function loadPatient(sql: Db, patientId: string): Promise<PatientRow> {
  const [p] = await sql<PatientRow[]>`
    SELECT id, mrn, given_name, middle_names, family_name, other_names, dob::text AS dob, dob_precision, sex, is_temporary,
           phone_enc, national_id_enc, sha_number_enc
    FROM patients WHERE id = ${patientId}`;
  if (!p) notFound('Patient not found.');
  return p;
}

export async function searchPatients(s: Session, q: PatientSearchQuery): Promise<PatientSearchItem[]> {
  assertCan(s, 'patient.search');
  const sql = db();
  const norm = normalizeName(q.q);
  const codes = norm.phonetic.length ? norm.phonetic : ['__none__'];
  const dobLike = q.dob ? `${q.dob}%` : null;
  const rows = await sql<
    {
      id: string;
      mrn: string;
      given_name: string;
      middle_names: string | null;
      family_name: string;
      dob: string | null;
      dob_precision: DobPrecision;
      sex: Sex;
      ward_id: string | null;
      ward_code: string | null;
      bed_label: string | null;
      rank: number;
    }[]
  >`
    SELECT p.id, p.mrn, p.given_name, p.middle_names, p.family_name, p.dob::text AS dob, p.dob_precision, p.sex,
           a.ward_id, w.code AS ward_code, a.bed_label,
           GREATEST(similarity(p.name_search, ${norm.nameSearch}),
                    CASE WHEN p.mrn ILIKE ${`%${q.q}%`} THEN 1 ELSE 0 END,
                    CASE WHEN p.name_phonetic && ${codes}::text[] THEN 0.5 ELSE 0 END) AS rank
    FROM patients p
    LEFT JOIN admissions a ON a.patient_id = p.id AND a.discharged_at IS NULL
    LEFT JOIN wards w ON w.id = a.ward_id
    WHERE (p.name_search % ${norm.nameSearch} OR p.mrn ILIKE ${`%${q.q}%`} OR p.name_phonetic && ${codes}::text[]
           OR p.name_search ILIKE ${`%${norm.nameSearch}%`})
      AND (${dobLike}::text IS NULL OR p.dob::text LIKE ${dobLike})
    ORDER BY rank DESC, p.family_name, p.given_name
    LIMIT ${q.limit}`;

  const wardIds = [...new Set(rows.map((r) => r.ward_id).filter((x): x is string => !!x))];
  const alertByPatient = new Map<string, NameAlert>();
  for (const w of wardIds) {
    const { alerts } = await wardAlerts(sql, w);
    for (const [pid, a] of alerts) alertByPatient.set(pid, a);
  }
  const now = new Date();
  return rows.map((r) => {
    const a = alertByPatient.get(r.id);
    return {
      id: r.id,
      displayName: displayName(r.given_name, r.middle_names, r.family_name),
      mrn: r.mrn,
      ageYears: ageOf(r.dob, r.dob_precision, now).ageYears,
      sex: r.sex,
      wardBed: r.ward_code ? `${r.ward_code} bed ${r.bed_label}` : null,
      nameAlert: a ? { groupId: a.groupId, reason: a.reason } : null,
    };
  });
}

export interface PatientCore {
  patient: PatientRow;
  admission: PatientDetail['admission'];
  nameAlert: NameAlert | null;
}

export async function loadPatientCore(sql: Db, patientId: string): Promise<PatientCore> {
  const patient = await loadPatient(sql, patientId);
  const [adm] = await sql<
    {
      id: string;
      ward_id: string;
      ward_code: string;
      ward_name: string;
      bed_label: string;
      admitted_at: Date;
      attending: string | null;
      primary_diagnosis: string | null;
    }[]
  >`
    SELECT a.id, a.ward_id, w.code AS ward_code, w.name AS ward_name, a.bed_label, a.admitted_at, a.attending, a.primary_diagnosis
    FROM admissions a JOIN wards w ON w.id = a.ward_id
    WHERE a.patient_id = ${patientId} AND a.discharged_at IS NULL`;
  let nameAlert: NameAlert | null = null;
  if (adm) nameAlert = (await wardAlerts(sql, adm.ward_id)).alerts.get(patientId) ?? null;
  return {
    patient,
    admission: adm
      ? {
          id: adm.id,
          wardId: adm.ward_id,
          wardCode: adm.ward_code,
          wardName: adm.ward_name,
          bedLabel: adm.bed_label,
          admittedAt: isoReq(adm.admitted_at),
          attending: adm.attending,
          primaryDiagnosis: adm.primary_diagnosis,
        }
      : null,
    nameAlert,
  };
}

/**
 * Chart-open identity rule (architecture 5): a check is needed unless the chart was opened from
 * the ward board for an admitted patient who is not in a name alert group.
 */
export function chartNeedsVerification(core: PatientCore, entry: VerifEntry | undefined): boolean {
  return !(entry === 'ward_board' && core.admission !== null && core.nameAlert === null);
}

export async function loadGuardians(sql: Db, patientId: string): Promise<PatientDetail['idProfile']['guardians']> {
  const rows = await sql<
    {
      id: string;
      guardian_name: string;
      relation: GuardianRelation;
      guardian_patient_id: string | null;
      guardian_mrn: string | null;
      phone_enc: Buffer | null;
      is_primary: boolean;
    }[]
  >`
    SELECT g.id, g.guardian_name, g.relation, g.guardian_patient_id, gp.mrn AS guardian_mrn, g.phone_enc, g.is_primary
    FROM patient_guardians g LEFT JOIN patients gp ON gp.id = g.guardian_patient_id
    WHERE g.patient_id = ${patientId} ORDER BY g.is_primary DESC, g.created_at`;
  return rows.map((g) => ({
    id: g.id,
    name: g.guardian_name,
    relation: g.relation,
    guardianPatientId: g.guardian_patient_id,
    mrnTail: g.guardian_mrn ? mrnTail(g.guardian_mrn) : null,
    phoneMasked: maskedPhone(g.phone_enc),
    isPrimary: g.is_primary,
  }));
}

export async function getPatient(s: Session, patientId: string, opts?: { entry?: VerifEntry }): Promise<PatientDetail> {
  assertCan(s, 'patient.search');
  const sql = db();
  const core = await loadPatientCore(sql, patientId);
  const p = core.patient;
  const [extra] = await sql<{ flags: IdFlag[] | null; no_photo_reason: NoPhotoReason | null; has_photo: boolean; band_issued: Date | null }[]>`
    SELECT (SELECT flags FROM patient_id_profiles WHERE patient_id = ${patientId}) AS flags,
           (SELECT no_photo_reason FROM patient_id_profiles WHERE patient_id = ${patientId}) AS no_photo_reason,
           EXISTS (SELECT 1 FROM patient_photos WHERE patient_id = ${patientId} AND retired_at IS NULL) AS has_photo,
           (SELECT issued_at FROM wristbands WHERE patient_id = ${patientId} AND revoked_at IS NULL) AS band_issued`;
  const guardians = await loadGuardians(sql, patientId);
  const v = await findActiveVerification(sql, s.userId, patientId);
  const age = ageOf(p.dob, p.dob_precision);

  await sql.begin((tx) =>
    writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'patient.view',
      entityType: 'patient',
      entityId: patientId,
      patientId,
      details: { entry: opts?.entry ?? null },
    }),
  );

  return {
    id: p.id,
    mrn: p.mrn,
    givenName: p.given_name,
    middleNames: p.middle_names,
    familyName: p.family_name,
    otherNames: p.other_names,
    displayName: displayName(p.given_name, p.middle_names, p.family_name),
    dob: p.dob,
    dobPrecision: p.dob_precision,
    ageYears: age.ageYears,
    ageBand: age.ageBand,
    sex: p.sex,
    isTemporary: p.is_temporary,
    phoneMasked: maskedPhone(p.phone_enc),
    nationalIdMasked: maskedNationalId(p.national_id_enc),
    shaMasked: maskedSha(p.sha_number_enc),
    admission: core.admission,
    nameAlert: core.nameAlert,
    idProfile: { flags: extra?.flags ?? [], guardians, noPhotoReason: extra?.no_photo_reason ?? null },
    hasPhoto: extra?.has_photo ?? false,
    wristband: extra?.band_issued ? { issuedAt: isoReq(extra.band_issued) } : null,
    verification: v ? { validUntil: isoReq(v.validUntil), context: v.context as VerifContext, result: v.result } : null,
    verificationRequired: chartNeedsVerification(core, opts?.entry),
  };
}

export async function revealIdentifiers(s: Session, patientId: string, input: RevealInput): Promise<RevealOutput> {
  assertCan(s, 'identifiers.reveal');
  const sql = db();
  const p = await loadPatient(sql, patientId);
  await sql.begin((tx) =>
    writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'identifiers.reveal',
      entityType: 'patient',
      entityId: patientId,
      patientId,
      details: { reason: input.reason },
    }),
  );
  return {
    phone: safeDecrypt(p.phone_enc, 'phone'),
    nationalId: safeDecrypt(p.national_id_enc, 'national_id'),
    shaNumber: safeDecrypt(p.sha_number_enc, 'sha_number'),
  };
}
