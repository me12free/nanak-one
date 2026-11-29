import type { DobPrecision, RegistrationCheckInput, RegistrationCheckOutput, Sex } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import type { Identifier, PolicyFlag } from '@/lib/identity/policy';
import { IDENTIFIERS } from '@/lib/identity/policy';
import { parseDob, registrationCheck } from '@/lib/matching';
import { ageBandFor } from '@/lib/identity';
import { adviseRegistration } from '@/lib/ai';
import { db } from '@/lib/db/client';
import { env } from '@/lib/env';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { blindIndex } from '@/lib/crypto';
import { ageOf, displayName, fullName, getMatchContext, hex } from './_shared';
import { patientIdentity } from './matching';

type IdxRow = Parameters<typeof patientIdentity>[0] & { mrn: string; ward_code: string | null; bed_label: string | null };

/** Search before create: says whether the person is probably registered already. Never creates or links anything. */
export async function checkRegistration(s: Session, input: RegistrationCheckInput): Promise<RegistrationCheckOutput> {
  assertCan(s, 'patient.search');
  const sql = db();
  const now = new Date();
  const name = fullName(input.givenName, input.middleNames ?? null, input.familyName);
  const dob = input.dob ? parseDob(input.dob, now) : { date: null, precision: 'unknown' as DobPrecision };
  const age = ageBandFor(dob.date, dob.precision, now);
  const bidx = (kind: 'phone' | 'national_id' | 'sha_number', v: string | undefined) => (v ? hex(blindIndex(kind, v)) : null);
  const docId = input.nationalId ?? input.birthCertificate;
  // A child's birth certificate is stored apart from the national ID column; compare against it when that is what was given.
  const byBirthCert = !input.nationalId && !!input.birthCertificate;

  const provided: Identifier[] = ['name_and_dob_stated'];
  if (input.nationalId) provided.push('national_id');
  if (input.birthCertificate) provided.push('birth_certificate');
  if (input.shaNumber) provided.push('sha_number');
  if (input.phone) provided.push('phone');
  if (input.guardianName) provided.push('guardian_confirms');
  const flags: PolicyFlag[] = [];
  if (input.noKenyanDocuments) flags.push('no_kenyan_documents');
  if (input.unidentified) flags.push('unconscious_or_emergency');

  const rows = await sql<IdxRow[]>`
    SELECT p.id, p.mrn, p.given_name, p.middle_names, p.family_name, p.other_names, p.dob::text AS dob, p.dob_precision, p.sex,
           ${byBirthCert ? sql`COALESCE(p.birth_cert_bidx, p.national_id_bidx)` : sql`p.national_id_bidx`} AS national_id_bidx,
           p.sha_bidx, p.phone_bidx, w.code AS ward_code, a.bed_label
    FROM patients p LEFT JOIN admissions a ON a.patient_id = p.id AND a.discharged_at IS NULL LEFT JOIN wards w ON w.id = a.ward_id`;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const check = registrationCheck(
    {
      identity: {
        name,
        otherNames: input.otherNames,
        dob: dob.date,
        dobPrecision: dob.precision,
        sex: input.sex as Sex,
        nationalIdBidx: bidx('national_id', docId),
        shaBidx: bidx('sha_number', input.shaNumber),
        phoneBidx: bidx('phone', input.phone),
      },
      ageDays: age.ageDays,
      flags,
      identifiersProvided: provided,
    },
    rows.map((r) => ({ ...patientIdentity(r), mrn: r.mrn })),
    await getMatchContext(sql),
  );

  let advice: RegistrationCheckOutput['advice'] = null;
  if (env().aiEnabled && check.candidates.length > 0) {
    const res = await adviseRegistration(
      check,
      { ageYears: age.ageYears, sex: input.sex, identifiersProvided: provided },
      check.candidates.map((c) => {
        const r = byId.get(c.patientId)!;
        return { ageYears: ageOf(r.dob, r.dob_precision, now).ageYears, sex: r.sex };
      }),
      now,
    );
    if (res.ok) {
      const ask = res.value.askNext && (IDENTIFIERS as readonly string[]).includes(res.value.askNext.identifier)
        ? { identifier: res.value.askNext.identifier as Identifier, label: res.value.askNext.label }
        : null;
      advice = {
        verdict: res.value.verdict,
        confidence: res.value.confidence,
        likelyCandidatePatientId: res.value.likelyCandidate ? (check.candidates[res.value.likelyCandidate - 1]?.patientId ?? null) : null,
        reasons: res.value.reasons,
        askNext: ask,
        model: res.value.model,
        generatedAt: res.value.generatedAt,
      };
    }
  }

  await sql.begin((tx) =>
    writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'registration.check',
      entityType: 'registration',
      entityId: null,
      details: { verdict: check.verdict, candidates: check.candidates.length, group: check.group, ai: advice ? 'ok' : 'none' },
    }),
  );

  return {
    check: {
      verdict: check.verdict,
      candidates: check.candidates.map((c) => {
        const r = byId.get(c.patientId)!;
        return {
          patientId: c.patientId,
          displayName: displayName(r.given_name, r.middle_names, r.family_name),
          mrn: c.mrn,
          wardBed: r.ward_code ? `${r.ward_code} bed ${r.bed_label}` : null,
          score: c.score,
          band: c.band,
          features: c.features,
          conflicts: c.conflicts,
        };
      }),
      group: check.group,
      askNext: check.askNext,
      policyViolations: check.policyViolations.map((v) => ({ code: v.ruleCode, message: v.message })),
    },
    advice,
  };
}
