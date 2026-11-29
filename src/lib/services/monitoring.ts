import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { DobPrecision } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db } from '@/lib/db/client';
import type { Db } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { assertCan } from '@/lib/rbac/guard';
import { ageOf } from './_shared';
import { readEval } from './impact';
import {
  HANDOFF_IDS,
  ageGroupOf,
  classify,
  eatParts,
  describeFilters,
  filtersToQuery,
  type AgeGroup,
  type HandoffId,
  type Issue,
  type MonitoringFilters,
  type PatientFacts,
  type PatientSource,
  type RawEvent,
  type Visit,
} from '@/lib/monitoring/model';
import { aggregate, applyFilters, filterIssues, type Aggregates, type JourneyRow } from '@/lib/monitoring/aggregate';
import type { CsvInput } from '@/lib/monitoring/csv';
import { generateInsights, type InsightMetric, type Insights } from '@/lib/ai/insights';

export interface NamePairRow {
  kind: string;
  count: number;
}

export interface TopPair {
  a: string;
  b: string;
  kind: string;
  events: number;
}

export interface Benchmarks {
  matcherEval: Awaited<ReturnType<typeof readEval>>;
  plantedByHandoff: {
    label: string;
    handoff: HandoffId;
    planted: number;
    caught: number;
  }[];
  record: {
    dataset: string;
    variant: string;
    band: string;
    precision: number | null;
    recall: number | null;
    f1: number | null;
    pairs: number | null;
  }[];
  face: { name: string; value: string }[];
}

export interface BeforeAfter {
  simulated: true;
  method: string;
  baseline: {
    label: string;
    days: number;
    visits: number;
    errorsAtLabOrPharmacy: number;
    reachedPatient: number;
    per1000: number;
  };
  current: {
    label: string;
    days: number;
    visits: number;
    errorsAtLabOrPharmacy: number;
    reachedPatient: number;
    per1000: number;
  };
}

export interface MonitoringView extends Aggregates {
  range: { from: string; to: string };
  filters: MonitoringFilters;
  query: string;
  generatedAt: string;
  syntheticHistory: boolean;
  departments: string[];
  namePairs: NamePairRow[];
  topPairs: TopPair[];
  journey: {
    windowFrom: string;
    windowTo: string;
    rows: JourneyRow[];
    total: number;
  };
  benchmarks: Benchmarks;
  beforeAfter: BeforeAfter | null;
}

const DAY = 86_400_000;
const EAT_OFFSET = 3 * 3600_000;

/** Midnight East Africa Time of a YYYY-MM-DD date, as a UTC instant. */
export function eatMidnight(ymd: string): Date {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) - EAT_OFFSET);
}

export function resolveRange(f: MonitoringFilters, now = new Date()): { from: string; to: string; start: Date; end: Date } {
  const today = eatParts(now).ymd;
  let to = f.to ?? today;
  let from = f.from ?? eatParts(new Date(eatMidnight(to).getTime() - 29 * DAY)).ymd;
  if (from > to) [from, to] = [to, from];
  return {
    from,
    to,
    start: eatMidnight(from),
    end: new Date(eatMidnight(to).getTime() + DAY),
  };
}

interface PatientRow {
  id: string;
  mrn: string;
  given_name: string;
  middle_names: string | null;
  family_name: string;
  name_search: string;
  dob: string | null;
  dob_precision: DobPrecision;
  is_temporary: boolean;
  created_at: Date;
}

interface Ctx {
  patients: Map<string, PatientRow>;
  admissions: Map<string, { ward: string; admittedAt: Date; dischargedAt: Date | null }[]>;
  visitsBy: Map<string, number[]>;
  ticketPoint: Map<string, { at: number; point: string }[]>;
  apptDays: Map<string, Set<string>>;
}

function factsAt(ctx: Ctx, patientId: string, at: Date): PatientFacts {
  const p = ctx.patients.get(patientId);
  const age = p ? ageOf(p.dob, p.dob_precision, at) : { ageDays: null, ageYears: null };
  const ageGroup: AgeGroup = ageGroupOf(age.ageDays ?? null, age.ageYears ?? null);
  const t = at.getTime();
  const adm = (ctx.admissions.get(patientId) ?? []).find(
    (a) => a.admittedAt.getTime() <= t + 60_000 && (!a.dischargedAt || a.dischargedAt.getTime() > t),
  );
  const ymd = eatParts(at).ymd;
  let source: PatientSource;
  if (p?.is_temporary) source = 'emergency';
  else if (ageGroup === 'newborn') source = 'newborn';
  else if (ctx.apptDays.get(patientId)?.has(ymd)) source = 'follow_up';
  else if ((ctx.visitsBy.get(patientId) ?? []).some((v) => v < t - 12 * 3600_000)) source = 'returning';
  else source = 'new';
  const tickets = ctx.ticketPoint.get(patientId) ?? [];
  const sameDay = tickets.filter((x) => eatParts(new Date(x.at)).ymd === ymd).pop();
  return {
    patientId,
    ageGroup,
    source,
    inpatient: !!adm,
    ward: adm?.ward ?? null,
    servicePoint: sameDay?.point ?? null,
  };
}

async function loadContext(sql: Db): Promise<Ctx> {
  const pats = await sql<PatientRow[]>`
    SELECT id, mrn, given_name, middle_names, family_name, name_search, dob::text AS dob, dob_precision, is_temporary, created_at FROM patients`;
  const adms = await sql<
    {
      patient_id: string;
      ward: string;
      admitted_at: Date;
      discharged_at: Date | null;
    }[]
  >`
    SELECT a.patient_id, w.name AS ward, a.admitted_at, a.discharged_at FROM admissions a JOIN wards w ON w.id = a.ward_id`;
  const tix = await sql<{ patient_id: string; created_at: Date; point: string }[]>`
    SELECT * FROM (
      SELECT DISTINCT ON (COALESCE(t.visit_id, t.id)) t.patient_id, t.created_at, COALESCE(sp.name, t.service_point) AS point
      FROM queue_tickets t LEFT JOIN service_points sp ON sp.code = t.service_point
      ORDER BY COALESCE(t.visit_id, t.id), t.created_at) first_ticket
    ORDER BY created_at`;
  const appts = await sql<{ patient_id: string; appt_date: string }[]>`SELECT patient_id, appt_date::text AS appt_date FROM appointments`;
  const ctx: Ctx = {
    patients: new Map(pats.map((p) => [p.id, p])),
    admissions: new Map(),
    visitsBy: new Map(),
    ticketPoint: new Map(),
    apptDays: new Map(),
  };
  const push = <V>(m: Map<string, V[]>, k: string, v: V) => m.set(k, [...(m.get(k) ?? []), v]);
  for (const a of adms) {
    push(ctx.admissions, a.patient_id, {
      ward: a.ward,
      admittedAt: a.admitted_at,
      dischargedAt: a.discharged_at,
    });
    push(ctx.visitsBy, a.patient_id, a.admitted_at.getTime());
  }
  for (const t of tix) {
    push(ctx.ticketPoint, t.patient_id, {
      at: t.created_at.getTime(),
      point: t.point,
    });
    push(ctx.visitsBy, t.patient_id, t.created_at.getTime());
  }
  for (const a of appts) ctx.apptDays.set(a.patient_id, (ctx.apptDays.get(a.patient_id) ?? new Set()).add(a.appt_date));
  return ctx;
}

async function loadVisits(sql: Db, ctx: Ctx, start: Date, end: Date): Promise<Visit[]> {
  const tix = await sql<{ patient_id: string; created_at: Date; point: string }[]>`
    SELECT DISTINCT ON (COALESCE(t.visit_id, t.id)) t.patient_id, t.created_at, COALESCE(sp.name, t.service_point) AS point
    FROM queue_tickets t LEFT JOIN service_points sp ON sp.code = t.service_point
    WHERE t.created_at >= ${start} AND t.created_at < ${end}
    ORDER BY COALESCE(t.visit_id, t.id), t.created_at`;
  const adms = await sql<{ patient_id: string; admitted_at: Date; ward: string }[]>`
    SELECT a.patient_id, a.admitted_at, w.name AS ward FROM admissions a JOIN wards w ON w.id = a.ward_id
    WHERE a.admitted_at >= ${start} AND a.admitted_at < ${end}`;
  const out: Visit[] = [];
  for (const t of tix) {
    const f = factsAt(ctx, t.patient_id, t.created_at);
    out.push({
      at: t.created_at,
      setting: 'outpatient',
      department: t.point,
      ageGroup: f.ageGroup,
      source: f.source,
      patientId: t.patient_id,
    });
  }
  for (const a of adms) {
    const f = factsAt(ctx, a.patient_id, a.admitted_at);
    out.push({
      at: a.admitted_at,
      setting: 'inpatient',
      department: a.ward,
      ageGroup: f.ageGroup,
      source: f.source,
      patientId: a.patient_id,
    });
  }
  return out;
}

async function loadRawEvents(sql: Db, ctx: Ctx, start: Date, end: Date): Promise<{ events: RawEvent[]; pairs: [string, string][] }> {
  const events: RawEvent[] = [];
  const pairs: [string, string][] = [];
  const flags = await sql<
    {
      id: string;
      patient_id: string;
      created_at: Date;
      code: string;
      severity: 'high' | 'medium' | 'low';
      touchpoint: string | null;
      status: 'open' | 'acknowledged' | 'resolved' | 'false_alarm';
      resolved_at: Date | null;
      recommended_action: string | null;
      other_id: string | null;
      reviewed: boolean;
    }[]
  >`
    SELECT f.id, f.patient_id, f.created_at, f.code, f.severity, f.touchpoint, f.status, f.resolved_at, f.recommended_action,
      NULLIF(f.details->'likelyBelongsTo'->>'patientId', '') AS other_id,
      EXISTS (SELECT 1 FROM case_reviews c WHERE c.subject_type = 'consistency_flag' AND c.subject_id = f.id) AS reviewed
    FROM consistency_flags f WHERE f.created_at >= ${start} AND f.created_at < ${end}`;
  for (const f of flags) {
    if (f.other_id) pairs.push([f.patient_id, f.other_id]);
    events.push({
      kind: 'flag',
      id: f.id,
      at: f.created_at,
      code: f.code,
      severity: f.severity,
      touchpoint: f.touchpoint,
      status: f.status,
      resolvedAt: f.resolved_at,
      recommendedAction: f.recommended_action,
      otherPatient: !!f.other_id,
      caseReviewed: f.reviewed,
      ...factsAt(ctx, f.patient_id, f.created_at),
    });
  }
  const runs = await sql<
    {
      id: string;
      patient_id: string;
      created_at: Date;
      verdict: 'warn' | 'block' | 'hard_stop';
      kind: 'medication' | 'lab' | 'imaging';
      rules: string[];
      overridden_at: Date | null;
      other_id: string | null;
    }[]
  >`
    SELECT r.id, r.present_patient_id AS patient_id, r.created_at, r.verdict, o.kind, r.overridden_at,
      COALESCE(array_agg(f.rule_code) FILTER (WHERE f.rule_code IS NOT NULL), '{}') AS rules,
      (array_agg(f.evidence->>'otherPatientId') FILTER (WHERE f.evidence ? 'otherPatientId'))[1] AS other_id
    FROM watchdog_runs r JOIN orders o ON o.id = r.order_id LEFT JOIN watchdog_flags f ON f.run_id = r.id
    WHERE r.verdict <> 'pass' AND r.created_at >= ${start} AND r.created_at < ${end}
    GROUP BY r.id, o.kind`;
  for (const r of runs) {
    if (r.other_id && r.other_id !== r.patient_id) pairs.push([r.patient_id, r.other_id]);
    events.push({
      kind: 'watchdog',
      id: r.id,
      at: r.created_at,
      verdict: r.verdict,
      orderKind: r.kind,
      rules: r.rules,
      overriddenAt: r.overridden_at,
      ...factsAt(ctx, r.patient_id, r.created_at),
    });
  }
  const ver = await sql<
    {
      id: string;
      patient_id: string;
      created_at: Date;
      context: string;
      result: 'failed' | 'overridden';
      face_fail: boolean;
      after_move: boolean;
    }[]
  >`
    SELECT v.id, v.patient_id, v.created_at, v.context::text AS context, v.result,
      v.steps @> '[{"method":"biometric","outcome":"fail"}]'::jsonb AS face_fail,
      EXISTS (SELECT 1 FROM admission_moves m WHERE m.patient_id = v.patient_id AND m.moved_at <= v.created_at AND m.moved_at > v.created_at - interval '12 hours') AS after_move
    FROM verification_events v WHERE v.result IN ('failed','overridden') AND v.created_at >= ${start} AND v.created_at < ${end}`;
  for (const v of ver) {
    events.push({
      kind: 'verification',
      id: v.id,
      at: v.created_at,
      context: v.context,
      result: v.result,
      faceNoMatch: v.face_fail,
      afterMove: v.after_move,
      ...factsAt(ctx, v.patient_id, v.created_at),
    });
  }
  const faces = await sql<{ id: string; patient_id: string; created_at: Date; later_ok: boolean }[]>`
    SELECT fc.id, fc.patient_id, fc.created_at,
      EXISTS (SELECT 1 FROM verification_events v WHERE v.patient_id = fc.patient_id AND v.result = 'verified'
              AND v.created_at >= fc.created_at AND v.created_at < fc.created_at + interval '30 minutes') AS later_ok
    FROM face_checks fc WHERE fc.kind = 'live' AND fc.outcome = 'no_match' AND NOT fc.advisory
      AND fc.created_at >= ${start} AND fc.created_at < ${end}`;
  for (const f of faces)
    events.push({
      kind: 'face',
      id: f.id,
      at: f.created_at,
      laterVerified: f.later_ok,
      ...factsAt(ctx, f.patient_id, f.created_at),
    });
  const undone = await sql<
    {
      id: string;
      patient_id: string;
      at: Date;
      undone_at: Date;
      origin: string;
    }[]
  >`
    SELECT l.id, l.patient_id, COALESCE(l.decided_at, l.suggested_at) AS at, l.undone_at, sr.origin::text AS origin
    FROM record_links l JOIN source_records sr ON sr.id = l.source_record_id
    WHERE l.status = 'undone' AND COALESCE(l.decided_at, l.suggested_at) >= ${start} AND COALESCE(l.decided_at, l.suggested_at) < ${end}`;
  for (const u of undone)
    events.push({
      kind: 'link_undone',
      id: u.id,
      at: u.at,
      foundAt: u.undone_at,
      origin: u.origin,
      ...factsAt(ctx, u.patient_id, u.at),
    });
  const dups = await sql<
    {
      id: string;
      patient_a: string;
      patient_b: string;
      suggested_at: Date;
      status: 'candidate' | 'same_person' | 'different_people' | 'undone';
      decided_at: Date | null;
      features: unknown;
      reviewed: boolean;
    }[]
  >`
    SELECT d.id, d.patient_a, d.patient_b, d.suggested_at, d.status, d.decided_at, d.features,
      EXISTS (SELECT 1 FROM case_reviews c WHERE c.subject_type = 'duplicate' AND c.subject_id = d.id) AS reviewed
    FROM duplicate_candidates d WHERE d.suggested_at >= ${start} AND d.suggested_at < ${end}`;
  for (const d of dups) {
    pairs.push([d.patient_a, d.patient_b]);
    const a = ctx.patients.get(d.patient_a);
    const b = ctx.patients.get(d.patient_b);
    const newer = a && b && b.created_at > a.created_at ? b : (a ?? b);
    const older = newer === a ? b : a;
    if (!newer) continue;
    const created = newer.created_at.getTime();
    const differing = (Array.isArray(d.features) ? d.features : [])
      .filter((x): x is { key: string; outcome: string } => !!x && typeof x === 'object' && typeof (x as { key?: unknown }).key === 'string')
      .filter((x) => (x.outcome === 'mismatch' || x.outcome === 'partial' || x.outcome === 'conflict') && x.key !== 'name_phonetic')
      .map((x) => x.key);
    const newAge = ageOf(newer.dob, newer.dob_precision, d.suggested_at);
    const admittedSoon = (ctx.admissions.get(newer.id) ?? []).some((x) => Math.abs(x.admittedAt.getTime() - created) < DAY);
    const afterFollowUp =
      !!older &&
      [...(ctx.apptDays.get(older.id) ?? [])].some((day) => {
        const t = eatMidnight(day).getTime();
        return created >= t && created < t + 3 * DAY;
      });
    events.push({
      kind: 'duplicate',
      id: d.id,
      at: d.suggested_at,
      status: d.status,
      decidedAt: d.decided_at,
      differing,
      newborn: ageGroupOf(newAge.ageDays ?? null, newAge.ageYears ?? null) === 'newborn',
      admittedSoon,
      afterFollowUp,
      caseReviewed: d.reviewed,
      ...factsAt(ctx, newer.id, d.suggested_at),
    });
  }
  return { events, pairs };
}

const tail = (mrn: string) => `...${mrn.slice(-4)}`;

export function nameKind(a: { name_search: string; family_name: string }, b: { name_search: string; family_name: string }): string {
  if (a.name_search === b.name_search) return 'Same names (any order)';
  const ta = new Set(a.name_search.split(' '));
  const tb = b.name_search.split(' ');
  const shared = tb.filter((t) => ta.has(t)).length;
  if (shared >= Math.min(ta.size, tb.length) - 1 && shared > 0) return 'One name spelt differently';
  if (a.family_name.toLowerCase() === b.family_name.toLowerCase()) return 'Shared surname, similar first name';
  return 'Similar sounding names';
}

function namePairs(ctx: Ctx, pairs: [string, string][], allowed: Set<string>): { kinds: NamePairRow[]; top: TopPair[] } {
  const byPair = new Map<string, { a: PatientRow; b: PatientRow; n: number }>();
  for (const [x, y] of pairs) {
    if (!allowed.has(x) && !allowed.has(y)) continue;
    const a = ctx.patients.get(x < y ? x : y);
    const b = ctx.patients.get(x < y ? y : x);
    if (!a || !b || a.id === b.id) continue;
    const k = `${a.id}|${b.id}`;
    const cur = byPair.get(k);
    byPair.set(k, { a, b, n: (cur?.n ?? 0) + 1 });
  }
  const kinds = new Map<string, number>();
  const top: TopPair[] = [];
  for (const p of byPair.values()) {
    const kind = nameKind(p.a, p.b);
    kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    top.push({ a: tail(p.a.mrn), b: tail(p.b.mrn), kind, events: p.n });
  }
  return {
    kinds: [...kinds.entries()].map(([kind, count]) => ({ kind, count })).sort((x, y) => y.count - x.count),
    top: top.sort((x, y) => y.events - x.events).slice(0, 10),
  };
}

/** Which handoff a recorded touch belongs to, for the journey grid. */
export function handoffForTouch(kind: string, inpatient: boolean, newborn: boolean): HandoffId | null {
  if (kind === 'v:registration') return newborn ? 'H12' : 'H1';
  if (kind === 'ticket') return 'H2';
  if (kind === 'called' || kind === 'v:queue_call') return 'H3';
  if (kind === 'v:chart_open') return inpatient ? 'H9' : 'H4';
  if (kind === 'v:lab_sample' || kind === 'v:imaging' || kind === 'act:sample_collected' || kind === 'act:imaging_done') return 'H5';
  if (kind === 'rec:lab' || kind === 'rec:radiology') return 'H6';
  if (kind === 'rec:pharmacy') return 'H7';
  if (kind === 'v:med_admin' || kind === 'act:med_given' || kind === 'act:med_withheld') return inpatient ? 'H10' : 'H7';
  if (kind === 'admit') return 'H8';
  if (kind === 'move') return 'H11';
  if (kind === 'discharge') return 'H13';
  return null;
}

async function loadJourney(sql: Db, ctx: Ctx, issues: Issue[], end: Date): Promise<MonitoringView['journey']> {
  const to = new Date(Math.min(end.getTime(), Date.now()));
  const from = new Date(to.getTime() - DAY);
  const touches = await sql<{ patient_id: string; at: Date; k: string }[]>`
    SELECT patient_id, created_at AS at, 'ticket' AS k FROM queue_tickets WHERE created_at >= ${from} AND created_at <= ${to}
    UNION ALL SELECT patient_id, called_at, 'called' FROM queue_tickets WHERE called_at >= ${from} AND called_at <= ${to}
    UNION ALL SELECT patient_id, created_at, 'v:' || context::text FROM verification_events WHERE created_at >= ${from} AND created_at <= ${to}
    UNION ALL SELECT patient_id, performed_at, 'act:' || action FROM order_actions WHERE performed_at >= ${from} AND performed_at <= ${to}
    UNION ALL SELECT l.patient_id, l.decided_at, 'rec:' || sr.origin::text FROM record_links l JOIN source_records sr ON sr.id = l.source_record_id
      WHERE l.status = 'confirmed' AND l.method <> 'origin' AND l.decided_at >= ${from} AND l.decided_at <= ${to}
    UNION ALL SELECT patient_id, admitted_at, 'admit' FROM admissions WHERE admitted_at >= ${from} AND admitted_at <= ${to}
    UNION ALL SELECT patient_id, discharged_at, 'discharge' FROM admissions WHERE discharged_at >= ${from} AND discharged_at <= ${to}
    UNION ALL SELECT patient_id, moved_at, 'move' FROM admission_moves WHERE moved_at >= ${from} AND moved_at <= ${to}`;
  const rows = new Map<string, JourneyRow>();
  const row = (pid: string, inpatient: boolean) => {
    let r = rows.get(pid);
    if (!r) {
      const p = ctx.patients.get(pid);
      r = {
        patientId: pid,
        mrnTail: tail(p?.mrn ?? '????'),
        setting: inpatient ? 'inpatient' : 'outpatient',
        cells: Object.fromEntries(HANDOFF_IDS.map((h) => [h, 'none'])) as JourneyRow['cells'],
      };
      rows.set(pid, r);
    }
    if (inpatient) r.setting = 'inpatient';
    return r;
  };
  for (const t of touches) {
    const f = factsAt(ctx, t.patient_id, t.at);
    const h = handoffForTouch(t.k, f.inpatient || t.k === 'admit' || t.k === 'discharge', f.ageGroup === 'newborn');
    if (!h) continue;
    const r = row(t.patient_id, f.inpatient);
    if (r.cells[h] === 'none') r.cells[h] = 'ok';
  }
  const rank = { none: 0, ok: 1, warn: 2, hold: 3 } as const;
  for (const i of issues) {
    if (i.at < from || i.at > to || i.outcome === 'false_positive') continue;
    const r = row(i.patientId, i.setting === 'inpatient');
    const level = i.severity === 'high' ? 'hold' : 'warn';
    if (rank[level] > rank[r.cells[i.handoff]]) r.cells[i.handoff] = level;
  }
  const score = (r: JourneyRow) =>
    HANDOFF_IDS.reduce((s, h) => s + rank[r.cells[h]] * (r.cells[h] === 'hold' ? 10 : r.cells[h] === 'warn' ? 3 : 1), 0);
  const all = [...rows.values()].sort((a, b) => score(b) - score(a) || a.mrnTail.localeCompare(b.mrnTail));
  return {
    windowFrom: from.toISOString(),
    windowTo: to.toISOString(),
    rows: all.slice(0, 40),
    total: all.length,
  };
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

async function readJson(file: string): Promise<Json | null> {
  try {
    return obj(JSON.parse(await readFile(file, 'utf8')));
  } catch {
    return null;
  }
}

const CONSISTENCY_HANDOFF: Record<string, HandoffId> = {
  DX_RX_MISMATCH: 'H7',
  ALLERGY_DISPENSED: 'H7',
  DOSE_AGE: 'H7',
  BLOODGROUP_CONFLICT: 'H6',
  SEX_CONFLICT: 'H6',
  TIMELINE: 'H6',
  AGE_CONFLICT: 'H6',
  ORDER_WITHOUT_RESULT: 'H5',
  TRIAGE_DX_CONFLICT: 'H4',
  NOTE_SEX: 'H4',
  POLICY_VIOLATION: 'H1',
};

export async function readBenchmarks(): Promise<Benchmarks> {
  const root = process.cwd();
  const matcherEval = await readEval();
  const ev = await readJson(path.join(process.env.EVAL_DIR ?? path.join(root, 'data/eval'), 'latest.json'));
  const planted: Benchmarks['plantedByHandoff'] = [];
  if (ev) {
    const d = obj(ev.duplicates);
    const byCat = obj(d.byCategory);
    for (const [k, v] of Object.entries(byCat)) {
      const o = obj(v);
      if (num(o.planted) !== null)
        planted.push({
          label: `Duplicate registration: ${k.replace(/_/g, ' ')}`,
          handoff: 'H1',
          planted: num(o.planted)!,
          caught: num(o.found) ?? 0,
        });
    }
    const w = obj(ev.watchdog);
    for (const det of Array.isArray(w.detail) ? w.detail : []) {
      const o = obj(det);
      const rules = Array.isArray(o.rules) ? o.rules : [];
      planted.push({
        label: `Wrong-patient guard: ${String(o.expect ?? 'case')
          .toLowerCase()
          .replace(/_/g, ' ')}`,
        handoff: 'H10',
        planted: 1,
        caught: rules.includes(o.expect) ? 1 : 0,
      });
    }
    const c = obj(obj(ev.consistency).byRule);
    for (const [k, v] of Object.entries(c)) {
      const o = obj(v);
      if (num(o.planted) !== null)
        planted.push({
          label: `Consistency: ${k.toLowerCase().replace(/_/g, ' ')}`,
          handoff: CONSISTENCY_HANDOFF[k] ?? 'H4',
          planted: num(o.planted)!,
          caught: num(o.caught) ?? 0,
        });
    }
  }
  const record: Benchmarks['record'] = [];
  for (const ds of ['febrl3', 'fake_1000']) {
    const r = await readJson(path.join(root, 'data/benchmarks', ds, 'results.json'));
    for (const v of Array.isArray(obj(r?.blocked).variants) ? (obj(r?.blocked).variants as unknown[]) : []) {
      const vo = obj(v);
      for (const band of ['possibleOrStrong', 'strong'] as const) {
        const b = obj(vo[band]);
        if (num(b.truePositives) === null || (num(b.truePositives) === 0 && band === 'strong')) continue;
        record.push({
          dataset: ds === 'febrl3' ? 'FEBRL dataset 3' : 'Splink fake_1000',
          variant: String(vo.variant ?? '').replace(/_/g, ' '),
          band: band === 'strong' ? 'Strong' : 'Possible or strong',
          precision: num(b.precision),
          recall: num(b.recall),
          f1: num(b.f1),
          pairs: num(vo.trueDuplicatePairs),
        });
      }
    }
  }
  const face: Benchmarks['face'] = [];
  const lfw = await readJson(path.join(root, 'scripts/benchmarks/face/results/lfw.json'));
  if (lfw) {
    const all = obj(lfw.allPairs_failuresScoredAsNonMatch);
    const tf = obj(all.tenFold);
    const eer = obj(all.eer);
    const adult = obj(obj(all.calibratedDecision).adult);
    if (num(tf.accuracyMean) !== null)
      face.push({
        name: 'LFW, 6,000 standard pairs: 10-fold accuracy',
        value: `${(num(tf.accuracyMean)! * 100).toFixed(1)}%`,
      });
    if (num(eer.eer) !== null)
      face.push({
        name: 'LFW: equal error rate',
        value: `${(num(eer.eer)! * 100).toFixed(2)}%`,
      });
    const imp = obj(adult.impostor);
    if (num(imp.match) !== null)
      face.push({
        name: 'LFW: false matches at the adult threshold in use',
        value: `${(num(imp.match)! * 100).toFixed(1)}% of ${num(imp.pairs) ?? 0} impostor pairs`,
      });
  }
  const ff = await readJson(path.join(root, 'scripts/benchmarks/face/results/fairface.json'));
  const ffo = obj(ff?.overall);
  if (num(ffo.detectionRate) !== null)
    face.push({
      name: 'FairFace, 581 images: face found',
      value: `${(num(ffo.detectionRate)! * 100).toFixed(1)}%`,
    });
  return { matcherEval, plantedByHandoff: planted, record, face };
}

/** The baseline file is written by the synthetic history script and is never measured data. */
async function beforeAfter(agg: Aggregates, issues: Issue[], days: number): Promise<BeforeAfter | null> {
  const b = await readJson(path.join(process.cwd(), 'data/monitoring/baseline.json'));
  if (!b || b.simulated !== true) return null;
  const visits = num(b.visits) ?? 0;
  const errors = num(b.errorsAtLabOrPharmacy) ?? 0;
  const reached = num(b.reachedPatient) ?? 0;
  const late = new Set<HandoffId>(['H5', 'H6', 'H7', 'H10']);
  const cur = issues.filter((i) => i.outcome === 'confirmed' && late.has(i.handoff));
  const curReached = cur.filter((i) => !i.beforeHarm).length;
  const v = agg.totals.visits;
  return {
    simulated: true,
    method: typeof b.method === 'string' ? b.method : 'Simulated baseline',
    baseline: {
      label: `Before (SIMULATED, ${num(b.days) ?? 14} days)`,
      days: num(b.days) ?? 14,
      visits,
      errorsAtLabOrPharmacy: errors,
      reachedPatient: reached,
      per1000: visits ? Math.round((reached / visits) * 10000) / 10 : 0,
    },
    current: {
      label: `With the checks (${days} days, synthetic history)`,
      days,
      visits: v,
      errorsAtLabOrPharmacy: cur.length,
      reachedPatient: curReached,
      per1000: v ? Math.round((curReached / v) * 10000) / 10 : 0,
    },
  };
}

export async function computeMonitoring(sql: Db, f: MonitoringFilters, now = new Date()): Promise<MonitoringView> {
  const range = resolveRange(f, now);
  const ctx = await loadContext(sql);
  const allVisits = await loadVisits(sql, ctx, range.start, range.end);
  const { events, pairs } = await loadRawEvents(sql, ctx, range.start, range.end);
  const allIssues = events.map(classify).filter((i): i is Issue => i !== null);
  const departments = [...new Set([...allVisits.map((v) => v.department), ...allIssues.map((i) => i.department)])].sort();
  const visits = applyFilters(allVisits, f, range);
  const issues = filterIssues(allIssues, f, range);
  const agg = aggregate(issues, visits);
  const allowed = new Set(issues.map((i) => i.patientId));
  const np = namePairs(ctx, pairs, allowed);
  const days = Math.round((range.end.getTime() - range.start.getTime()) / DAY);
  const [hist] = await sql<{ n: boolean }[]>`SELECT EXISTS (SELECT 1 FROM patients WHERE mrn LIKE 'DEMO-H%') AS n`;
  return {
    ...agg,
    range: { from: range.from, to: range.to },
    filters: f,
    query: filtersToQuery(f),
    generatedAt: now.toISOString(),
    syntheticHistory: hist.n,
    departments,
    namePairs: np.kinds,
    topPairs: np.top,
    journey: await loadJourney(sql, ctx, issues, range.end),
    benchmarks: await readBenchmarks(),
    beforeAfter: await beforeAfter(agg, issues, days),
  };
}

export async function getMonitoring(
  s: Session,
  f: MonitoringFilters,
  opts: { audit?: 'view' | 'export'; format?: 'csv' | 'pdf' } = {},
): Promise<MonitoringView> {
  assertCan(s, 'monitoring.view');
  const sql = db();
  const view = await computeMonitoring(sql, f);
  if (opts.audit) {
    await sql.begin((tx) =>
      writeAudit(tx, {
        actor: { userId: s.userId, role: s.role, requestId: s.requestId },
        action: opts.audit === 'export' ? 'monitoring.export' : 'monitoring.view',
        entityType: 'monitoring',
        entityId: null,
        details: {
          query: view.query,
          ...(opts.format ? { format: opts.format } : {}),
        },
      }),
    );
  }
  return view;
}

export function csvInput(v: MonitoringView): CsvInput {
  return {
    ...v,
    filtersText: describeFilters(v.filters, v.range),
    beforeAfter: v.beforeAfter
      ? {
          method: v.beforeAfter.method,
          baseline: { ...v.beforeAfter.baseline },
          current: { ...v.beforeAfter.current },
        }
      : null,
  };
}

export type InsightsResult =
  | { ok: true; insights: Insights; query: string }
  | {
      ok: false;
      reason: string;
      actions: MonitoringView['actions'];
      query: string;
    };

const INSIGHT_TTL_MS = 30 * 60_000;
const g = globalThis as unknown as {
  __rrInsights?: Map<string, { at: number; insights: Insights }>;
};
const insightCache = () => (g.__rrInsights ??= new Map());

/** The last Claude summary generated for exactly this filter set, so the PDF can include it. */
export function cachedInsights(query: string): Insights | null {
  const hit = insightCache().get(query);
  if (!hit || Date.now() - hit.at > INSIGHT_TTL_MS) return null;
  return hit.insights;
}

export function insightMetrics(v: MonitoringView): InsightMetric[] {
  return v.metrics
    .filter((m) => Number.isFinite(m.value))
    .map((m) => ({
      id: m.id,
      label: m.label.slice(0, 140),
      value: m.value,
      unit: m.unit,
    }));
}

export async function runInsights(s: Session, f: MonitoringFilters): Promise<InsightsResult> {
  assertCan(s, 'monitoring.view');
  const sql = db();
  const [recent] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM audit_log WHERE actor_user_id = ${s.userId} AND action = 'monitoring.insights' AND at > now() - interval '1 hour'`;
  const view = await computeMonitoring(sql, f);
  if (recent.n >= 20)
    return {
      ok: false,
      reason: 'rate_limited',
      actions: view.actions,
      query: view.query,
    };
  const res = await generateInsights(insightMetrics(view), new Date());
  await sql.begin((tx) =>
    writeAudit(tx, {
      actor: { userId: s.userId, role: s.role, requestId: s.requestId },
      action: 'monitoring.insights',
      entityType: 'monitoring',
      entityId: null,
      details: { query: view.query, outcome: res.ok ? 'ok' : res.reason },
    }),
  );
  if (!res.ok)
    return {
      ok: false,
      reason: res.reason,
      actions: view.actions,
      query: view.query,
    };
  insightCache().set(view.query, { at: Date.now(), insights: res.value });
  return { ok: true, insights: res.value, query: view.query };
}
