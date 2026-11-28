import type {
  Band,
  CaseReviewView,
  DobPrecision,
  DuplicateDecisionInput,
  DuplicateDetail,
  DuplicateItem,
  DuplicatePatientSide,
  DuplicatesOutput,
  DuplicatesQuery,
  DuplicateScanOutput,
  DuplicateStatus,
  FeatureResult,
  Sex,
  CaseReview,
} from '@/lib/contracts';
import type { PatientIdentity } from '@/lib/matching';
import { duplicateCandidates } from '@/lib/matching';
import type { Session } from '@/lib/auth/types';
import { db, isUniqueViolation, type Db, type Tx } from '@/lib/db/client';
import { writeAudit, type AuditActor } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { displayName, fullName, getMatchContext, hex, iso, isoReq, maskedNationalId, maskedPhone, maskedSha, mrnTail, notFound } from './_shared';

const PAGE = 25;

/* Case reviews are read here (not in caseReview.ts) so that this module never pulls in the AI client. */
export async function latestReviews(sql: Db, subjectType: 'duplicate' | 'consistency_flag', ids: string[]): Promise<Map<string, CaseReviewView>> {
  const m = new Map<string, CaseReviewView>();
  if (ids.length === 0) return m;
  const rows = await sql<{ id: string; subject_id: string; output: CaseReview; created_at: Date }[]>`
    SELECT DISTINCT ON (subject_id) id, subject_id, output, created_at FROM case_reviews
    WHERE subject_type = ${subjectType} AND subject_id = ANY(${ids}::uuid[])
    ORDER BY subject_id, created_at DESC`;
  for (const r of rows) m.set(r.subject_id, { id: r.id, ...r.output, createdAt: isoReq(r.created_at) });
  return m;
}

interface DupRow {
  id: string;
  patient_a: string;
  patient_b: string;
  score: number;
  band: Band;
  features: FeatureResult[];
  conflicts: string[];
  engine_version: string;
  status: DuplicateStatus;
  suggested_at: Date;
  decided_by: string | null;
  decided_by_name: string | null;
  decided_at: Date | null;
  decision_reason: string | null;
  undone_at: Date | null;
  undo_reason: string | null;
  version: number;
}

interface SideRow {
  id: string;
  mrn: string;
  given_name: string;
  middle_names: string | null;
  family_name: string;
  dob: string | null;
  dob_precision: DobPrecision;
  sex: Sex;
  phone_enc: Buffer | null;
  national_id_enc: Buffer | null;
  sha_number_enc: Buffer | null;
  created_at: Date;
  ward_code: string | null;
  bed_label: string | null;
  has_photo: boolean;
  confirmed: number;
}

async function loadSides(sql: Db, ids: string[]): Promise<Map<string, DuplicatePatientSide>> {
  const rows = await sql<SideRow[]>`
    SELECT p.id, p.mrn, p.given_name, p.middle_names, p.family_name, p.dob::text AS dob, p.dob_precision, p.sex,
           p.phone_enc, p.national_id_enc, p.sha_number_enc, p.created_at, w.code AS ward_code, a.bed_label,
           EXISTS (SELECT 1 FROM patient_photos ph WHERE ph.patient_id = p.id AND ph.retired_at IS NULL) AS has_photo,
           (SELECT count(*)::int FROM record_links l WHERE l.patient_id = p.id AND l.status = 'confirmed') AS confirmed
    FROM patients p
    LEFT JOIN admissions a ON a.patient_id = p.id AND a.discharged_at IS NULL
    LEFT JOIN wards w ON w.id = a.ward_id
    WHERE p.id = ANY(${[...new Set(ids)]}::uuid[])`;
  return new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        mrn: r.mrn,
        mrnTail: mrnTail(r.mrn),
        displayName: displayName(r.given_name, r.middle_names, r.family_name),
        dob: r.dob,
        dobPrecision: r.dob_precision,
        sex: r.sex,
        wardBed: r.ward_code ? `${r.ward_code} bed ${r.bed_label}` : null,
        bedLabel: r.bed_label,
        phoneMasked: maskedPhone(r.phone_enc),
        nationalIdMasked: maskedNationalId(r.national_id_enc),
        shaMasked: maskedSha(r.sha_number_enc),
        hasPhoto: r.has_photo,
        confirmedRecordCount: r.confirmed,
        createdAt: isoReq(r.created_at),
      },
    ]),
  );
}

const SELECT_DUP = `
  SELECT d.id, d.patient_a, d.patient_b, d.score, d.band, d.features, d.conflicts, d.engine_version, d.status, d.suggested_at,
         d.decided_by, u.display_name AS decided_by_name, d.decided_at, d.decision_reason, d.undone_at, d.undo_reason, d.version
  FROM duplicate_candidates d LEFT JOIN users u ON u.id = d.decided_by`;

async function toItems(sql: Db, rows: DupRow[]): Promise<DuplicateItem[]> {
  const sides = await loadSides(sql, rows.flatMap((r) => [r.patient_a, r.patient_b]));
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    score: r.score,
    band: r.band,
    version: r.version,
    features: r.features,
    conflicts: r.conflicts,
    engineVersion: r.engine_version,
    suggestedAt: isoReq(r.suggested_at),
    decidedAt: iso(r.decided_at),
    decidedBy: r.decided_by ? { id: r.decided_by, displayName: r.decided_by_name ?? '' } : null,
    decisionReason: r.decision_reason,
    undoneAt: iso(r.undone_at),
    undoReason: r.undo_reason,
    patientA: sides.get(r.patient_a)!,
    patientB: sides.get(r.patient_b)!,
  }));
}

async function loadItem(sql: Db, id: string): Promise<DuplicateItem> {
  const rows = await sql.unsafe<DupRow[]>(`${SELECT_DUP} WHERE d.id = $1`, [id]);
  if (!rows[0]) notFound('Duplicate candidate not found.');
  return (await toItems(sql, rows))[0];
}

function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
}

function decodeCursor(c: string | undefined): { at: string; id: string } | null {
  if (!c) return null;
  const [at, id] = Buffer.from(c, 'base64url').toString('utf8').split('|');
  if (!at || !id || Number.isNaN(Date.parse(at)) || !/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(400, 'validation_error', 'Bad cursor.');
  return { at, id };
}

export async function listDuplicates(s: Session, q: DuplicatesQuery): Promise<DuplicatesOutput> {
  assertCan(s, 'duplicate.decide');
  const sql = db();
  const cur = decodeCursor(q.cursor);
  const params: string[] = [q.status ?? 'candidate'];
  const where = ['d.status = $1'];
  if (q.band) {
    params.push(q.band);
    where.push(`d.band = $${params.length}`);
  }
  if (cur) {
    params.push(cur.at, cur.id);
    // Cursors carry milliseconds while Postgres keeps microseconds: compare and order on the same truncated value or rows are skipped.
    where.push(`(date_trunc('milliseconds', d.suggested_at), d.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
  }
  const rows = await sql.unsafe<DupRow[]>(
    `${SELECT_DUP} WHERE ${where.join(' AND ')} ORDER BY date_trunc('milliseconds', d.suggested_at) DESC, d.id DESC LIMIT ${PAGE + 1}`,
    params,
  );
  const page = rows.slice(0, PAGE);
  const last = page[page.length - 1];
  return { items: await toItems(sql, page), nextCursor: rows.length > PAGE && last ? encodeCursor(last.suggested_at, last.id) : null };
}

export async function getDuplicate(s: Session, id: string): Promise<DuplicateDetail> {
  assertCan(s, 'duplicate.decide');
  const sql = db();
  const item = await loadItem(sql, id);
  const pairIds = (
    await sql<{ id: string }[]>`
      SELECT id FROM duplicate_candidates WHERE patient_a = ${item.patientA.id} AND patient_b = ${item.patientB.id}`
  ).map((r) => r.id);
  const history = await sql<{ at: Date; action: string; actor_id: string | null; actor_name: string | null; details: Record<string, unknown> }[]>`
    SELECT a.at, a.action, a.actor_user_id AS actor_id, u.display_name AS actor_name, a.details
    FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
    WHERE a.entity_type = 'duplicate_candidate' AND a.entity_id = ANY(${pairIds}::text[])
    ORDER BY a.id`;
  const reviews = await latestReviews(sql, 'duplicate', [id]);
  return {
    ...item,
    history: history.map((h) => ({
      at: isoReq(h.at),
      action: h.action,
      actor: h.actor_id ? { id: h.actor_id, displayName: h.actor_name ?? '' } : null,
      reason: typeof h.details?.reason === 'string' ? h.details.reason : null,
    })),
    latestReview: reviews.get(id) ?? null,
  };
}

interface LockedDup {
  id: string;
  patient_a: string;
  patient_b: string;
  status: DuplicateStatus;
  version: number;
  score: number;
  band: Band;
  features: FeatureResult[];
  conflicts: string[];
  engine_version: string;
}

async function lockDup(tx: Tx, id: string, expectedVersion: number, from: DuplicateStatus[]): Promise<LockedDup> {
  const [d] = await tx<LockedDup[]>`
    SELECT id, patient_a, patient_b, status, version, score, band, features, conflicts, engine_version
    FROM duplicate_candidates WHERE id = ${id} FOR UPDATE`;
  if (!d) notFound('Duplicate candidate not found.');
  if (d.version !== expectedVersion) throw new HttpError(409, 'version_conflict');
  if (!from.includes(d.status)) throw new HttpError(409, 'invalid_state', `This pair is already ${d.status.replace('_', ' ')}.`);
  return d;
}

const actorOf = (s: Session): AuditActor => ({ userId: s.userId, role: s.role, requestId: s.requestId });

/** Records "same person" plus a seealso patient link for the records team. Nothing is merged, moved or deleted. */
export async function markSamePerson(s: Session, id: string, input: DuplicateDecisionInput): Promise<DuplicateItem> {
  assertCan(s, 'duplicate.decide');
  const sql = db();
  try {
    await sql.begin(async (tx) => {
      const d = await lockDup(tx, id, input.expectedVersion, ['candidate']);
      await tx`
        UPDATE duplicate_candidates SET status = 'same_person', decided_by = ${s.userId}, decided_at = now(),
          decision_reason = ${input.reason}, version = version + 1
        WHERE id = ${id}`;
      await tx`
        INSERT INTO patient_links (patient_id, other_patient_id, link_type, duplicate_id, created_by) VALUES
          (${d.patient_a}, ${d.patient_b}, 'seealso', ${id}, ${s.userId}),
          (${d.patient_b}, ${d.patient_a}, 'seealso', ${id}, ${s.userId})`;
      await writeAudit(tx, {
        actor: actorOf(s),
        action: 'duplicate.same_person',
        entityType: 'duplicate_candidate',
        entityId: id,
        patientId: d.patient_a,
        details: { otherPatientId: d.patient_b, score: d.score, reason: input.reason },
      });
    });
  } catch (err) {
    if (isUniqueViolation(err, 'one_active_patient_link')) throw new HttpError(409, 'conflict', 'These two registrations are already linked.');
    throw err;
  }
  return loadItem(sql, id);
}

export async function markDifferentPeople(s: Session, id: string, input: DuplicateDecisionInput): Promise<DuplicateItem> {
  assertCan(s, 'duplicate.decide');
  const sql = db();
  await sql.begin(async (tx) => {
    const d = await lockDup(tx, id, input.expectedVersion, ['candidate']);
    await tx`
      UPDATE duplicate_candidates SET status = 'different_people', decided_by = ${s.userId}, decided_at = now(),
        decision_reason = ${input.reason}, version = version + 1
      WHERE id = ${id}`;
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'duplicate.different_people',
      entityType: 'duplicate_candidate',
      entityId: id,
      patientId: d.patient_a,
      details: { otherPatientId: d.patient_b, score: d.score, reason: input.reason },
    });
  });
  return loadItem(sql, id);
}

export async function undoDuplicateDecision(s: Session, id: string, input: DuplicateDecisionInput): Promise<DuplicateItem> {
  assertCan(s, 'duplicate.decide');
  const sql = db();
  const newId = await sql.begin(async (tx) => {
    const d = await lockDup(tx, id, input.expectedVersion, ['same_person', 'different_people']);
    await tx`
      UPDATE duplicate_candidates SET status = 'undone', undone_by = ${s.userId}, undone_at = now(), undo_reason = ${input.reason},
        version = version + 1
      WHERE id = ${id}`;
    await tx`UPDATE patient_links SET retired_at = now(), retired_by = ${s.userId} WHERE duplicate_id = ${id} AND retired_at IS NULL`;
    const [n] = await tx<{ id: string }[]>`
      INSERT INTO duplicate_candidates (patient_a, patient_b, score, band, features, conflicts, engine_version)
      VALUES (${d.patient_a}, ${d.patient_b}, ${d.score}, ${d.band}, ${tx.json(d.features as never)}, ${d.conflicts}::text[], ${d.engine_version})
      RETURNING id`;
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'duplicate.undo',
      entityType: 'duplicate_candidate',
      entityId: id,
      patientId: d.patient_a,
      details: { otherPatientId: d.patient_b, previous: d.status, requeuedId: n.id, reason: input.reason },
    });
    return n.id;
  });
  return loadItem(sql, newId);
}

interface IdentRow {
  id: string;
  mrn: string;
  given_name: string;
  middle_names: string | null;
  family_name: string;
  other_names: string[];
  dob: string | null;
  dob_precision: DobPrecision;
  sex: Sex;
  national_id_bidx: Buffer | null;
  sha_bidx: Buffer | null;
  phone_bidx: Buffer | null;
}

export function toPatientIdentity(p: IdentRow): PatientIdentity {
  return {
    id: p.id,
    mrn: p.mrn,
    name: fullName(p.given_name, p.middle_names, p.family_name),
    otherNames: p.other_names,
    dob: p.dob,
    dobPrecision: p.dob_precision,
    sex: p.sex,
    nationalIdBidx: hex(p.national_id_bidx),
    shaBidx: hex(p.sha_bidx),
    phoneBidx: hex(p.phone_bidx),
  };
}

/** Proposes pairs only. A person decides; nothing is merged (D21). s null = background sweep. */
export async function scanDuplicates(s: Session | null): Promise<DuplicateScanOutput> {
  if (s) assertCan(s, 'duplicate.decide');
  const sql = db();
  const rows = await sql<IdentRow[]>`
    SELECT id, mrn, given_name, middle_names, family_name, other_names, dob::text AS dob, dob_precision, sex,
           national_id_bidx, sha_bidx, phone_bidx
    FROM patients`;
  const candidates = duplicateCandidates(rows.map(toPatientIdentity), await getMatchContext(sql));
  return sql.begin(async (tx) => {
    const existing = await tx<{ patient_a: string; patient_b: string; status: DuplicateStatus; engine_version: string }[]>`
      SELECT patient_a, patient_b, status, engine_version FROM duplicate_candidates
      WHERE status IN ('candidate','same_person','different_people')`;
    const blocked = new Set(
      existing
        .filter((e) => e.status !== 'different_people' || candidates.some((c) => c.engineVersion === e.engine_version))
        .map((e) => `${e.patient_a}|${e.patient_b}`),
    );
    let created = 0;
    for (const c of candidates) {
      const key = `${c.patientIdA}|${c.patientIdB}`;
      if (blocked.has(key)) continue;
      const r = await tx`
        INSERT INTO duplicate_candidates (patient_a, patient_b, score, band, features, conflicts, engine_version)
        VALUES (${c.patientIdA}, ${c.patientIdB}, ${c.score}, ${c.band}, ${tx.json(c.features as never)}, ${c.conflicts}::text[], ${c.engineVersion})
        ON CONFLICT (patient_a, patient_b) WHERE status IN ('candidate','same_person') DO NOTHING`;
      created += r.count;
      blocked.add(key);
    }
    if (s || created > 0)
      await writeAudit(tx, {
      actor: s ? actorOf(s) : null,
      action: 'duplicate.scan',
      entityType: 'duplicate_candidate',
      entityId: null,
      details: { scanned: rows.length, created },
    });
    return { scanned: rows.length, created };
  });
}
