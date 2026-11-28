import type { Session } from '@/lib/auth/types';
import { db, type Db, type Sql, type Tx } from '@/lib/db/client';
import { writeAudit, type AuditActor } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { decrypt, encrypt, sha256 } from '@/lib/crypto';
import { FaceAdapter, type FaceSubject } from '@/lib/face/adapter';
import { bytesToEmbedding, CALIBRATION, embeddingToBytes, faceGroup } from '@/lib/face/compare';
import type { FaceCheckOutput, FaceVerifyInput, IdCardFaceInput } from '@/lib/face/contracts';
import { analyse, frameMotion, MODEL_ID, modelsAvailable } from '@/lib/face/runtime';
import type { StepOutcome } from '@/lib/identity';
import { ageOf } from './_shared';
import { loadPatientCore } from './patients';
import { assertWardScope } from './wardScope';

const CHECK_TTL_MIN = 5;
const PROBE_TTL_MIN = 10;
const PER_USER_PER_MIN = 10;

async function loadSubject(sql: Db, patientId: string): Promise<FaceSubject | null> {
  // A template only counts while it was made from the current photo on file.
  const [t] = await sql<{ embedding_enc: Buffer }[]>`
    SELECT t.embedding_enc FROM face_templates t
    JOIN patient_photos p ON p.patient_id = t.patient_id AND p.retired_at IS NULL AND p.sha256 = t.photo_sha256
    WHERE t.patient_id = ${patientId}`;
  if (!t) return null;
  const core = await loadPatientCore(sql, patientId);
  const age = ageOf(core.patient.dob, core.patient.dob_precision);
  return { template: bytesToEmbedding(decrypt(t.embedding_enc, 'face')), group: faceGroup(age.ageBand), sameNameRisk: core.nameAlert !== null };
}

export const faceAdapter = new FaceAdapter({ available: modelsAvailable, analyse: (img, opts) => analyse(img, opts) }, (id) => loadSubject(db(), id));

export async function hasFaceTemplate(sql: Db, patientId: string): Promise<boolean> {
  const [r] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM face_templates t
    JOIN patient_photos p ON p.patient_id = t.patient_id AND p.retired_at IS NULL AND p.sha256 = t.photo_sha256
    WHERE t.patient_id = ${patientId}`;
  return r.n > 0;
}

function jpeg(b64: string): Uint8Array {
  const b = Buffer.from(b64, 'base64');
  if (!(b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)) throw new HttpError(400, 'validation_error', 'The picture is not a valid JPEG image.');
  return new Uint8Array(b);
}

// One face job per user at a time in this process: inference is CPU heavy.
const busy = new Set<string>();

/**
 * Counts the attempt before any image work: a row is reserved under a per-user advisory lock, so parallel requests
 * cannot all pass the limit, and a request that fails while decoding is still counted.
 */
async function reserve(s: Session, patientId: string, kind: 'live' | 'id_card'): Promise<string> {
  return db().begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`face:${s.userId}`}))`;
    const [r] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM face_checks WHERE user_id = ${s.userId} AND created_at > now() - interval '1 minute'`;
    if (r.n >= PER_USER_PER_MIN) throw new HttpError(429, 'rate_limited', 'Too many face checks. Wait a minute and try again.');
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO face_checks (patient_id, user_id, kind, outcome, score_bucket)
      VALUES (${patientId}, ${s.userId}, ${kind}, 'unavailable', 'pending') RETURNING id`;
    return row.id;
  });
}

async function purgeProbes(sql: Db): Promise<void> {
  await sql`UPDATE face_checks SET live_embedding_enc = NULL
            WHERE live_embedding_enc IS NOT NULL AND created_at < now() - make_interval(mins => ${PROBE_TTL_MIN})`;
}

async function record(
  s: Session,
  checkId: string,
  patientId: string,
  kind: 'live' | 'id_card',
  r: { outcome: FaceCheckOutput['outcome']; advisory: boolean; reason: FaceCheckOutput['reason']; scoreBucket: string; probe: Float32Array | null },
  comparedWith: FaceCheckOutput['comparedWith'],
): Promise<void> {
  await db().begin(async (tx) => {
    const probeEnc = kind === 'live' && r.probe && r.outcome === 'match' ? encrypt(embeddingToBytes(r.probe), 'face') : null;
    await tx`
      UPDATE face_checks SET outcome = ${r.outcome}, advisory = ${r.advisory}, score_bucket = ${r.scoreBucket}, live_embedding_enc = ${probeEnc}
      WHERE id = ${checkId}`;
    const replay = r.reason === 'replay_suspected';
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: replay ? 'identity.face_suspected_replay' : kind === 'live' ? 'identity.face' : 'identity.id_face',
      entityType: 'face_check',
      entityId: checkId,
      patientId,
      details: { kind, outcome: r.outcome, scoreBucket: r.scoreBucket, advisory: r.advisory, reason: r.reason, comparedWith, model: MODEL_ID },
    });
    if (r.outcome !== 'no_match' || r.advisory) return;
    // Repeated no-matches for one patient are a wrong-patient signal for the ward, whoever ran them.
    const [n] = await tx<{ n: number }[]>`
      SELECT count(*)::int AS n FROM face_checks
      WHERE patient_id = ${patientId} AND outcome = 'no_match' AND NOT advisory AND created_at > now() - interval '30 minutes'`;
    if (n.n < 2) return;
    const window = new Date().toISOString().slice(0, 13);
    await tx`
      INSERT INTO consistency_flags (patient_id, code, severity, message, evidence, evidence_hash, engine_version, touchpoint, recommended_action, details)
      VALUES (${patientId}, 'FACE_NO_MATCH', 'high',
              'The face check did not match this patient more than once in 30 minutes. Check identity with other identifiers before any care.',
              ${tx.json({ sourceRecordIds: [] as string[] })}, ${sha256(`FACE_NO_MATCH:${patientId}:${window}`)}, 'e1', 'ward', 'review', ${tx.json({ noMatches: n.n })})
      ON CONFLICT (patient_id, code, evidence_hash) WHERE status IN ('open','acknowledged') DO NOTHING`;
  });
}

async function guarded<T>(s: Session, fn: () => Promise<T>): Promise<T> {
  if (busy.has(s.userId)) throw new HttpError(429, 'rate_limited', 'A face check is already running. Wait for it to finish.');
  busy.add(s.userId);
  try {
    return await fn();
  } finally {
    busy.delete(s.userId);
  }
}

/** Live face against the enrolled template. Frames are analysed in memory and dropped; only the outcome is kept. */
export async function verifyFace(s: Session, patientId: string, input: FaceVerifyInput): Promise<FaceCheckOutput> {
  assertCan(s, 'identity.verify');
  const sql = db();
  await loadPatientCore(sql, patientId);
  return guarded(s, async () => {
    const checkId = await reserve(s, patientId, 'live');
    await purgeProbes(sql);
    const frames = input.frames.map(jpeg);
    let r = await faceAdapter.verifyFrames(patientId, frames, 'live');
    if (r.outcome === 'match') {
      const [photo] = await sql<{ sha256: Buffer }[]>`SELECT sha256 FROM patient_photos WHERE patient_id = ${patientId} AND retired_at IS NULL`;
      const sameFile = photo ? frames.some((f) => sha256(Buffer.from(f)).equals(Buffer.from(photo.sha256))) : false;
      const still = (await frameMotion(frames)) < CALIBRATION.minFrameDiff;
      if (sameFile || still) r = { ...r, outcome: 'inconclusive', reason: 'replay_suspected', probe: null };
    }
    frames.forEach((f) => f.fill(0));
    await record(s, checkId, patientId, 'live', r, 'photo_on_file');
    return { checkId, outcome: r.outcome, advisory: r.advisory, reason: r.reason, comparedWith: 'photo_on_file' as const };
  });
}

/** The photo on an ID card against the live face from this session, else the photo on file. The card image is never kept. */
export async function verifyIdCardFace(s: Session, patientId: string, input: IdCardFaceInput): Promise<FaceCheckOutput> {
  assertCan(s, 'identity.verify');
  const sql = db();
  const core = await loadPatientCore(sql, patientId);
  const band = ageOf(core.patient.dob, core.patient.dob_precision).ageBand;
  if (band === 'neonate_lt_3m' || band === 'child')
    throw new HttpError(400, 'validation_error', 'Children use a birth certificate, which has no photo.');
  return guarded(s, async () => {
    const checkId = await reserve(s, patientId, 'id_card');
    await purgeProbes(sql);
    const [live] = await sql<{ live_embedding_enc: Buffer }[]>`
      SELECT live_embedding_enc FROM face_checks
      WHERE patient_id = ${patientId} AND user_id = ${s.userId} AND kind = 'live' AND live_embedding_enc IS NOT NULL
        AND outcome = 'match' AND created_at > now() - make_interval(mins => ${PROBE_TTL_MIN})
      ORDER BY created_at DESC LIMIT 1`;
    const compareWith = live ? bytesToEmbedding(decrypt(live.live_embedding_enc, 'face')) : undefined;
    const card = jpeg(input.image);
    const r = await faceAdapter.verifyFrames(patientId, [card], 'card', compareWith);
    card.fill(0);
    const comparedWith = live ? ('live_capture' as const) : ('photo_on_file' as const);
    await record(s, checkId, patientId, 'id_card', { ...r, probe: null }, comparedWith);
    return { checkId, outcome: r.outcome, advisory: r.advisory, reason: r.reason, comparedWith };
  });
}

/** Consumes every unused check of this kind by this user for this patient, so an earlier result cannot be skipped by retrying. */
async function consumeAll(tx: Tx, s: Session, patientId: string, kind: 'live' | 'id_card'): Promise<{ outcome: string; advisory: boolean }[]> {
  const rows = await tx<{ id: string; outcome: string; advisory: boolean }[]>`
    SELECT id, outcome, advisory FROM face_checks
    WHERE patient_id = ${patientId} AND user_id = ${s.userId} AND kind = ${kind} AND consumed_at IS NULL
      AND score_bucket <> 'pending' AND created_at > now() - make_interval(mins => ${CHECK_TTL_MIN})
    ORDER BY created_at DESC FOR UPDATE`;
  if (rows.length)
    await tx`UPDATE face_checks SET consumed_at = now(), live_embedding_enc = NULL WHERE id IN ${tx(rows.map((r) => r.id))}`;
  return rows;
}

/**
 * The face step of a verification. Any no-match since the last check fails the step, even if a later try matched:
 * retrying until the face matches must not work. Newborn results are advice only and never count.
 */
export async function consumeFaceStep(tx: Tx, s: Session, patientId: string): Promise<StepOutcome> {
  const rows = await consumeAll(tx, s, patientId, 'live');
  const counted = rows.filter((r) => !r.advisory);
  if (counted.some((r) => r.outcome === 'no_match')) return 'fail';
  return counted[0]?.outcome === 'match' ? 'pass' : 'unavailable';
}

/** The ID number and the ID photo are separate facts: a card photo that does not match fails the document step. */
export async function applyIdCardFace(tx: Tx, s: Session, patientId: string, numberOutcome: StepOutcome): Promise<StepOutcome> {
  const rows = await consumeAll(tx, s, patientId, 'id_card');
  if (rows.some((r) => !r.advisory && r.outcome === 'no_match')) return 'fail';
  return numberOutcome;
}

/** Computes the template from the current photo on file. Idempotent: unchanged photos are skipped. */
export async function enrolFromPhoto(sql: Sql, patientId: string, actor: AuditActor | null): Promise<'enrolled' | 'unchanged' | 'no_photo' | 'no_face' | 'unavailable'> {
  if (!(await modelsAvailable())) return 'unavailable';
  const [p] = await sql<{ image_enc: Buffer; sha256: Buffer }[]>`
    SELECT image_enc, sha256 FROM patient_photos WHERE patient_id = ${patientId} AND retired_at IS NULL`;
  if (!p) return 'no_photo';
  const [t] = await sql<{ photo_sha256: Buffer; model: string }[]>`SELECT photo_sha256, model FROM face_templates WHERE patient_id = ${patientId}`;
  if (t && Buffer.from(t.photo_sha256).equals(Buffer.from(p.sha256)) && t.model === MODEL_ID) return 'unchanged';
  const bytes = decrypt(p.image_enc, 'photo');
  const a = await analyse(bytes, { mode: 'enrol', gate: false });
  bytes.fill(0);
  if (!a.ok) {
    if (a.reason === 'unavailable') return 'unavailable';
    // The old template belongs to the replaced photo, which may have been the wrong person: it must not stay active.
    if (t) {
      await sql.begin(async (tx) => {
        await tx`DELETE FROM face_templates WHERE patient_id = ${patientId}`;
        await writeAudit(tx, { actor, action: 'face.remove', entityType: 'face_template', entityId: patientId, patientId, details: { reason: 'photo_replaced_no_face' } });
      });
    }
    return 'no_face';
  }
  const enc = encrypt(embeddingToBytes(a.embedding), 'face');
  const digest = Buffer.from(p.sha256);
  await sql.begin(async (tx) => {
    await tx`
      INSERT INTO face_templates (patient_id, embedding_enc, model, photo_sha256)
      VALUES (${patientId}, ${enc}, ${MODEL_ID}, ${digest})
      ON CONFLICT (patient_id) DO UPDATE SET embedding_enc = EXCLUDED.embedding_enc, model = EXCLUDED.model,
        photo_sha256 = EXCLUDED.photo_sha256, created_at = now()`;
    await writeAudit(tx, {
      actor,
      action: 'face.enrol',
      entityType: 'face_template',
      entityId: patientId,
      patientId,
      details: { model: MODEL_ID },
    });
  });
  return 'enrolled';
}

/** Deletes the photo (every version) and the face template, for a patient or volunteer who withdraws consent. */
export async function removePhotoAndFace(s: Session, patientId: string, reason: string): Promise<{ removed: true }> {
  assertCan(s, 'photo.capture');
  const sql = db();
  const core = await loadPatientCore(sql, patientId);
  await assertWardScope(sql, s, patientId, core.admission?.wardId ?? null);
  return sql.begin(async (tx) => {
    const wiped = await tx`
      UPDATE patient_photos SET image_enc = '\\x00'::bytea, sha256 = '\\x00'::bytea, retired_at = COALESCE(retired_at, now())
      WHERE patient_id = ${patientId} AND octet_length(image_enc) > 1`;
    await tx`DELETE FROM face_templates WHERE patient_id = ${patientId}`;
    await tx`UPDATE face_checks SET live_embedding_enc = NULL WHERE patient_id = ${patientId} AND live_embedding_enc IS NOT NULL`;
    await writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'face.remove',
      entityType: 'patient',
      entityId: patientId,
      patientId,
      details: { photos: wiped.count, reason },
    });
    return { removed: true as const };
  });
}
