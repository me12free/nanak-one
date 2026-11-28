import type {
  ConsistencyFlag,
  ConsistencyRunInput,
  ConsistencyRunOutput,
  ConsistencySeverity,
  DobPrecision,
  FlagAckInput,
  FlagResolveInput,
  FlagsOutput,
  FlagsQuery,
  FlagStatus,
  FlagExtras,
  OrderKind,
  OrderStatus,
  Sex,
} from '@/lib/contracts';
import type { ConsistencyOrder, ConsistencyPatient, ConsistencyRecord } from '@/lib/consistency';
import { checkPatientConsistency } from '@/lib/consistency';
import { nameSimilarity } from '@/lib/matching';
import type { Session } from '@/lib/auth/types';
import { db, type Db, type Tx } from '@/lib/db/client';
import { writeAudit, type AuditActor } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { HttpError } from '@/lib/http/errors';
import { sha256 } from '@/lib/crypto';
import { ageOf, displayName, getMatchContext, iso, isoReq, mrnTail, notFound } from './_shared';
import { loadClinical, loadConfirmedHeaders, toConfirmedRecords } from './clinical';
import { latestReviews } from './duplicates';

const PAGE = 50;
const NEIGHBOUR_SIM = 0.85;

interface SweepPatient {
  id: string;
  given_name: string;
  middle_names: string | null;
  family_name: string;
  dob: string | null;
  dob_precision: DobPrecision;
  sex: Sex;
  name_phonetic: string[];
  has_national_id: boolean;
  flags: string[] | null;
}

const actorOf = (s: Session): AuditActor => ({ userId: s.userId, role: s.role, requestId: s.requestId });

/** Neighbour candidates share at least one phonetic code, then must pass the name-similarity bar. */
function neighbourMap(patients: SweepPatient[], sim: (a: string, b: string) => number): Map<string, string[]> {
  const byCode = new Map<string, string[]>();
  for (const p of patients) for (const c of p.name_phonetic) byCode.set(c, [...(byCode.get(c) ?? []), p.id]);
  const byId = new Map(patients.map((p) => [p.id, p]));
  const out = new Map<string, string[]>();
  for (const p of patients) {
    const seen = new Set<string>();
    for (const c of p.name_phonetic) for (const o of byCode.get(c) ?? []) if (o !== p.id) seen.add(o);
    const me = displayName(p.given_name, p.middle_names, p.family_name);
    const close = [...seen].filter((o) => {
      const q = byId.get(o)!;
      return sim(me, displayName(q.given_name, q.middle_names, q.family_name)) >= NEIGHBOUR_SIM;
    });
    out.set(p.id, close.slice(0, 5));
  }
  return out;
}

/** s null = background sweep. Raises flags only; a person resolves them. */
export async function runConsistency(s: Session | null, input: ConsistencyRunInput): Promise<ConsistencyRunOutput> {
  if (s) assertCan(s, 'flag.resolve');
  const sql = db();
  const now = new Date();
  const all = await sql<SweepPatient[]>`
    SELECT p.id, p.given_name, p.middle_names, p.family_name, p.dob::text AS dob, p.dob_precision, p.sex, p.name_phonetic,
      (p.national_id_bidx IS NOT NULL) AS has_national_id, pr.flags
    FROM patients p LEFT JOIN patient_id_profiles pr ON pr.patient_id = p.id`;
  const ctx = await getMatchContext(sql);
  const sim = (a: string, b: string) => nameSimilarity(a, b, ctx);
  const neighbours = neighbourMap(all, sim);
  const targets = input.patientId ? all.filter((p) => p.id === input.patientId) : all;
  if (input.patientId && targets.length === 0) notFound('Patient not found.');

  const involved = [...new Set(targets.flatMap((p) => [p.id, ...(neighbours.get(p.id) ?? [])]))];
  const headers = await loadConfirmedHeaders(sql, involved);
  const clinical = await loadClinical(sql, headers.map((h) => h.id));
  const sexRows = headers.length
    ? await sql<{ id: string; raw_sex: Sex }[]>`SELECT id, raw_sex FROM source_records WHERE id = ANY(${headers.map((h) => h.id)}::uuid[])`
    : [];
  const sexOf = new Map(sexRows.map((r) => [r.id, r.raw_sex]));
  const orders = await sql<{ id: string; patient_id: string; kind: OrderKind; code: string; display: string; ordered_at: Date; status: OrderStatus; source_record_id: string }[]>`
    SELECT id, patient_id, kind, code, display, ordered_at, status, source_record_id FROM orders WHERE patient_id = ANY(${targets.map((t) => t.id)}::uuid[])`;

  const events = await sql<{ patient_id: string; kind: 'sample_collected' | 'med_given' | 'imaging_done'; code: string; at: Date }[]>`
    SELECT oa.patient_id, oa.action AS kind, o.code, oa.performed_at AS at FROM order_actions oa JOIN orders o ON o.id = oa.order_id
    WHERE oa.patient_id = ANY(${targets.map((t) => t.id)}::uuid[]) AND oa.action IN ('sample_collected','med_given','imaging_done')`;
  const byId = new Map(all.map((p) => [p.id, p]));
  const patientOf = (p: SweepPatient): ConsistencyPatient => ({
    id: p.id,
    displayName: displayName(p.given_name, p.middle_names, p.family_name),
    sex: p.sex,
    ageDays: ageOf(p.dob, p.dob_precision, now).ageDays,
    hasNationalId: p.has_national_id,
    flags: (p.flags ?? []) as ConsistencyPatient['flags'],
  });
  const recordsOf = (pid: string): ConsistencyRecord[] => {
    const hs = headers.filter((h) => h.patient_id === pid);
    return toConfirmedRecords(hs, clinical).map((r) => ({ ...r, recordedSex: sexOf.get(r.id) ?? 'unknown' }));
  };

  let flagsCreated = 0;
  let patientsScanned = 0;
  const found: {
    patientId: string;
    ruleCode: string;
    severity: ConsistencySeverity;
    message: string;
    evidence: unknown;
    hash: Buffer;
    version: string;
    touchpoint: string;
    action: string;
    details: Record<string, unknown>;
  }[] = [];
  for (const p of targets) {
    const records = recordsOf(p.id);
    if (records.length === 0) continue;
    patientsScanned += 1;
    const res = checkPatientConsistency({
      patient: patientOf(p),
      records,
      orders: orders
        .filter((o) => o.patient_id === p.id)
        .map((o): ConsistencyOrder => ({ id: o.id, kind: o.kind, code: o.code, display: o.display, orderedAt: isoReq(o.ordered_at), status: o.status, sourceRecordId: o.source_record_id })),
      neighbours: (neighbours.get(p.id) ?? []).map((nid) => ({ patient: patientOf(byId.get(nid)!), records: recordsOf(nid) })),
      events: events.filter((e) => e.patient_id === p.id).map((e) => ({ kind: e.kind, code: e.code, at: isoReq(e.at) })),
      now,
      nameSim: sim,
    });
    for (const f of res.flags)
      found.push({
        patientId: p.id,
        ruleCode: f.ruleCode,
        severity: f.severity,
        message: f.message,
        evidence: f.evidence,
        hash: sha256(f.dedupeKey),
        version: res.version,
        touchpoint: f.touchpoint,
        action: f.recommendedAction,
        details: { likelyBelongsTo: f.likelyBelongsTo, relatedPatientIds: f.relatedPatientIds, askForIdentifier: f.askForIdentifier },
      });
  }

  await sql.begin(async (tx) => {
    const closed = new Set(
      (
        await tx<{ patient_id: string; code: string; evidence_hash: Buffer }[]>`
          SELECT patient_id, code, evidence_hash FROM consistency_flags WHERE status IN ('resolved','false_alarm')`
      ).map((r) => `${r.patient_id}|${r.code}|${Buffer.from(r.evidence_hash).toString('hex')}`),
    );
    for (const f of found) {
      if (closed.has(`${f.patientId}|${f.ruleCode}|${f.hash.toString('hex')}`)) continue;
      const r = await tx`
        INSERT INTO consistency_flags (patient_id, code, severity, message, evidence, evidence_hash, engine_version, touchpoint, recommended_action, details)
        VALUES (${f.patientId}, ${f.ruleCode}, ${f.severity}, ${f.message}, ${tx.json(f.evidence as never)}, ${f.hash}, ${f.version},
                ${f.touchpoint}, ${f.action}, ${tx.json(f.details as never)})
        ON CONFLICT (patient_id, code, evidence_hash) WHERE status IN ('open','acknowledged') DO NOTHING`;
      flagsCreated += r.count;
    }
    if (s || flagsCreated > 0)
      await writeAudit(tx, {
        actor: s ? actorOf(s) : null,
        action: 'consistency.run',
        entityType: 'consistency_flag',
        entityId: null,
        patientId: input.patientId ?? null,
        details: { patientsScanned, flagsCreated },
      });
  });
  return { patientsScanned, flagsCreated };
}

interface FlagRow {
  id: string;
  patient_id: string;
  code: string;
  severity: ConsistencySeverity;
  message: string;
  evidence: ConsistencyFlag['evidence'];
  status: FlagStatus;
  engine_version: string;
  created_at: Date;
  acknowledged_by: string | null;
  ack_name: string | null;
  acknowledged_at: Date | null;
  resolved_by: string | null;
  res_name: string | null;
  resolved_at: Date | null;
  resolution_reason: string | null;
  version: number;
  touchpoint: FlagExtras['touchpoint'];
  recommended_action: FlagExtras['recommendedAction'];
  details: { likelyBelongsTo?: { patientId: string; displayName: string } | null; relatedPatientIds?: string[]; askForIdentifier?: FlagExtras['askForIdentifier'] };
  given_name: string;
  middle_names: string | null;
  family_name: string;
  mrn: string;
  ward_code: string | null;
  bed_label: string | null;
}

const SELECT_FLAG = `
  SELECT f.id, f.patient_id, f.code, f.severity, f.message, f.evidence, f.status, f.engine_version, f.created_at,
         f.acknowledged_by, au.display_name AS ack_name, f.acknowledged_at, f.resolved_by, ru.display_name AS res_name,
         f.resolved_at, f.resolution_reason, f.version, f.touchpoint, f.recommended_action, f.details,
         p.given_name, p.middle_names, p.family_name, p.mrn, w.code AS ward_code, a.bed_label
  FROM consistency_flags f
  JOIN patients p ON p.id = f.patient_id
  LEFT JOIN users au ON au.id = f.acknowledged_by
  LEFT JOIN users ru ON ru.id = f.resolved_by
  LEFT JOIN admissions a ON a.patient_id = f.patient_id AND a.discharged_at IS NULL
  LEFT JOIN wards w ON w.id = a.ward_id`;

async function toFlags(sql: Db, rows: FlagRow[]): Promise<ConsistencyFlag[]> {
  const reviews = await latestReviews(sql, 'consistency_flag', rows.map((r) => r.id));
  const otherIds = [...new Set(rows.flatMap((r) => [r.details?.likelyBelongsTo?.patientId, r.evidence.otherPatientId]).filter((x): x is string => !!x))];
  const others = otherIds.length
    ? await sql<{ id: string; mrn: string; given_name: string; middle_names: string | null; family_name: string; ward_code: string | null; bed_label: string | null }[]>`
        SELECT p.id, p.mrn, p.given_name, p.middle_names, p.family_name, w.code AS ward_code, a.bed_label
        FROM patients p LEFT JOIN admissions a ON a.patient_id = p.id AND a.discharged_at IS NULL LEFT JOIN wards w ON w.id = a.ward_id
        WHERE p.id = ANY(${otherIds}::uuid[])`
    : [];
  const otherById = new Map(others.map((o) => [o.id, o]));
  const evidenceIds = [...new Set(rows.flatMap((r) => r.evidence.sourceRecordIds))];
  const links = evidenceIds.length
    ? await sql<{ id: string; version: number; source_record_id: string; patient_id: string; recorded_at: Date }[]>`
        SELECT l.id, l.version, l.source_record_id, l.patient_id, sr.recorded_at FROM record_links l JOIN source_records sr ON sr.id = l.source_record_id
        WHERE l.source_record_id = ANY(${evidenceIds}::uuid[]) AND l.status = 'confirmed' AND l.method <> 'origin'
        ORDER BY sr.recorded_at DESC`
    : [];
  const extras = (r: FlagRow): FlagExtras => {
    const lb = r.details?.likelyBelongsTo ?? null;
    const o = lb ? otherById.get(lb.patientId) : undefined;
    const link = lb && r.status !== 'resolved' && r.status !== 'false_alarm'
      ? links.find((l) => l.patient_id === r.patient_id && r.evidence.sourceRecordIds.includes(l.source_record_id))
      : undefined;
    return {
      touchpoint: r.touchpoint,
      recommendedAction: r.recommended_action,
      askForIdentifier: r.details?.askForIdentifier ?? null,
      relatedPatientIds: r.details?.relatedPatientIds ?? [],
      likelyBelongsTo: lb
        ? {
            patientId: lb.patientId,
            displayName: o ? displayName(o.given_name, o.middle_names, o.family_name) : lb.displayName,
            mrnTail: o ? mrnTail(o.mrn) : null,
            wardBed: o?.ward_code ? `${o.ward_code} bed ${o.bed_label}` : null,
          }
        : null,
      reassign: link && lb ? { linkId: link.id, linkVersion: link.version, sourceRecordId: link.source_record_id, toPatientId: lb.patientId } : null,
    };
  };
  return rows.map((r) => ({
    ...extras(r),
    id: r.id,
    latestReview: reviews.get(r.id) ?? null,
    patient: {
      id: r.patient_id,
      displayName: displayName(r.given_name, r.middle_names, r.family_name),
      mrnTail: mrnTail(r.mrn),
      wardBed: r.ward_code ? `${r.ward_code} bed ${r.bed_label}` : null,
    },
    code: r.code,
    severity: r.severity,
    message: r.message,
    evidence: (() => {
      const o = r.evidence.otherPatientId ? otherById.get(r.evidence.otherPatientId) : undefined;
      return o ? { ...r.evidence, otherMrnTail: mrnTail(o.mrn), otherWardBed: o.ward_code ? `${o.ward_code} bed ${o.bed_label}` : null } : r.evidence;
    })(),
    status: r.status,
    engineVersion: r.engine_version,
    createdAt: isoReq(r.created_at),
    acknowledgedBy: r.acknowledged_by ? { id: r.acknowledged_by, displayName: r.ack_name ?? '' } : null,
    acknowledgedAt: iso(r.acknowledged_at),
    resolvedBy: r.resolved_by ? { id: r.resolved_by, displayName: r.res_name ?? '' } : null,
    resolvedAt: iso(r.resolved_at),
    resolutionReason: r.resolution_reason,
    version: r.version,
  }));
}

async function loadFlag(sql: Db, id: string): Promise<ConsistencyFlag> {
  const rows = await sql.unsafe<FlagRow[]>(`${SELECT_FLAG} WHERE f.id = $1`, [id]);
  if (!rows[0]) notFound('Flag not found.');
  return (await toFlags(sql, rows))[0];
}

function decodeCursor(c: string | undefined): { at: string; id: string } | null {
  if (!c) return null;
  const [at, id] = Buffer.from(c, 'base64url').toString('utf8').split('|');
  if (!at || !id || Number.isNaN(Date.parse(at)) || !/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(400, 'validation_error', 'Bad cursor.');
  return { at, id };
}

export async function listFlags(s: Session, q: FlagsQuery): Promise<FlagsOutput> {
  assertCan(s, 'flag.view');
  const sql = db();
  const params: string[] = [];
  const where: string[] = [];
  if (q.status) {
    params.push(q.status);
    where.push(`f.status = $${params.length}`);
  }
  if (q.wardId) {
    params.push(q.wardId);
    where.push(`a.ward_id = $${params.length}`);
  }
  if (q.patientId) {
    params.push(q.patientId);
    where.push(`f.patient_id = $${params.length}`);
  }
  const cur = decodeCursor(q.cursor);
  if (cur) {
    params.push(cur.at, cur.id);
    // Cursors carry milliseconds while Postgres keeps microseconds: compare and order on the same truncated value or rows are skipped.
    where.push(`(date_trunc('milliseconds', f.created_at), f.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
  }
  const rows = await sql.unsafe<FlagRow[]>(
    `${SELECT_FLAG} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY date_trunc('milliseconds', f.created_at) DESC, f.id DESC LIMIT ${PAGE + 1}`,
    params,
  );
  const page = rows.slice(0, PAGE);
  const last = page[page.length - 1];
  return {
    items: await toFlags(sql, page),
    nextCursor: rows.length > PAGE && last ? Buffer.from(`${last.created_at.toISOString()}|${last.id}`).toString('base64url') : null,
  };
}

async function lockFlag(tx: Tx, id: string, expectedVersion: number, from: FlagStatus[]): Promise<{ patient_id: string; code: string; status: FlagStatus }> {
  const [f] = await tx<{ patient_id: string; code: string; status: FlagStatus; version: number }[]>`
    SELECT patient_id, code, status, version FROM consistency_flags WHERE id = ${id} FOR UPDATE`;
  if (!f) notFound('Flag not found.');
  if (f.version !== expectedVersion) throw new HttpError(409, 'version_conflict');
  if (!from.includes(f.status)) throw new HttpError(409, 'invalid_state', `This flag is already ${f.status.replace('_', ' ')}.`);
  return f;
}

export async function acknowledgeFlag(s: Session, id: string, input: FlagAckInput): Promise<ConsistencyFlag> {
  assertCan(s, 'flag.view');
  const sql = db();
  await sql.begin(async (tx) => {
    const f = await lockFlag(tx, id, input.expectedVersion, ['open']);
    await tx`
      UPDATE consistency_flags SET status = 'acknowledged', acknowledged_by = ${s.userId}, acknowledged_at = now(), version = version + 1
      WHERE id = ${id}`;
    await writeAudit(tx, { actor: actorOf(s), action: 'flag.acknowledge', entityType: 'consistency_flag', entityId: id, patientId: f.patient_id, details: { code: f.code } });
  });
  return loadFlag(sql, id);
}

export async function resolveFlag(s: Session, id: string, input: FlagResolveInput, as: 'resolved' | 'false_alarm'): Promise<ConsistencyFlag> {
  assertCan(s, 'flag.resolve');
  const sql = db();
  await sql.begin(async (tx) => {
    const f = await lockFlag(tx, id, input.expectedVersion, ['open', 'acknowledged']);
    await tx`
      UPDATE consistency_flags SET status = ${as}, resolved_by = ${s.userId}, resolved_at = now(), resolution_reason = ${input.reason},
        version = version + 1
      WHERE id = ${id}`;
    await writeAudit(tx, {
      actor: actorOf(s),
      action: as === 'resolved' ? 'flag.resolve' : 'flag.false_alarm',
      entityType: 'consistency_flag',
      entityId: id,
      patientId: f.patient_id,
      details: { code: f.code, reason: input.reason },
    });
  });
  return loadFlag(sql, id);
}

/** Pure evaluation for one patient, optionally with a record that is not linked yet (HMIS hook). Writes nothing. */
export async function evaluatePatientConsistency(sql: Db, patientId: string, extra: ConsistencyRecord | null) {
  const now = new Date();
  const all = await sql<SweepPatient[]>`
    SELECT p.id, p.given_name, p.middle_names, p.family_name, p.dob::text AS dob, p.dob_precision, p.sex, p.name_phonetic,
      (p.national_id_bidx IS NOT NULL) AS has_national_id, pr.flags
    FROM patients p LEFT JOIN patient_id_profiles pr ON pr.patient_id = p.id`;
  const ctx = await getMatchContext(sql);
  const sim = (a: string, b: string) => nameSimilarity(a, b, ctx);
  const me = all.find((p) => p.id === patientId);
  if (!me) notFound('Patient not found.');
  const near = neighbourMap(all, sim).get(patientId) ?? [];
  const headers = await loadConfirmedHeaders(sql, [patientId, ...near]);
  const clinical = await loadClinical(sql, headers.map((h) => h.id));
  const sexRows = headers.length
    ? await sql<{ id: string; raw_sex: Sex }[]>`SELECT id, raw_sex FROM source_records WHERE id = ANY(${headers.map((h) => h.id)}::uuid[])`
    : [];
  const sexOf = new Map(sexRows.map((r) => [r.id, r.raw_sex]));
  const recordsOf = (pid: string): ConsistencyRecord[] =>
    toConfirmedRecords(headers.filter((h) => h.patient_id === pid), clinical).map((r) => ({ ...r, recordedSex: sexOf.get(r.id) ?? 'unknown' }));
  const orders = await sql<{ id: string; kind: OrderKind; code: string; display: string; ordered_at: Date; status: OrderStatus; source_record_id: string }[]>`
    SELECT id, kind, code, display, ordered_at, status, source_record_id FROM orders WHERE patient_id = ${patientId}`;
  const byId = new Map(all.map((p) => [p.id, p]));
  const patientOf = (p: SweepPatient): ConsistencyPatient => ({
    id: p.id,
    displayName: displayName(p.given_name, p.middle_names, p.family_name),
    sex: p.sex,
    ageDays: ageOf(p.dob, p.dob_precision, now).ageDays,
    hasNationalId: p.has_national_id,
    flags: (p.flags ?? []) as ConsistencyPatient['flags'],
  });
  const own = recordsOf(patientId).filter((r) => r.id !== extra?.id);
  return checkPatientConsistency({
    patient: patientOf(me),
    records: extra ? [...own, extra] : own,
    orders: orders.map((o): ConsistencyOrder => ({ id: o.id, kind: o.kind, code: o.code, display: o.display, orderedAt: isoReq(o.ordered_at), status: o.status, sourceRecordId: o.source_record_id })),
    neighbours: near.map((nid) => ({ patient: patientOf(byId.get(nid)!), records: recordsOf(nid) })),
    now,
    nameSim: sim,
  });
}
