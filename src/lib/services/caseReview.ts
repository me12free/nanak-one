import type { CaseReviewInput, CaseReviewOutput, CaseReview, FeatureResult, Sex, DobPrecision } from '@/lib/contracts';
import type { CaseInput, CaseSide } from '@/lib/ai';
import { reviewCase } from '@/lib/ai';
import type { Session } from '@/lib/auth/types';
import { db, type Db } from '@/lib/db/client';
import { env } from '@/lib/env';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { sha256 } from '@/lib/crypto';
import { ageOf, isoReq, notFound } from './_shared';
import { loadConfirmedRecords } from './clinical';

const PER_USER_PER_HOUR = 10;

async function side(sql: Db, patientId: string): Promise<CaseSide> {
  const [p] = await sql<{ dob: string | null; dob_precision: DobPrecision; sex: Sex }[]>`
    SELECT dob::text AS dob, dob_precision, sex FROM patients WHERE id = ${patientId}`;
  if (!p) notFound('Patient not found.');
  const { records } = await loadConfirmedRecords(sql, patientId);
  return { ageYears: ageOf(p.dob, p.dob_precision).ageYears, sex: p.sex, records };
}

async function buildInput(sql: Db, input: CaseReviewInput): Promise<{ caseInput: CaseInput; version: number; patientId: string }> {
  if (input.subjectType === 'duplicate') {
    const [d] = await sql<{ patient_a: string; patient_b: string; features: FeatureResult[]; score: number; version: number }[]>`
      SELECT patient_a, patient_b, features, score, version FROM duplicate_candidates WHERE id = ${input.subjectId}`;
    if (!d) notFound('Duplicate candidate not found.');
    return {
      caseInput: { kind: 'duplicate', a: await side(sql, d.patient_a), b: await side(sql, d.patient_b), features: d.features, score: d.score },
      version: d.version,
      patientId: d.patient_a,
    };
  }
  const [f] = await sql<{ patient_id: string; code: string; evidence: { sourceRecordIds: string[]; otherPatientId?: string }; version: number }[]>`
    SELECT patient_id, code, evidence, version FROM consistency_flags WHERE id = ${input.subjectId}`;
  if (!f) notFound('Flag not found.');
  return {
    caseInput: {
      kind: 'flag',
      a: await side(sql, f.patient_id),
      b: f.evidence.otherPatientId ? await side(sql, f.evidence.otherPatientId) : null,
      ruleCode: f.code,
      flagSourceRecordIds: f.evidence.sourceRecordIds,
    },
    version: f.version,
    patientId: f.patient_id,
  };
}

/** Optional, advisory only: it never decides, links or resolves anything. Off without a key (closed network). */
export async function runCaseReview(s: Session, input: CaseReviewInput): Promise<CaseReviewOutput> {
  assertCan(s, 'case_review.run');
  const e = env();
  if (!e.aiEnabled) return { review: null, reason: 'disabled' };
  const sql = db();
  const { caseInput, version, patientId } = await buildInput(sql, input);
  const recordIds = [...caseInput.a.records, ...(caseInput.b?.records ?? [])].map((r) => r.id).sort();
  const hash = sha256([input.subjectType, input.subjectId, version, ...recordIds, e.claudeModel].join('|'));
  const [hit] = await sql<{ id: string; output: CaseReview; created_at: Date }[]>`
    SELECT id, output, created_at FROM case_reviews WHERE subject_type = ${input.subjectType} AND subject_id = ${input.subjectId} AND input_hash = ${hash}
    ORDER BY created_at DESC LIMIT 1`;
  if (hit) return { review: { id: hit.id, ...hit.output, createdAt: isoReq(hit.created_at) }, reason: null };

  const [{ n }] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM audit_log WHERE actor_user_id = ${s.userId} AND action = 'case_review.run' AND at > now() - interval '1 hour'`;
  if (n >= PER_USER_PER_HOUR) return { review: null, reason: 'rate_limited' };

  const res = await reviewCase(`${input.subjectType}:${input.subjectId}:${hash.toString('hex')}`, caseInput, new Date());
  return sql.begin(async (tx) => {
    let out: CaseReviewOutput;
    if (res.ok) {
      const [row] = await tx<{ id: string; created_at: Date }[]>`
        INSERT INTO case_reviews (subject_type, subject_id, output, model, input_hash, created_by)
        VALUES (${input.subjectType}, ${input.subjectId}, ${tx.json(res.value as never)}, ${res.value.model}, ${hash}, ${s.userId})
        RETURNING id, created_at`;
      out = { review: { id: row.id, ...res.value, createdAt: isoReq(row.created_at) }, reason: null };
    } else out = { review: null, reason: res.reason };
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'case_review.run',
      entityType: input.subjectType,
      entityId: input.subjectId,
      patientId,
      details: { subjectType: input.subjectType, outcome: res.ok ? 'ok' : res.reason },
    });
    return out;
  });
}
