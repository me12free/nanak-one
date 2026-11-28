import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { DobPrecision, ImpactOutput, ImpactQuery } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { db } from '@/lib/db/client';
import { assertCan } from '@/lib/rbac/guard';
import { ageOf } from './_shared';

const TOUCHPOINT: Record<string, string> = {
  registration: 'registration',
  outpatient: 'consultation',
  ward: 'ward',
  lab: 'lab',
  pharmacy: 'pharmacy',
  radiology: 'imaging',
  order_entry: 'orders',
  medication: 'pharmacy',
  imaging: 'imaging',
};

/** Identifier groups follow the identity policy: newborn under 28 days, child under 12, adolescent 12 to 17, adult, elderly 65+. */
function idGroup(ageDays: number | null, ageYears: number | null, temporary: boolean): string {
  if (temporary) return 'unidentified';
  if (ageDays === null || ageYears === null) return 'unknown_age';
  if (ageDays < 28) return 'newborn';
  if (ageYears < 12) return 'child';
  if (ageYears < 18) return 'adolescent';
  if (ageYears >= 65) return 'elderly';
  return 'adult';
}

type Json = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const int = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});

export async function readEval(): Promise<ImpactOutput['matcherEval']> {
  const file = path.join(process.env.EVAL_DIR ?? path.join(process.cwd(), 'data/eval'), 'latest.json');
  let raw: Json;
  try {
    raw = obj(JSON.parse(await readFile(file, 'utf8')));
  } catch {
    return null;
  }
  const m = obj(raw.matching);
  const bands = obj(m.bands);
  const metrics: NonNullable<ImpactOutput['matcherEval']>['metrics'] = [];
  const push = (name: string, o: Json, note: string | null, cases: unknown = o.labelledCases ?? o.labelledPairs ?? o.suggestions) =>
    metrics.push({ name, precision: num(o.precision), recall: num(o.recall), f1: num(o.f1), hitRate: num(o.hitRate), cases: int(cases), note });
  if (bands.strongOrPossible) push('Record matching (strong or possible)', obj(bands.strongOrPossible), str(raw.dataset));
  if (bands.strong) push('Record matching (strong only)', obj(bands.strong), str(raw.dataset));
  if (raw.duplicates) push('Duplicate registrations', obj(raw.duplicates), null);
  if (raw.watchdog) push('Wrong-patient watchdog', obj(raw.watchdog), null);
  if (raw.consistency) push('Consistency checks', obj(raw.consistency), null);
  for (const b of Array.isArray(raw.benchmarks) ? raw.benchmarks : []) {
    const bo = obj(b);
    push(str(bo.name) ?? 'Public benchmark', bo, [str(bo.dataset), str(bo.licence)].filter(Boolean).join(', ') || null, bo.pairs ?? bo.records);
  }
  const planted: NonNullable<ImpactOutput['matcherEval']>['plantedCaught'] = [];
  for (const p of Array.isArray(raw.plantedCategories) ? raw.plantedCategories : []) {
    const po = obj(p);
    const category = str(po.category);
    const plantedN = int(po.planted);
    const caught = int(po.caught);
    if (category && plantedN !== null && caught !== null) planted.push({ category, planted: plantedN, caught });
  }
  const d = obj(raw.duplicates);
  const w = obj(raw.watchdog);
  const c = obj(raw.consistency);
  if (!planted.length) {
    if (int(d.labelledPairs) !== null) planted.push({ category: 'duplicate registrations', planted: int(d.labelledPairs)!, caught: int(d.found) ?? 0 });
    if (int(w.labelledCases) !== null) planted.push({ category: 'wrong-patient orders', planted: int(w.labelledCases)!, caught: int(w.hits) ?? 0 });
    if (int(c.labelledCases) !== null) planted.push({ category: 'cross-stage inconsistencies', planted: int(c.labelledCases)!, caught: int(c.hits) ?? 0 });
  }
  return {
    generatedAt: str(raw.generatedAt),
    dataset: str(raw.dataset),
    metrics,
    plantedCaught: planted,
    wrongAutomaticLinks: int(m.wrongAutomaticLinks),
  };
}

export async function getImpact(s: Session, q: ImpactQuery): Promise<ImpactOutput> {
  assertCan(s, 'impact.view');
  const sql = db();
  const from = q.from ? new Date(q.from) : null;
  const to = q.to ? new Date(q.to) : new Date();
  const inRange = (col: string) => `(${col} >= COALESCE($1::timestamptz, '-infinity') AND ${col} <= $2::timestamptz)`;
  const p = [from, to] as never[];

  const [wd] = await sql.unsafe<{ checks: number; passes: number; warnings: number; blocks: number; hard: number; overrides: number; caught: number }[]>(
    `SELECT count(*)::int AS checks,
       count(*) FILTER (WHERE verdict = 'pass')::int AS passes, count(*) FILTER (WHERE verdict = 'warn')::int AS warnings,
       count(*) FILTER (WHERE verdict = 'block')::int AS blocks, count(*) FILTER (WHERE verdict = 'hard_stop')::int AS hard,
       count(*) FILTER (WHERE overridden_at IS NOT NULL)::int AS overrides,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM watchdog_flags f WHERE f.run_id = r.id AND f.rule_code IN ('PATIENT_MISMATCH','BETTER_FIT_OTHER')))::int AS caught
     FROM watchdog_runs r WHERE ${inRange('r.created_at')}`,
    p,
  );
  const byRule = await sql.unsafe<{ rule_code: string; n: number }[]>(
    `SELECT f.rule_code, count(*)::int AS n FROM watchdog_flags f JOIN watchdog_runs r ON r.id = f.run_id
     WHERE ${inRange('r.created_at')} GROUP BY f.rule_code ORDER BY n DESC`,
    p,
  );
  const [idv] = await sql.unsafe<{ verified: number; failed: number; overridden: number; median: number | null }[]>(
    `SELECT count(*) FILTER (WHERE result = 'verified')::int AS verified, count(*) FILTER (WHERE result = 'failed')::int AS failed,
       count(*) FILTER (WHERE result = 'overridden')::int AS overridden,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY jsonb_array_length(steps)) FILTER (WHERE result = 'verified') AS median
     FROM verification_events WHERE ${inRange('created_at')}`,
    p,
  );
  const actions = await sql.unsafe<{ action: string; n: number; similar: number }[]>(
    `SELECT action, count(*)::int AS n,
       count(*) FILTER (WHERE COALESCE((details->>'similarWaiting')::int, 0) > 0)::int AS similar
     FROM audit_log WHERE ${inRange('at')} AND action = ANY($3::text[]) GROUP BY action`,
    [from, to, ['link.confirm', 'link.reject', 'link.undo', 'duplicate.same_person', 'duplicate.different_people', 'queue.call']] as never[],
  );
  const a = (k: string) => actions.find((x) => x.action === k);
  const [pending] = await sql<{ links: number; dups: number; flags_open: number }[]>`
    SELECT (SELECT count(*)::int FROM record_links l WHERE status = 'candidate'
              AND NOT EXISTS (SELECT 1 FROM record_links c WHERE c.source_record_id = l.source_record_id AND c.status = 'confirmed')) AS links,
           (SELECT count(*)::int FROM duplicate_candidates WHERE status = 'candidate') AS dups,
           (SELECT count(*)::int FROM consistency_flags WHERE status IN ('open','acknowledged')) AS flags_open`;
  const [dupRaised] = await sql.unsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM duplicate_candidates WHERE ${inRange('suggested_at')}`, p);
  const [cf] = await sql.unsafe<{ raised: number; resolved: number; false_alarm: number; median_h: number | null }[]>(
    `SELECT count(*)::int AS raised, count(*) FILTER (WHERE status = 'resolved')::int AS resolved,
       count(*) FILTER (WHERE status = 'false_alarm')::int AS false_alarm,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM resolved_at - created_at) / 3600) FILTER (WHERE resolved_at IS NOT NULL) AS median_h
     FROM consistency_flags WHERE ${inRange('created_at')}`,
    p,
  );

  const flagTouch = await sql.unsafe<{ touchpoint: string; raised: number; open: number }[]>(
    `SELECT COALESCE(sr.origin::text, 'unknown') AS touchpoint, count(*)::int AS raised,
       count(*) FILTER (WHERE f.status IN ('open','acknowledged'))::int AS open
     FROM consistency_flags f
     LEFT JOIN source_records sr ON sr.id = (f.evidence->'sourceRecordIds'->>0)::uuid
     WHERE ${inRange('f.created_at')} GROUP BY 1`,
    p,
  );
  const wdTouch = await sql.unsafe<{ touchpoint: string; raised: number }[]>(
    `SELECT o.kind::text AS touchpoint, count(*)::int AS raised FROM watchdog_flags f JOIN watchdog_runs r ON r.id = f.run_id
     JOIN orders o ON o.id = r.order_id WHERE ${inRange('r.created_at')} GROUP BY 1`,
    p,
  );
  const touch = new Map<string, { raised: number; open: number }>();
  for (const t of [...flagTouch, ...wdTouch.map((w) => ({ ...w, open: 0 }))]) {
    const key = TOUCHPOINT[t.touchpoint] ?? t.touchpoint;
    const cur = touch.get(key) ?? { raised: 0, open: 0 };
    touch.set(key, { raised: cur.raised + t.raised, open: cur.open + t.open });
  }
  const flagsByRule = await sql.unsafe<{ code: string; n: number }[]>(
    `SELECT code, count(*)::int AS n FROM consistency_flags WHERE ${inRange('created_at')} GROUP BY code ORDER BY n DESC`,
    p,
  );

  const pats = await sql<{ dob: string | null; dob_precision: DobPrecision; is_temporary: boolean; has_id: boolean; has_phone: boolean; has_photo: boolean }[]>`
    SELECT p.dob::text AS dob, p.dob_precision, p.is_temporary,
      (p.national_id_bidx IS NOT NULL OR p.sha_bidx IS NOT NULL) AS has_id,
      (p.phone_bidx IS NOT NULL OR EXISTS (SELECT 1 FROM patient_guardians g WHERE g.patient_id = p.id AND g.phone_bidx IS NOT NULL)) AS has_phone,
      EXISTS (SELECT 1 FROM patient_photos ph WHERE ph.patient_id = p.id AND ph.retired_at IS NULL) AS has_photo
    FROM patients p`;
  const groups = new Map<string, { patients: number; noNationalIdOrSha: number; noPhone: number; noDob: number; noPhoto: number }>();
  const now = new Date();
  for (const r of pats) {
    const age = ageOf(r.dob, r.dob_precision, now);
    const g = idGroup(age.ageDays, age.ageYears, r.is_temporary);
    const cur = groups.get(g) ?? { patients: 0, noNationalIdOrSha: 0, noPhone: 0, noDob: 0, noPhoto: 0 };
    cur.patients += 1;
    if (!r.has_id) cur.noNationalIdOrSha += 1;
    if (!r.has_phone) cur.noPhone += 1;
    if (!r.dob) cur.noDob += 1;
    if (!r.has_photo) cur.noPhoto += 1;
    groups.set(g, cur);
  }
  const order = ['newborn', 'child', 'adolescent', 'adult', 'elderly', 'unidentified', 'unknown_age'];

  // One "check" is a member of staff checking one patient today; it counts as first time when their first attempt passed.
  const wardChecks = await sql<{ ward_id: string; ward_name: string; checks: number; first_time: number }[]>`
    WITH firsts AS (
      SELECT DISTINCT ON (v.user_id, v.patient_id) v.patient_id, v.result
      FROM verification_events v
      WHERE v.created_at >= date_trunc('day', now())
      ORDER BY v.user_id, v.patient_id, v.created_at
    )
    SELECT w.id AS ward_id, w.name AS ward_name, count(f.patient_id)::int AS checks,
           count(f.patient_id) FILTER (WHERE f.result = 'verified')::int AS first_time
    FROM wards w
    LEFT JOIN admissions a ON a.ward_id = w.id AND a.discharged_at IS NULL
    LEFT JOIN firsts f ON f.patient_id = a.patient_id
    GROUP BY w.id, w.name ORDER BY w.name`;

  return {
    from: from?.toISOString() ?? null,
    to: to.toISOString(),
    watchdog: {
      checks: wd.checks,
      passes: wd.passes,
      warnings: wd.warnings,
      blocks: wd.blocks,
      hardStops: wd.hard,
      overrides: wd.overrides,
      wrongPatientCaught: wd.caught,
      byRule: byRule.map((r) => ({ ruleCode: r.rule_code, count: r.n })),
    },
    identity: { verified: idv.verified, failed: idv.failed, overridden: idv.overridden, medianStepsToVerify: idv.median === null ? null : Number(idv.median) },
    wardChecksToday: wardChecks.map((w) => ({
      wardId: w.ward_id,
      wardName: w.ward_name,
      checks: w.checks,
      firstTime: w.first_time,
      firstTimeCheckRate: w.checks > 0 ? Math.round((w.first_time / w.checks) * 1000) / 1000 : null,
    })),
    links: { confirmed: a('link.confirm')?.n ?? 0, rejected: a('link.reject')?.n ?? 0, undone: a('link.undo')?.n ?? 0, pending: pending.links },
    duplicates: {
      flagged: dupRaised.n,
      samePerson: a('duplicate.same_person')?.n ?? 0,
      differentPeople: a('duplicate.different_people')?.n ?? 0,
      pending: pending.dups,
    },
    consistency: {
      raised: cf.raised,
      open: pending.flags_open,
      resolved: cf.resolved,
      falseAlarm: cf.false_alarm,
      medianHoursToResolution: cf.median_h === null ? null : Math.round(Number(cf.median_h) * 10) / 10,
    },
    queue: { calls: a('queue.call')?.n ?? 0, callsWithSimilarNames: a('queue.call')?.similar ?? 0 },
    dataQuality: {
      missingIdentifiers: [...groups.entries()]
        .sort((x, y) => order.indexOf(x[0]) - order.indexOf(y[0]))
        .map(([group, v]) => ({ group, ...v })),
      flagsByTouchpoint: [...touch.entries()].map(([touchpoint, v]) => ({ touchpoint, ...v })).sort((x, y) => y.raised - x.raised),
      flagsByRule: flagsByRule.map((r) => ({ ruleCode: r.code, count: r.n })),
    },
    matcherEval: await readEval(),
  };
}
