import type {
  Band,
  ConfirmLinkInput,
  DobPrecision,
  FeatureResult,
  LinkDetail,
  LinkItem,
  LinkMethod,
  LinkQueueOutput,
  LinkQueueQuery,
  LinkStatus,
  MatchingRunInput,
  MatchingRunOutput,
  Origin,
  ReassignLinkInput,
  ReassignLinkOutput,
  RejectLinkInput,
  Sex,
  SuggestLinkInput,
  UndoLinkInput,
  UndoLinkOutput,
} from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db, isUniqueViolation, type Db, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { explainPair } from '@/lib/matching';
import { displayName, getMatchContext, isoReq, iso, maskedNationalId, maskedPhone, maskedSha, notFound, patientAlert } from './_shared';
import { attachOrderPatient, matchSourceRecords, patientIdentity, recordIdentity } from './matching';
import { checkConfirmIdentifiers } from './linkIdentifiers';
import { blindIndex, decrypt } from '@/lib/crypto';

const PAGE = 25;

interface LinkRow {
  id: string;
  status: LinkStatus;
  score: number;
  band: Band;
  version: number;
  features: FeatureResult[];
  conflicts: string[];
  engine_version: string;
  method: LinkMethod;
  suggested_at: Date;
  suggested_by: string | null;
  suggested_by_name: string | null;
  decided_at: Date | null;
  decided_by: string | null;
  decided_by_name: string | null;
  decision_reason: string | null;
  undone_at: Date | null;
  undo_reason: string | null;
  sr_id: string;
  sr_origin: Origin;
  sr_origin_ref: string;
  sr_title: string;
  sr_recorded_at: Date;
  sr_raw_name: string;
  sr_raw_dob: string | null;
  sr_dob_precision: DobPrecision;
  sr_sex: Sex;
  sr_phone_enc: Buffer | null;
  sr_national_id_enc: Buffer | null;
  sr_sha_enc: Buffer | null;
  p_id: string;
  p_mrn: string;
  p_given: string;
  p_middle: string | null;
  p_family: string;
  p_dob: string | null;
  p_dob_precision: DobPrecision;
  p_sex: Sex;
  p_phone_enc: Buffer | null;
  p_national_id_enc: Buffer | null;
  p_sha_enc: Buffer | null;
  p_has_photo: boolean;
  ward_code: string | null;
  bed_label: string | null;
}

const SELECT_LINK = `
  SELECT l.id, l.status, l.score, l.band, l.version, l.features, l.conflicts, l.engine_version, l.method,
    l.suggested_at, l.suggested_by, su.display_name AS suggested_by_name,
    l.decided_at, l.decided_by, du.display_name AS decided_by_name, l.decision_reason, l.undone_at, l.undo_reason,
    sr.id AS sr_id, sr.origin AS sr_origin, sr.origin_ref AS sr_origin_ref, sr.title AS sr_title, sr.recorded_at AS sr_recorded_at,
    sr.raw_name AS sr_raw_name, sr.raw_dob AS sr_raw_dob, sr.dob_precision AS sr_dob_precision, sr.raw_sex AS sr_sex,
    sr.phone_enc AS sr_phone_enc, sr.national_id_enc AS sr_national_id_enc, sr.sha_number_enc AS sr_sha_enc,
    p.id AS p_id, p.mrn AS p_mrn, p.given_name AS p_given, p.middle_names AS p_middle, p.family_name AS p_family,
    p.dob::text AS p_dob, p.dob_precision AS p_dob_precision, p.sex AS p_sex,
    p.phone_enc AS p_phone_enc, p.national_id_enc AS p_national_id_enc, p.sha_number_enc AS p_sha_enc,
    EXISTS (SELECT 1 FROM patient_photos ph WHERE ph.patient_id = p.id AND ph.retired_at IS NULL) AS p_has_photo,
    w.code AS ward_code, a.bed_label
  FROM record_links l
  JOIN source_records sr ON sr.id = l.source_record_id
  JOIN patients p ON p.id = l.patient_id
  LEFT JOIN users su ON su.id = l.suggested_by
  LEFT JOIN users du ON du.id = l.decided_by
  LEFT JOIN admissions a ON a.patient_id = p.id AND a.discharged_at IS NULL
  LEFT JOIN wards w ON w.id = a.ward_id`;

function toItem(r: LinkRow): LinkItem {
  return {
    id: r.id,
    status: r.status,
    score: r.score,
    band: r.band,
    version: r.version,
    features: r.features,
    conflicts: r.conflicts,
    engineVersion: r.engine_version,
    method: r.method,
    suggestedAt: isoReq(r.suggested_at),
    suggestedBy: r.suggested_by ? { id: r.suggested_by, displayName: r.suggested_by_name ?? '' } : null,
    decidedAt: iso(r.decided_at),
    decidedBy: r.decided_by ? { id: r.decided_by, displayName: r.decided_by_name ?? '' } : null,
    decisionReason: r.decision_reason,
    undoneAt: iso(r.undone_at),
    undoReason: r.undo_reason,
    sourceRecord: {
      id: r.sr_id,
      origin: r.sr_origin,
      originRef: r.sr_origin_ref,
      title: r.sr_title,
      recordedAt: isoReq(r.sr_recorded_at),
      rawName: r.sr_raw_name,
      rawDob: r.sr_raw_dob,
      dobPrecision: r.sr_dob_precision,
      sex: r.sr_sex,
      phoneMasked: maskedPhone(r.sr_phone_enc),
      nationalIdMasked: maskedNationalId(r.sr_national_id_enc),
      shaMasked: maskedSha(r.sr_sha_enc),
    },
    patient: {
      id: r.p_id,
      mrn: r.p_mrn,
      displayName: displayName(r.p_given, r.p_middle, r.p_family),
      dob: r.p_dob,
      dobPrecision: r.p_dob_precision,
      sex: r.p_sex,
      wardBed: r.ward_code ? `${r.ward_code} bed ${r.bed_label}` : null,
      phoneMasked: maskedPhone(r.p_phone_enc),
      nationalIdMasked: maskedNationalId(r.p_national_id_enc),
      shaMasked: maskedSha(r.p_sha_enc),
      hasPhoto: r.p_has_photo,
    },
  };
}

async function loadItem(sql: Db, linkId: string): Promise<LinkItem> {
  const rows = await sql.unsafe<LinkRow[]>(`${SELECT_LINK} WHERE l.id = $1`, [linkId]);
  if (!rows[0]) notFound('Link not found.');
  return toItem(rows[0]);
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

export async function listLinkQueue(s: Session, q: LinkQueueQuery): Promise<LinkQueueOutput> {
  assertCan(s, 'link.decide');
  const cur = decodeCursor(q.cursor);
  const params: unknown[] = [];
  const where = [
    `l.status = 'candidate'`,
    `NOT EXISTS (SELECT 1 FROM record_links c WHERE c.source_record_id = l.source_record_id AND c.status = 'confirmed')`,
  ];
  if (q.band) {
    params.push(q.band);
    where.push(`l.band = $${params.length}`);
  }
  if (q.wardId) {
    params.push(q.wardId);
    where.push(`a.ward_id = $${params.length}`);
  }
  if (cur) {
    params.push(cur.at, cur.id);
    // Cursors carry milliseconds while Postgres keeps microseconds: compare and order on the same truncated value or rows are skipped.
    where.push(`(date_trunc('milliseconds', l.suggested_at), l.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
  }
  const rows = await db().unsafe<LinkRow[]>(
    `${SELECT_LINK} WHERE ${where.join(' AND ')} ORDER BY date_trunc('milliseconds', l.suggested_at) DESC, l.id DESC LIMIT ${PAGE + 1}`,
    params as never[],
  );
  const page = rows.slice(0, PAGE);
  const last = page[page.length - 1];
  return { items: page.map(toItem), nextCursor: rows.length > PAGE && last ? encodeCursor(last.suggested_at, last.id) : null };
}

export async function getLink(s: Session, linkId: string): Promise<LinkDetail> {
  assertCan(s, 'link.decide');
  const sql = db();
  const item = await loadItem(sql, linkId);
  const others = await sql<{ id: string; patient_id: string; mrn: string; given_name: string; middle_names: string | null; family_name: string; score: number; band: Band; status: LinkStatus }[]>`
    SELECT l.id, l.patient_id, p.mrn, p.given_name, p.middle_names, p.family_name, l.score, l.band, l.status
    FROM record_links l JOIN patients p ON p.id = l.patient_id
    WHERE l.source_record_id = ${item.sourceRecord.id} AND l.id <> ${linkId} AND l.status IN ('candidate','confirmed')
    ORDER BY l.score DESC`;
  const confirmed = others.find((o) => o.status === 'confirmed');
  const linkIds = (await sql<{ id: string }[]>`SELECT id FROM record_links WHERE source_record_id = ${item.sourceRecord.id}`).map((r) => r.id);
  const history = await sql<{ at: Date; action: string; actor_id: string | null; actor_name: string | null; details: Record<string, unknown> }[]>`
    SELECT a.at, a.action, a.actor_user_id AS actor_id, u.display_name AS actor_name, a.details
    FROM audit_log a LEFT JOIN users u ON u.id = a.actor_user_id
    WHERE a.entity_type = 'record_link' AND a.entity_id = ANY(${linkIds}::text[])
    ORDER BY a.id`;
  return {
    ...item,
    otherOpenCandidates: others
      .filter((o) => o.status === 'candidate')
      .map((o) => ({
        linkId: o.id,
        patientId: o.patient_id,
        displayName: displayName(o.given_name, o.middle_names, o.family_name),
        mrn: o.mrn,
        score: o.score,
        band: o.band,
        status: o.status,
      })),
    confirmedElsewhere: confirmed
      ? { linkId: confirmed.id, patientId: confirmed.patient_id, displayName: displayName(confirmed.given_name, confirmed.middle_names, confirmed.family_name), mrn: confirmed.mrn }
      : null,
    history: history.map((h) => ({
      at: isoReq(h.at),
      action: h.action,
      actor: h.actor_id ? { id: h.actor_id, displayName: h.actor_name ?? '' } : null,
      reason: typeof h.details?.reason === 'string' ? h.details.reason : null,
    })),
  };
}

interface Locked {
  id: string;
  status: LinkStatus;
  version: number;
  source_record_id: string;
  patient_id: string;
  score: number;
  band: Band;
  features: FeatureResult[];
  conflicts: string[];
  engine_version: string;
  method: LinkMethod;
}

async function lockLink(tx: Tx, linkId: string, expectedVersion: number, from: LinkStatus): Promise<Locked> {
  const [l] = await tx<Locked[]>`
    SELECT id, status, version, source_record_id, patient_id, score, band, features, conflicts, engine_version, method
    FROM record_links WHERE id = ${linkId} FOR UPDATE`;
  if (!l) notFound('Link not found.');
  if (l.version !== expectedVersion) throw new HttpError(409, 'version_conflict');
  if (l.status !== from) throw new HttpError(409, 'invalid_state', `This link is ${l.status}, not ${from}.`);
  return l;
}

const actorOf = (s: Session) => ({ userId: s.userId, role: s.role, requestId: s.requestId });

/**
 * Server-side two-identifier check (C10). Required when the patient shares a name alert on their ward, and enforced
 * whenever identifiers are sent; the screen's own comparison is never enough on its own.
 */
async function assertConfirmIdentifiers(tx: Tx, s: Session, l: Locked, input: ConfirmLinkInput): Promise<void> {
  const alert = await patientAlert(tx, l.patient_id);
  if (!alert && !input.identifiers) return;
  if (!input.identifiers) {
    throw new HttpError(428, 'identity_check_required', 'This patient has a name alert. Enter two identifiers read from the incoming record.', {
      linkId: l.id,
      reason: 'name_alert',
      identifiers: 2,
    });
  }
  const [p] = await tx<{ dob: string | null; dob_precision: string; mrn: string; phone_enc: Buffer | null; national_id_bidx: Buffer | null }[]>`
    SELECT dob::text AS dob, dob_precision, mrn, phone_enc, national_id_bidx FROM patients WHERE id = ${l.patient_id}`;
  const onFile = {
    dob: p.dob_precision === 'day' ? p.dob : null,
    mrn: p.mrn,
    phone: p.phone_enc ? decrypt(p.phone_enc, 'phone').toString('utf8') : null,
    nationalIdBidx: p.national_id_bidx,
  };
  const result = checkConfirmIdentifiers(onFile, input.identifiers, (raw) => blindIndex('national_id', raw));
  if (result.ok && input.identifiers.length === 1 && (input.reason?.trim().length ?? 0) < 10) {
    throw new HttpError(422, 'override_reason_required', 'Only one identifier is on file for this patient. Write why you are sure (at least 10 characters).');
  }
  if (result.ok) return;
  // The refusal is recorded on its own connection: the surrounding transaction is about to roll back.
  await db().begin((atx) =>
    writeAudit(atx, {
      actor: actorOf(s),
      action: 'link.confirm_refused',
      entityType: 'record_link',
      entityId: l.id,
      patientId: l.patient_id,
      details: { sourceRecordId: l.source_record_id, reason: result.reason, kinds: input.identifiers!.map((i) => i.kind) },
    }),
  );
  throw new HttpError(
    422,
    'verification_mismatch',
    result.reason === 'mismatch'
      ? 'The identifiers do not match this patient. Do not link this record.'
      : result.reason === 'too_few'
        ? 'This patient has a name alert. Enter two identifiers read from the incoming record.'
        : 'One of these identifiers is not on file for this patient. Use another identifier.',
  );
}

/** A human confirms. Nothing in the system confirms a link on its own (I1). */
export async function confirmLink(s: Session, linkId: string, input: ConfirmLinkInput): Promise<LinkItem> {
  assertCan(s, 'link.decide');
  const sql = db();
  try {
    await sql.begin(async (tx) => {
      const l = await lockLink(tx, linkId, input.expectedVersion, 'candidate');
      await assertConfirmIdentifiers(tx, s, l, input);
      await tx`
        UPDATE record_links SET status = 'confirmed', decided_by = ${s.userId}, decided_at = now(),
          decision_reason = ${input.reason || null}, version = version + 1
        WHERE id = ${linkId}`;
      await attachOrderPatient(tx, l.source_record_id);
      await writeAudit(tx, {
        actor: actorOf(s),
        action: 'link.confirm',
        entityType: 'record_link',
        entityId: linkId,
        patientId: l.patient_id,
        details: { sourceRecordId: l.source_record_id, score: l.score, band: l.band, ...(input.reason ? { reason: input.reason } : {}) },
      });
    });
  } catch (err) {
    if (isUniqueViolation(err, 'one_confirmed_per_record')) throw new HttpError(409, 'already_confirmed');
    throw err;
  }
  return loadItem(sql, linkId);
}

export async function rejectLink(s: Session, linkId: string, input: RejectLinkInput): Promise<LinkItem> {
  assertCan(s, 'link.decide');
  const sql = db();
  await sql.begin(async (tx) => {
    const l = await lockLink(tx, linkId, input.expectedVersion, 'candidate');
    await tx`
      UPDATE record_links SET status = 'rejected', decided_by = ${s.userId}, decided_at = now(), decision_reason = ${input.reason},
        version = version + 1
      WHERE id = ${linkId}`;
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'link.reject',
      entityType: 'record_link',
      entityId: linkId,
      patientId: l.patient_id,
      details: { sourceRecordId: l.source_record_id, reason: input.reason },
    });
  });
  return loadItem(sql, linkId);
}

/** Undo removes the record from the chart at once and puts the pair back in the review queue. */
export async function undoLink(s: Session, linkId: string, input: UndoLinkInput): Promise<UndoLinkOutput> {
  assertCan(s, 'link.undo');
  const sql = db();
  const requeuedId = await sql.begin(async (tx) => {
    const l = await lockLink(tx, linkId, input.expectedVersion, 'confirmed');
    if (l.method === 'origin') throw new HttpError(409, 'invalid_state', 'A registration record cannot be unlinked from its own patient.');
    await tx`
      UPDATE record_links SET status = 'undone', undone_by = ${s.userId}, undone_at = now(), undo_reason = ${input.reason},
        version = version + 1
      WHERE id = ${linkId}`;
    const [n] = await tx<{ id: string }[]>`
      INSERT INTO record_links (source_record_id, patient_id, status, score, band, features, conflicts, engine_version, method, suggested_by)
      VALUES (${l.source_record_id}, ${l.patient_id}, 'candidate', ${l.score}, ${l.band}, ${tx.json(l.features as never)}, ${l.conflicts}::text[],
              ${l.engine_version}, ${l.method}, ${s.userId})
      RETURNING id`;
    await attachOrderPatient(tx, l.source_record_id);
    await writeAudit(tx, {
      actor: actorOf(s),
      action: 'link.undo',
      entityType: 'record_link',
      entityId: linkId,
      patientId: l.patient_id,
      details: { sourceRecordId: l.source_record_id, requeuedLinkId: n.id, reason: input.reason },
    });
    return n.id;
  });
  return { undone: await loadItem(sql, linkId), requeued: await loadItem(sql, requeuedId) };
}

export async function suggestLink(s: Session, input: SuggestLinkInput): Promise<LinkItem> {
  assertCan(s, 'link.suggest');
  const sql = db();
  const [rec] = await sql<Parameters<typeof recordIdentity>[0][]>`
    SELECT id, raw_name, name_search, name_phonetic, parsed_dob::text AS dob, dob_precision, raw_sex, national_id_bidx, sha_bidx, phone_bidx
    FROM source_records WHERE id = ${input.sourceRecordId}`;
  if (!rec) notFound('Record not found.');
  const [pat] = await sql<Parameters<typeof patientIdentity>[0][]>`
    SELECT id, given_name, middle_names, family_name, other_names, dob::text AS dob, dob_precision, sex, national_id_bidx, sha_bidx, phone_bidx
    FROM patients WHERE id = ${input.patientId}`;
  if (!pat) notFound('Patient not found.');
  const e = explainPair(recordIdentity(rec), patientIdentity(pat), await getMatchContext(sql));
  let id: string;
  try {
    id = await sql.begin(async (tx) => {
      const [n] = await tx<{ id: string }[]>`
        INSERT INTO record_links (source_record_id, patient_id, status, score, band, features, conflicts, engine_version, method, suggested_by)
        VALUES (${input.sourceRecordId}, ${input.patientId}, 'candidate', ${e.score}, ${e.score >= 60 ? 'strong' : 'possible'},
                ${tx.json(e.features as never)}, ${e.conflicts}::text[], 'm1', 'manual', ${s.userId})
        RETURNING id`;
      await writeAudit(tx, {
        actor: actorOf(s),
        action: 'link.suggest',
        entityType: 'record_link',
        entityId: n.id,
        patientId: input.patientId,
        details: { sourceRecordId: input.sourceRecordId, score: e.score, ...(input.note ? { reason: input.note } : {}) },
      });
      return n.id;
    });
  } catch (err) {
    if (isUniqueViolation(err, 'one_open_per_pair')) throw new HttpError(409, 'conflict', 'This record and patient are already linked or waiting for review.');
    throw err;
  }
  return loadItem(sql, id);
}

export async function runMatching(s: Session, input: MatchingRunInput): Promise<MatchingRunOutput> {
  assertCan(s, 'link.suggest');
  return db().begin((tx) => matchSourceRecords(tx, input.sourceRecordIds ?? 'all_unlinked', actorOf(s)));
}

/**
 * Correction, not a merge: the record leaves the wrong chart and joins the right one in one transaction.
 * Reversible by reassigning back. Open consistency flags that pointed at this move are resolved with it.
 */
export async function reassignLink(s: Session, linkId: string, input: ReassignLinkInput): Promise<ReassignLinkOutput> {
  assertCan(s, 'link.decide');
  assertCan(s, 'link.undo');
  const sql = db();
  const ctx = await getMatchContext(sql);
  try {
    return await sql.begin(async (tx) => {
      const l = await lockLink(tx, linkId, input.expectedVersion, 'confirmed');
      if (l.method === 'origin') throw new HttpError(409, 'invalid_state', 'A registration record cannot be moved off its own patient.');
      if (l.patient_id === input.toPatientId) throw new HttpError(409, 'invalid_state', 'The record is already on this patient.');
      const [pat] = await tx<Parameters<typeof patientIdentity>[0][]>`
        SELECT id, given_name, middle_names, family_name, other_names, dob::text AS dob, dob_precision, sex, national_id_bidx, sha_bidx, phone_bidx
        FROM patients WHERE id = ${input.toPatientId}`;
      if (!pat) notFound('Patient not found.');
      const [rec] = await tx<Parameters<typeof recordIdentity>[0][]>`
        SELECT id, raw_name, name_search, name_phonetic, parsed_dob::text AS dob, dob_precision, raw_sex, national_id_bidx, sha_bidx, phone_bidx
        FROM source_records WHERE id = ${l.source_record_id}`;

      await tx`
        UPDATE record_links SET status = 'undone', undone_by = ${s.userId}, undone_at = now(), undo_reason = ${input.reason}, version = version + 1
        WHERE id = ${linkId}`;
      const [open] = await tx<{ id: string }[]>`
        SELECT id FROM record_links WHERE source_record_id = ${l.source_record_id} AND patient_id = ${input.toPatientId} AND status = 'candidate' FOR UPDATE`;
      let confirmedId: string;
      if (open) {
        await tx`
          UPDATE record_links SET status = 'confirmed', decided_by = ${s.userId}, decided_at = now(), decision_reason = ${input.reason}, version = version + 1
          WHERE id = ${open.id}`;
        confirmedId = open.id;
      } else {
        const e = explainPair(recordIdentity(rec), patientIdentity(pat), ctx);
        const [n] = await tx<{ id: string }[]>`
          INSERT INTO record_links (source_record_id, patient_id, status, score, band, features, conflicts, engine_version, method,
                                    suggested_by, decided_by, decided_at, decision_reason)
          VALUES (${l.source_record_id}, ${input.toPatientId}, 'confirmed', ${e.score}, ${e.score >= 60 ? 'strong' : 'possible'},
                  ${tx.json(e.features as never)}, ${e.conflicts}::text[], 'm1', 'manual', ${s.userId}, ${s.userId}, now(), ${input.reason})
          RETURNING id`;
        confirmedId = n.id;
      }
      await attachOrderPatient(tx, l.source_record_id);

      const flags = await tx<{ id: string; code: string }[]>`
        UPDATE consistency_flags SET status = 'resolved', resolved_by = ${s.userId}, resolved_at = now(),
          resolution_reason = ${`Record moved to the right patient: ${input.reason}`.slice(0, 200)}, version = version + 1
        WHERE patient_id = ${l.patient_id} AND status IN ('open','acknowledged')
          AND evidence->'sourceRecordIds' ? ${l.source_record_id}
        RETURNING id, code`;
      // Moving a record back (the Undo after a reassign) reopens the flags the first move had closed on this patient.
      const reopened = await tx<{ id: string; code: string }[]>`
        UPDATE consistency_flags f SET status = 'open', resolved_by = NULL, resolved_at = NULL, resolution_reason = NULL, version = f.version + 1
        WHERE f.patient_id = ${input.toPatientId} AND f.status = 'resolved'
          AND f.resolution_reason LIKE 'Record moved to the right patient:%'
          AND f.evidence->'sourceRecordIds' ? ${l.source_record_id}
          AND NOT EXISTS (SELECT 1 FROM consistency_flags o WHERE o.patient_id = f.patient_id AND o.code = f.code
                            AND o.evidence_hash = f.evidence_hash AND o.status IN ('open','acknowledged'))
        RETURNING f.id, f.code`;
      const actor = actorOf(s);
      for (const f of reopened)
        await writeAudit(tx, {
          actor,
          action: 'flag.reopen',
          entityType: 'consistency_flag',
          entityId: f.id,
          patientId: input.toPatientId,
          details: { code: f.code, reason: 'record_moved_back', linkId },
        });
      await writeAudit(tx, {
        actor,
        action: 'link.reassign',
        entityType: 'record_link',
        entityId: linkId,
        patientId: l.patient_id,
        details: {
          sourceRecordId: l.source_record_id,
          fromPatientId: l.patient_id,
          toPatientId: input.toPatientId,
          confirmedLinkId: confirmedId,
          reason: input.reason,
          flagsResolved: flags.map((f) => f.id),
        },
      });
      for (const f of flags)
        await writeAudit(tx, {
          actor,
          action: 'flag.resolve',
          entityType: 'consistency_flag',
          entityId: f.id,
          patientId: l.patient_id,
          details: { code: f.code, reason: 'reassigned', linkId },
        });
      return { undoneLinkId: linkId, confirmedLinkId: confirmedId, sourceRecordId: l.source_record_id, fromPatientId: l.patient_id, toPatientId: input.toPatientId };
    });
  } catch (err) {
    if (isUniqueViolation(err, 'one_confirmed_per_record')) throw new HttpError(409, 'already_confirmed');
    throw err;
  }
}
