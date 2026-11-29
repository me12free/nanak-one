import type {
  IdPlan,
  IdProfileInput,
  IdProfileView,
  StepOutcome,
  VerifContext,
  VerificationInput,
  VerificationOutput,
  VerificationStep,
  IdMethod,
  Role,
} from '@/lib/contracts';
import { can } from '@/lib/contracts';
import type { IdentityFacts, IdProfile, StepEvidence, StepResult } from '@/lib/identity';
import { checkStep, evaluateVerification, idPlan, parseStepValue, riskFor } from '@/lib/identity';
import { applyIdCardFace, consumeFaceStep, faceAdapter, hasFaceTemplate } from './face';
import { codeTarget, consumePhoneCode } from './phoneCode';
import type { Session } from '@/lib/auth/types';
import { db, type Db, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { blindIndex, sealIdentifier } from '@/lib/crypto';
import { verifyPassword } from '@/lib/auth/password';
import { ageOf, fullName, hex, loadFlags, notFound } from './_shared';
import { chartNeedsVerification, loadGuardians, loadPatientCore } from './patients';

const ORDER_CONTEXTS: VerifContext[] = ['med_admin', 'lab_sample', 'imaging'];
const VALIDITY_MIN: Record<VerifContext, number> = {
  chart_open: 15,
  registration: 15,
  queue_call: 15,
  med_admin: 10,
  lab_sample: 10,
  imaging: 10,
  transfusion: 10,
  discharge: 10,
  bed_move: 10,
};

interface IdentityData {
  profile: IdProfile;
  facts: IdentityFacts;
}

async function loadIdentityData(sql: Db, patientId: string): Promise<IdentityData> {
  const core = await loadPatientCore(sql, patientId);
  const p = core.patient;
  const [ids] = await sql<{ national_id_bidx: Buffer | null; sha_bidx: Buffer | null; birth_cert_bidx: Buffer | null; phone_bidx: Buffer | null; has_photo: boolean }[]>`
    SELECT national_id_bidx, sha_bidx, birth_cert_bidx, phone_bidx,
      EXISTS (SELECT 1 FROM patient_photos WHERE patient_id = ${patientId} AND retired_at IS NULL) AS has_photo
    FROM patients WHERE id = ${patientId}`;
  const guardians = await sql<{ guardian_name: string; relation: string; phone_bidx: Buffer | null; mother_mrn: string | null }[]>`
    SELECT g.guardian_name, g.relation, g.phone_bidx,
      CASE WHEN g.relation = 'mother' THEN gp.mrn END AS mother_mrn
    FROM patient_guardians g LEFT JOIN patients gp ON gp.id = g.guardian_patient_id
    WHERE g.patient_id = ${patientId}`;
  const flags = await loadFlags(sql, patientId);
  const age = ageOf(p.dob, p.dob_precision);
  // Under 18 a national ID is never an identifier (policy): it is usually the guardian's and is flagged elsewhere.
  // A child's document is the birth certificate or birth notification number.
  const minor = age.ageBand === 'neonate_lt_3m' || age.ageBand === 'child';
  const idDocs = (minor ? [hex(ids.birth_cert_bidx)] : [hex(ids.national_id_bidx), hex(ids.sha_bidx)]).filter((x): x is string => !!x);
  const sms = await codeTarget(sql, patientId);
  const phones = [hex(ids.phone_bidx), ...guardians.map((g) => hex(g.phone_bidx))].filter((x): x is string => !!x);
  const motherMrn = guardians.find((g) => g.mother_mrn)?.mother_mrn ?? null;
  const name = fullName(p.given_name, p.middle_names, p.family_name);
  return {
    profile: {
      ageBand: age.ageBand,
      ageYears: age.ageYears,
      ageUnknown: age.ageUnknown,
      flags,
      has: {
        photo: ids.has_photo,
        nationalId: idDocs.length > 0,
        phone: phones.length > 0,
        motherLinked: motherMrn !== null,
        guardian: guardians.length > 0,
        biometric: (await faceAdapter.available()) && (await hasFaceTemplate(sql, patientId)),
        phoneCode: sms.target?.recipient ?? null,
        phoneShared: sms.shared,
      },
      inNameAlertGroup: core.nameAlert !== null,
    },
    facts: {
      names: [name, ...p.other_names.map((o) => `${o} ${p.family_name}`), ...p.other_names],
      dob: p.dob,
      dobPrecision: p.dob_precision,
      idDocumentBidxs: idDocs,
      phoneBidxs: phones,
      motherMrn,
      guardians: guardians.map((g) => ({ name: g.guardian_name, relation: g.relation })),
    },
  };
}

/** queue_call is planned like a chart open inside a name alert group: two identifiers, never the ticket number alone. */
function planFor(profile: IdProfile, context: VerifContext): IdPlan {
  if (context === 'queue_call') {
    const plan = idPlan({ ...profile, inNameAlertGroup: true }, 'chart_open');
    return { ...plan, context: 'queue_call', risk: riskFor(profile, 'queue_call') };
  }
  return idPlan(profile, context);
}

export async function getIdPlan(s: Session, patientId: string, context: VerifContext): Promise<IdPlan> {
  assertCan(s, 'identity.verify');
  const { profile } = await loadIdentityData(db(), patientId);
  return planFor(profile, context);
}

const CLINICAL_ATTESTERS: Role[] = ['nurse', 'doctor', 'records_clerk', 'lab'];

async function checkSecondStaff(
  tx: Tx,
  s: Session,
  cred: NonNullable<VerificationStep['secondStaff']>,
): Promise<{ ok: boolean; userId: string | null }> {
  const [{ n }] = await tx<{ n: number }[]>`
    SELECT count(*)::int AS n FROM login_attempts
    WHERE username = ${cred.username} AND NOT success AND at > now() - interval '1 minute'`;
  if (n >= 5) throw new HttpError(429, 'rate_limited');
  const [u] = await tx<{ id: string; role: Role; password_hash: string; locked_until: Date | null }[]>`
    SELECT id, role, password_hash, locked_until FROM users WHERE username = ${cred.username} AND active`;
  const usable = !!u && !(u.locked_until && u.locked_until.getTime() > Date.now()) && CLINICAL_ATTESTERS.includes(u.role);
  const ok = (await verifyPassword(usable ? u.password_hash : null, cred.password)) && usable;
  await tx`INSERT INTO login_attempts (username, ip, success) VALUES (${cred.username}, ${s.ip ?? 'unknown'}, ${ok})`;
  return { ok: ok && u.id !== s.userId, userId: ok ? u.id : null };
}

function evidenceFor(step: VerificationStep): StepEvidence | null {
  switch (step.method) {
    case 'patient_states_name_dob': {
      if (step.name !== undefined || step.dob !== undefined) return { method: step.method, statedName: step.name ?? '', statedDob: step.dob ?? '' };
      const parsed = parseStepValue(step.method, step.value);
      return parsed && parsed.method === 'patient_states_name_dob' ? parsed : null;
    }
    case 'guardian_confirms': {
      if (step.name !== undefined || step.guardianName !== undefined)
        return { method: step.method, childName: step.name ?? '', childDob: step.dob ?? '', guardianName: step.guardianName ?? '' };
      const parsed = parseStepValue(step.method, step.value);
      return parsed && parsed.method === 'guardian_confirms' ? parsed : null;
    }
    case 'id_document': {
      const b = step.value ? blindIndex('national_id', step.value) : null;
      return { method: step.method, valueBidx: b ? b.toString('hex') : '', ...(step.dob ? { statedDob: step.dob } : {}) };
    }
    case 'phone_stated': {
      const b = step.value ? blindIndex('phone', step.value) : null;
      return { method: step.method, valueBidx: b ? b.toString('hex') : '' };
    }
    case 'mother_mrn':
      return { method: step.method, value: step.value ?? '' };
    case 'photo_compare':
      return { method: step.method, attest: step.attest === true };
    default:
      return null;
  }
}

export async function submitVerification(s: Session, patientId: string, input: VerificationInput): Promise<VerificationOutput> {
  assertCan(s, 'identity.verify');
  if (input.override && !can(s.role, 'identity.override')) throw new HttpError(403, 'forbidden');
  const sql = db();
  const { profile, facts } = await loadIdentityData(sql, patientId);
  const plan = planFor(profile, input.context);

  if (ORDER_CONTEXTS.includes(input.context)) {
    if (!input.orderId) throw new HttpError(400, 'validation_error', 'An order is required for this check.', { fields: [{ path: 'orderId', code: 'required' }] });
    const [o] = await sql<{ id: string }[]>`SELECT id FROM orders WHERE id = ${input.orderId}`;
    if (!o) notFound('Order not found.');
  }

  return sql.begin(async (tx) => {
    let secondUserId: string | null = null;
    const results: StepResult[] = [];
    for (const step of input.steps) {
      let outcome: StepOutcome;
      if (step.method === 'second_staff_attest') {
        if (!step.secondStaff || step.attest === false) outcome = 'fail';
        else {
          const r = await checkSecondStaff(tx, s, step.secondStaff);
          if (r.ok) secondUserId = r.userId;
          outcome = checkStep({ method: 'second_staff_attest', attesterVerified: r.ok, attesterIsSameUser: r.userId === s.userId }, facts);
        }
      } else if (step.method === 'biometric') {
        outcome = await consumeFaceStep(tx, s, patientId);
      } else if (step.method === 'phone_code') {
        outcome = checkStep({ method: 'phone_code', outcome: await consumePhoneCode(tx, s, patientId, step.value) }, facts);
      } else {
        const ev = evidenceFor(step);
        outcome = ev ? checkStep(ev, facts) : 'fail';
        if (step.method === 'id_document') outcome = await applyIdCardFace(tx, s, patientId, outcome);
      }
      results.push({ method: step.method, outcome });
    }

    const evaluated = evaluateVerification({ ...plan, context: plan.context === 'queue_call' ? 'chart_open' : plan.context }, results);
    const verified = evaluated.result === 'verified';
    const result = verified ? 'verified' : input.override ? 'overridden' : 'failed';
    const now = Date.now();
    const validUntil = new Date(result === 'failed' ? now : now + VALIDITY_MIN[input.context] * 60_000);
    const stepsSnapshot = evaluated.steps.map((st) => ({ method: st.method, outcome: st.outcome, at: new Date(now).toISOString() }));

    const [ev] = await tx<{ id: string }[]>`
      INSERT INTO verification_events (patient_id, user_id, context, order_id, entry, plan, steps, passes, required_passes, result,
                                       override_reason, second_user_id, valid_until)
      VALUES (${patientId}, ${s.userId}, ${input.context}, ${input.orderId ?? null}, ${input.entry}, ${tx.json(plan as never)},
              ${tx.json(stepsSnapshot as never)}, ${evaluated.passes}, ${evaluated.requiredPasses}, ${result},
              ${result === 'overridden' ? input.override!.reason : null}, ${secondUserId}, ${validUntil})
      RETURNING id`;
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: result === 'verified' ? 'identity.verify' : result === 'overridden' ? 'identity.override' : 'identity.verify_failed',
      entityType: 'verification_event',
      entityId: ev.id,
      patientId,
      details: {
        context: input.context,
        entry: input.entry,
        passes: evaluated.passes,
        requiredPasses: evaluated.requiredPasses,
        methods: evaluated.steps.map((st) => `${st.method}:${st.outcome}`),
        ...(result === 'overridden' ? { reason: input.override!.reason } : {}),
      },
    });

    const out: VerificationOutput = {
      verificationEventId: ev.id,
      result,
      passes: evaluated.passes,
      requiredPasses: evaluated.requiredPasses,
      stepOutcomes: evaluated.steps.map((st) => ({ method: st.method as IdMethod, outcome: st.outcome })),
      validUntil: validUntil.toISOString(),
    };
    return out;
  }).then((out) => {
    if (out.result === 'failed')
      throw new HttpError(422, 'verification_failed', 'The identity check did not pass. Check again, or record an override with a reason.', {
        verificationEventId: out.verificationEventId,
        passes: out.passes,
        requiredPasses: out.requiredPasses,
        stepOutcomes: out.stepOutcomes,
      });
    return out;
  });
}

export async function updateIdProfile(s: Session, patientId: string, input: IdProfileInput): Promise<IdProfileView> {
  assertCan(s, 'identity.profile.edit');
  const sql = db();
  await loadPatientCore(sql, patientId);
  const flags = [...new Set(input.flags)];
  const noPhotoReason = flags.includes('prefers_no_photo') ? (input.noPhotoReason ?? null) : null;
  await sql.begin(async (tx) => {
    await tx`
      INSERT INTO patient_id_profiles (patient_id, flags, no_photo_reason, updated_by, updated_at)
      VALUES (${patientId}, ${flags}::text[], ${noPhotoReason}, ${s.userId}, now())
      ON CONFLICT (patient_id) DO UPDATE SET flags = EXCLUDED.flags, no_photo_reason = EXCLUDED.no_photo_reason, updated_by = EXCLUDED.updated_by, updated_at = now()`;
    let guardianChanges = 0;
    if (input.guardians) {
      const keep = input.guardians.map((g) => g.id).filter((x): x is string => !!x);
      const removed = await tx`DELETE FROM patient_guardians WHERE patient_id = ${patientId} AND NOT (id = ANY(${keep}::uuid[]))`;
      guardianChanges += removed.count;
      for (const g of input.guardians) {
        if (g.guardianPatientId === patientId) throw new HttpError(400, 'validation_error', 'A patient cannot be their own guardian.');
        const phone = g.phone ? sealIdentifier('phone', g.phone) : null;
        if (g.id) {
          const r = await tx`
            UPDATE patient_guardians SET guardian_name = ${g.guardianName}, relation = ${g.relation},
              guardian_patient_id = ${g.guardianPatientId ?? null}, is_primary = ${g.isPrimary},
              phone_enc = COALESCE(${phone?.enc ?? null}, phone_enc), phone_bidx = COALESCE(${phone?.bidx ?? null}, phone_bidx)
            WHERE id = ${g.id} AND patient_id = ${patientId}`;
          if (r.count === 0) notFound('Guardian not found.');
        } else {
          await tx`
            INSERT INTO patient_guardians (patient_id, guardian_patient_id, guardian_name, relation, phone_enc, phone_bidx, is_primary, created_by)
            VALUES (${patientId}, ${g.guardianPatientId ?? null}, ${g.guardianName}, ${g.relation}, ${phone?.enc ?? null}, ${phone?.bidx ?? null},
                    ${g.isPrimary}, ${s.userId})`;
        }
        guardianChanges += 1;
      }
    }
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'identity.profile_update',
      entityType: 'patient',
      entityId: patientId,
      patientId,
      details: { flags, ...(noPhotoReason ? { noPhotoReason } : {}), guardiansWritten: input.guardians ? input.guardians.length : null, guardianChanges },
    });
  });
  return { flags, guardians: await loadGuardians(sql, patientId), noPhotoReason };
}

export { chartNeedsVerification };
