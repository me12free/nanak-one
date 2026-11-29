/**
 * Synthetic history for the monitoring page: 30 days of fictional outpatient and inpatient activity, written into the
 * same event tables the live system uses, so the monitoring service reads it exactly like live data.
 *
 * Every row is tagged as synthetic history and can be found again: patients have MRNs starting DEMO-H, source records
 * have origin_ref HIST-..., engine versions end in -hist, and jsonb details carry {"synthetic":"history"}. History stops
 * before today, so the live demo day is untouched. Rows are backdated, so they are inserted directly rather than through
 * the services (which stamp now()). The audit log is not written: it is an append-only chain of real actions.
 *
 * Idempotent: each run deletes the previous synthetic history (only rows tied to DEMO-H patients) and rebuilds it from a
 * fixed seed. Usage: npm run demo:history
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { checkEnvOrExit } from '../src/lib/env';
import { closeDb, ownerDb } from '../src/lib/db/client';
import { normalizeName } from '../src/lib/matching/normalize';

const DAYS = 30;
const DAY = 86_400_000;
const EAT = 3 * 3600_000;
const TAG = { synthetic: 'history' } as const;

let seed = 20261129;
function rnd(): number {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
const chance = (p: number) => rnd() < p;
/** Poisson-distributed count with mean m (Knuth). */
function poisson(m: number): number {
  const l = Math.exp(-m);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rnd();
  } while (p > l);
  return k - 1;
}

const MALE = [
  'John',
  'Peter',
  'James',
  'Joseph',
  'David',
  'Daniel',
  'Samuel',
  'Brian',
  'Kevin',
  'Dennis',
  'Collins',
  'Victor',
  'Moses',
  'Isaac',
  'Hassan',
  'Abdi',
  'Omar',
  'Kiprono',
  'Kibet',
  'Mwangi',
  'Ochieng',
  'Wekesa',
  'Barasa',
  'Gurdeep',
  'Harjit',
  'Ravi',
  'Amos',
  'Elijah',
  'Patrick',
  'Stephen',
];
const FEMALE = [
  'Mary',
  'Grace',
  'Faith',
  'Mercy',
  'Esther',
  'Ann',
  'Jane',
  'Lucy',
  'Joyce',
  'Agnes',
  'Caroline',
  'Purity',
  'Halima',
  'Amina',
  'Fatuma',
  'Zainab',
  'Chebet',
  'Jepchirchir',
  'Wanjiru',
  'Akinyi',
  'Atieno',
  'Nafula',
  'Simran',
  'Harpreet',
  'Priya',
  'Rose',
  'Beatrice',
  'Lilian',
  'Naomi',
  'Sharon',
];
const FAMILY = [
  'Kamau',
  'Njoroge',
  'Kariuki',
  'Odhiambo',
  'Onyango',
  'Otieno',
  'Wafula',
  'Wanyama',
  'Kiplagat',
  'Rotich',
  'Kirui',
  'Mutua',
  'Musyoka',
  'Ndungu',
  'Gitau',
  'Maina',
  'Achieng',
  'Omondi',
  'Mohamed',
  'Ahmed',
  'Hussein',
  'Ali',
  'Singh',
  'Kaur',
  'Patel',
  'Chepkoech',
  'Langat',
  'Mbugua',
  'Nyambura',
  'Kimani',
  'Wairimu',
  'Juma',
  'Owino',
  'Okoth',
  'Simiyu',
];
const SPELLING: Record<string, string> = {
  Mohamed: 'Mohammed',
  Ahmed: 'Ahmad',
  Otieno: 'Otiena',
  Njoroge: 'Njoroghe',
  Wanjiru: 'Wanjiro',
  Chebet: 'Chepet',
  Odhiambo: 'Odiambo',
  Kiprono: 'Kipruno',
  Achieng: 'Akinyi',
  Hussein: 'Husein',
  Fatuma: 'Fatma',
  Ochieng: 'Ochiengi',
  Kamau: 'Kamawu',
  Mwangi: 'Mwangy',
  Akinyi: 'Akiny',
  Amina: 'Aminah',
  Halima: 'Halimah',
  Esther: 'Ester',
  Joyce: 'Joice',
};

interface HPatient {
  id: string;
  mrn: string;
  given: string;
  middle: string | null;
  family: string;
  sex: 'male' | 'female';
  dob: string;
  temporary: boolean;
  createdAt: Date;
  partner?: HPatient;
}

const uuid = () => {
  const b = randomBytesSeeded(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};
function randomBytesSeeded(n: number): Buffer {
  const b = Buffer.alloc(n);
  for (let i = 0; i < n; i++) b[i] = Math.floor(rnd() * 256);
  return b;
}
const ymdEat = (d: Date) => new Date(d.getTime() + EAT).toISOString().slice(0, 10);
const atEat = (dayStartUtc: number, hour: number, minute: number) => new Date(dayStartUtc + hour * 3600_000 + minute * 60_000);

/** OPD hours peak in the morning; night events are rarer but exist on the wards. */
function opdHour(): number {
  const r = rnd();
  if (r < 0.45) return 8 + Math.floor(rnd() * 3);
  if (r < 0.8) return 11 + Math.floor(rnd() * 4);
  return 15 + Math.floor(rnd() * 4);
}
function wardHour(nightBias: number): number {
  if (chance(nightBias)) return pick([23, 0, 1, 2, 3, 4, 5, 6]);
  return 7 + Math.floor(rnd() * 16);
}

async function main(): Promise<void> {
  checkEnvOrExit();
  const sql = ownerDb();
  const now = new Date();
  const todayEat = ymdEat(now);
  const todayStart = Date.parse(`${todayEat}T00:00:00Z`) - EAT;
  const [{ cd }] = await sql<{ cd: string }[]>`SELECT current_date::text AS cd`;

  const users = await sql<{ id: string; role: string }[]>`SELECT id, role FROM users WHERE active ORDER BY username`;
  const by = (r: string) => users.find((u) => u.role === r)?.id ?? users[0]?.id;
  const U = {
    clerk: by('records_clerk'),
    nurse: by('nurse'),
    lab: by('lab'),
    doctor: by('doctor'),
  };
  if (!U.clerk || !U.nurse || !U.lab || !U.doctor) throw new Error('Seed users are missing; run the seed first.');
  const wards = await sql<{ id: string; name: string; code: string }[]>`SELECT id, name, code FROM wards ORDER BY code`;
  const points = await sql<{ code: string }[]>`SELECT code FROM service_points ORDER BY code`;
  const gen = points.find((p) => p.code === 'OPD-GENERAL')?.code ?? points[0]?.code;
  const mch = points.find((p) => p.code === 'OPD-MCH')?.code ?? gen;
  if (!wards.length || !gen || !mch) throw new Error('Wards and service points are missing; run the seed first.');
  const usedNo = new Map(
    (
      await sql<{ k: string; n: number }[]>`
    SELECT service_point || '|' || service_day::text AS k, max(ticket_no)::int AS n FROM queue_tickets
    WHERE patient_id NOT IN (SELECT id FROM patients WHERE mrn LIKE 'DEMO-H%') GROUP BY 1`
    ).map((r) => [r.k, r.n]),
  );
  const existing = new Set((await sql<{ n: string }[]>`SELECT name_search AS n FROM patients WHERE mrn NOT LIKE 'DEMO-H%'`).map((r) => r.n));

  await sql.begin(async (tx) => {
    const H = tx`SELECT id FROM patients WHERE mrn LIKE 'DEMO-H%'`;
    await tx`DELETE FROM watchdog_flags WHERE run_id IN (SELECT id FROM watchdog_runs WHERE present_patient_id IN (${H}))`;
    await tx`DELETE FROM order_actions WHERE patient_id IN (${H})`;
    await tx`DELETE FROM watchdog_runs WHERE present_patient_id IN (${H})`;
    await tx`DELETE FROM verification_events WHERE patient_id IN (${H})`;
    await tx`DELETE FROM orders WHERE patient_id IN (${H})`;
    await tx`DELETE FROM record_links WHERE patient_id IN (${H})`;
    await tx`DELETE FROM case_reviews WHERE subject_id IN (SELECT id FROM consistency_flags WHERE patient_id IN (${H}))
               OR subject_id IN (SELECT id FROM duplicate_candidates WHERE patient_a IN (${H}) OR patient_b IN (${H}))`;
    await tx`DELETE FROM consistency_flags WHERE patient_id IN (${H})`;
    await tx`DELETE FROM face_checks WHERE patient_id IN (${H})`;
    await tx`DELETE FROM face_templates WHERE patient_id IN (${H})`;
    await tx`DELETE FROM appointments WHERE patient_id IN (${H})`;
    await tx`DELETE FROM queue_tickets WHERE patient_id IN (${H})`;
    await tx`DELETE FROM admission_moves WHERE patient_id IN (${H})`;
    await tx`DELETE FROM discharge_summaries WHERE patient_id IN (${H})`;
    await tx`DELETE FROM admissions WHERE patient_id IN (${H})`;
    await tx`DELETE FROM patient_links WHERE patient_id IN (${H}) OR other_patient_id IN (${H})`;
    await tx`DELETE FROM duplicate_candidates WHERE patient_a IN (${H}) OR patient_b IN (${H})`;
    await tx`DELETE FROM hmis_events WHERE patient_id IN (${H})`;
    await tx`DELETE FROM summaries WHERE patient_id IN (${H})`;
    await tx`DELETE FROM wristbands WHERE patient_id IN (${H})`;
    await tx`DELETE FROM patient_photos WHERE patient_id IN (${H})`;
    await tx`DELETE FROM patient_id_profiles WHERE patient_id IN (${H})`;
    await tx`DELETE FROM patient_guardians WHERE patient_id IN (${H}) OR guardian_patient_id IN (${H})`;
    await tx`DELETE FROM break_glass_grants WHERE patient_id IN (${H})`;
    await tx`DELETE FROM source_records WHERE origin_ref LIKE 'HIST-%'`;
    await tx`DELETE FROM patients WHERE mrn LIKE 'DEMO-H%'`;

    const patients: HPatient[] = [];
    const rows = {
      patients: [] as Record<string, unknown>[],
      tickets: [] as Record<string, unknown>[],
      appts: [] as Record<string, unknown>[],
      admissions: [] as Record<string, unknown>[],
      moves: [] as Record<string, unknown>[],
      dups: [] as Record<string, unknown>[],
      flags: [] as Record<string, unknown>[],
      ver: [] as Record<string, unknown>[],
      faces: [] as Record<string, unknown>[],
      sources: [] as Record<string, unknown>[],
      links: [] as Record<string, unknown>[],
      orders: [] as Record<string, unknown>[],
      runs: [] as Record<string, unknown>[],
      wflags: [] as Record<string, unknown>[],
    };
    let mrnSeq = 0;
    let srSeq = 0;

    const birthFor = (at: Date, group: 'newborn' | 'child' | 'adolescent' | 'adult' | 'elderly') => {
      const years =
        group === 'newborn'
          ? 0
          : group === 'child'
            ? 1 + rnd() * 10
            : group === 'adolescent'
              ? 12 + rnd() * 5
              : group === 'adult'
                ? 18 + rnd() * 46
                : 65 + rnd() * 25;
      const days = group === 'newborn' ? Math.floor(rnd() * 3) : Math.floor(years * 365.25);
      return new Date(at.getTime() - days * DAY).toISOString().slice(0, 10);
    };
    const ageGroup = () => {
      const r = rnd();
      return r < 0.2 ? 'child' : r < 0.28 ? 'adolescent' : r < 0.86 ? 'adult' : 'elderly';
    };
    const nameOk = (given: string, middle: string | null, family: string) => {
      const n = normalizeName([given, middle, family].filter(Boolean).join(' ')).nameSearch;
      return !existing.has(n);
    };
    const addPatient = (p: Omit<HPatient, 'id' | 'mrn'>, mrnOverride?: string): HPatient => {
      mrnSeq++;
      const hp: HPatient = {
        ...p,
        id: uuid(),
        mrn: mrnOverride ?? `DEMO-H${String(mrnSeq).padStart(5, '0')}`,
      };
      const full = [hp.given, hp.middle, hp.family].filter(Boolean).join(' ');
      const nn = normalizeName(full);
      rows.patients.push({
        id: hp.id,
        mrn: hp.mrn,
        given_name: hp.given,
        middle_names: hp.middle,
        family_name: hp.family,
        name_search: nn.nameSearch,
        name_phonetic: nn.phonetic,
        dob: hp.dob,
        dob_precision: hp.temporary ? 'unknown' : 'day',
        sex: hp.sex,
        is_temporary: hp.temporary,
        created_at: hp.createdAt,
        updated_at: hp.createdAt,
      });
      patients.push(hp);
      return hp;
    };
    const newPerson = (at: Date, group = ageGroup()): HPatient => {
      for (;;) {
        const sex = chance(0.52) ? 'female' : 'male';
        const given = pick(sex === 'female' ? FEMALE : MALE);
        const middle = chance(0.5) ? pick(sex === 'female' ? FEMALE : MALE) : null;
        const family = pick(FAMILY);
        if (given === middle || !nameOk(given, middle, family)) continue;
        return addPatient({
          given,
          middle,
          family,
          sex,
          dob: birthFor(at, group as never),
          temporary: false,
          createdAt: new Date(at.getTime() - 5 * 60_000),
        });
      }
    };
    /** Same-name pairs: two different people with nearly the same name, the core risk the hospital described. */
    const pairs: HPatient[] = [];
    const firstDay = todayStart - DAYS * DAY;
    for (let i = 0; i < 36; i++) {
      const at = new Date(firstDay - (5 + Math.floor(rnd() * 200)) * DAY);
      const a = newPerson(at, 'adult');
      for (;;) {
        const given = SPELLING[a.given] ?? a.given;
        const family = given === a.given ? (SPELLING[a.family] ?? a.family) : a.family;
        if (!nameOk(given, a.middle, family)) {
          a.partner = undefined;
          break;
        }
        const b = addPatient({
          given,
          middle: a.middle,
          family,
          sex: a.sex,
          dob: birthFor(at, pick(['adult', 'elderly'] as const)),
          temporary: false,
          createdAt: new Date(at.getTime() + 3 * DAY),
        });
        a.partner = b;
        b.partner = a;
        pairs.push(a, b);
        break;
      }
    }
    const returning: HPatient[] = [...pairs];
    const lastVisit = new Map<string, number>();

    const flag = (
      p: HPatient,
      at: Date,
      f: {
        code: string;
        severity: 'high' | 'medium' | 'low';
        touchpoint: string;
        action: string | null;
        message: string;
        other?: HPatient | null;
        fpRate?: number;
        resolveMin?: [number, number];
      },
    ) => {
      const fp = chance(f.fpRate ?? 0.12);
      const [lo, hi] = f.resolveMin ?? [10, 240];
      const resolved = new Date(at.getTime() + (lo + rnd() * (hi - lo)) * 60_000);
      rows.flags.push({
        id: uuid(),
        patient_id: p.id,
        code: f.code,
        severity: f.severity,
        message: f.message,
        evidence: { sourceRecordIds: [], ...TAG },
        evidence_hash: randomBytes(32),
        status: fp ? 'false_alarm' : 'resolved',
        engine_version: 'c2-hist',
        created_at: at,
        resolved_by: U.doctor,
        resolved_at: resolved,
        resolution_reason: fp ? 'Checked: records belong to this patient (synthetic history)' : 'Corrected and recorded (synthetic history)',
        touchpoint: f.touchpoint,
        recommended_action: f.action,
        details: {
          ...TAG,
          likelyBelongsTo: f.other ? { patientId: f.other.id, displayName: '' } : null,
          relatedPatientIds: f.other ? [f.other.id] : [],
        },
      });
    };
    const failedCheck = (p: HPatient, at: Date, context: string, entry: string, user: string, faceFail = false) => {
      rows.ver.push({
        id: uuid(),
        patient_id: p.id,
        user_id: user,
        context,
        entry,
        plan: TAG,
        steps: [{ method: 'patient_states_name_dob', outcome: 'fail' }, ...(faceFail ? [{ method: 'biometric', outcome: 'fail' }] : [])],
        passes: 0,
        required_passes: 2,
        result: 'failed',
        created_at: at,
        valid_until: at,
      });
    };
    const sourceRecord = (p: HPatient, at: Date, origin: string, title: string) => {
      srSeq++;
      const id = uuid();
      const full = [p.given, p.middle, p.family].filter(Boolean).join(' ');
      const nn = normalizeName(full);
      rows.sources.push({
        id,
        origin,
        origin_ref: `HIST-${origin.toUpperCase()}-${String(srSeq).padStart(6, '0')}`,
        title,
        recorded_at: at,
        received_at: at,
        raw_name: full,
        name_search: nn.nameSearch,
        name_phonetic: nn.phonetic,
      });
      return id;
    };
    const guardRun = (p: HPatient, at: Date, kind: 'lab' | 'medication', other: HPatient | null, rule: string, user: string) => {
      const srId = sourceRecord(p, at, 'order_entry', kind === 'lab' ? 'Lab order' : 'Medication order');
      const orderId = uuid();
      const [code, display] =
        kind === 'lab'
          ? pick([
              ['HBA1C', 'HbA1c'],
              ['MRDT', 'Malaria RDT'],
              ['FBC', 'Full blood count'],
              ['UECS', 'Urea and electrolytes'],
            ])
          : pick([
              ['INSULIN', 'Insulin'],
              ['METFORMIN', 'Metformin'],
              ['AL', 'Artemether-lumefantrine'],
              ['AMOX', 'Amoxicillin'],
              ['CEFTRIAXONE', 'Ceftriaxone'],
            ]);
      rows.orders.push({
        id: orderId,
        source_record_id: srId,
        patient_id: p.id,
        kind,
        code,
        display,
        ordered_at: new Date(at.getTime() - 3600_000),
        status: 'completed',
      });
      const vId = uuid();
      rows.ver.push({
        id: vId,
        patient_id: p.id,
        user_id: user,
        context: kind === 'lab' ? 'lab_sample' : 'med_admin',
        entry: 'order_list',
        plan: TAG,
        steps: [
          { method: 'patient_states_name_dob', outcome: 'pass' },
          { method: 'id_document', outcome: 'pass' },
        ],
        passes: 2,
        required_passes: 2,
        result: 'verified',
        created_at: new Date(at.getTime() - 60_000),
        valid_until: new Date(at.getTime() + 600_000),
      });
      const overridden = rule !== 'PATIENT_MISMATCH' && chance(0.08);
      const runId = uuid();
      rows.runs.push({
        id: runId,
        order_id: orderId,
        present_patient_id: p.id,
        verification_event_id: vId,
        verdict: rule === 'PATIENT_MISMATCH' ? 'hard_stop' : 'block',
        kb_version: 'kb1',
        engine_version: 'w1-hist',
        context_hash: randomBytes(32),
        created_by: user,
        created_at: at,
        overridden_by: overridden ? user : null,
        override_reason: overridden ? 'Checked with the prescriber (synthetic history)' : null,
        overridden_at: overridden ? new Date(at.getTime() + 4 * 60_000) : null,
      });
      rows.wflags.push({
        id: uuid(),
        run_id: runId,
        rule_code: rule,
        severity: rule === 'PATIENT_MISMATCH' ? 'hard_stop' : 'block',
        message: 'Synthetic history',
        evidence: { ...TAG, ...(other ? { otherPatientId: other.id } : {}) },
        created_at: at,
      });
    };

    const admissionsOpen: {
      p: HPatient;
      id: string;
      ward: (typeof wards)[number];
      from: number;
      to: number;
    }[] = [];

    for (let d = DAYS; d >= 1; d--) {
      const dayStart = todayStart - d * DAY;
      const dayYmd = ymdEat(new Date(dayStart + 12 * 3600_000));
      if (dayYmd >= cd) continue;
      const dow = new Date(dayStart + EAT).getUTCDay();
      const weekend = dow === 0 || dow === 6;
      const nVisits = Math.round((weekend ? 38 : 68) + (rnd() - 0.5) * 16);
      const ticketNo: Record<string, number> = {
        [gen]: usedNo.get(`${gen}|${dayYmd}`) ?? 0,
        [mch]: usedNo.get(`${mch}|${dayYmd}`) ?? 0,
      };
      const todays: { p: HPatient; at: Date; point: string }[] = [];
      for (let v = 0; v < nVisits; v++) {
        const at = atEat(dayStart, opdHour(), Math.floor(rnd() * 60));
        const back = returning.filter((r) => (lastVisit.get(r.id) ?? 0) < dayStart - 2 * DAY && r.createdAt.getTime() < at.getTime());
        const p = back.length > 20 && chance(0.4) ? pick(back) : newPerson(at);
        if (!returning.includes(p)) returning.push(p);
        lastVisit.set(p.id, at.getTime());
        const child = p.dob > new Date(at.getTime() - 12 * 365 * DAY).toISOString().slice(0, 10);
        const point = child && chance(0.7) ? mch : gen;
        ticketNo[point] = (ticketNo[point] ?? 0) + 1;
        const tId = uuid();
        const served = chance(0.94);
        rows.tickets.push({
          id: tId,
          service_point: point,
          service_day: dayYmd,
          ticket_no: ticketNo[point],
          ticket_label: `${point === mch ? 'M' : 'A'}${String(ticketNo[point]).padStart(3, '0')}`,
          patient_id: p.id,
          status: served ? 'served' : 'no_show',
          created_by: U.clerk,
          created_at: at,
          called_by: U.nurse,
          called_at: new Date(at.getTime() + (10 + rnd() * 50) * 60_000),
          closed_by: U.nurse,
          closed_at: new Date(at.getTime() + (40 + rnd() * 90) * 60_000),
        });
        if (lastVisit.has(p.id) && chance(0.08)) {
          rows.appts.push({
            id: uuid(),
            patient_id: p.id,
            appt_date: dayYmd,
            service_point: point,
            reason: 'Review (synthetic history)',
            status: 'arrived',
            ticket_id: tId,
            created_by: U.clerk,
            created_at: new Date(at.getTime() - 14 * DAY),
            arrived_at: at,
          });
        }
        todays.push({ p, at, point });
      }

      // Outpatient handoff mix-ups the hospital described.
      for (let i = poisson(weekend ? 0.5 : 1.1); i > 0; i--) {
        const t = pick(todays);
        const at = new Date(t.at.getTime() + 15 * 60_000);
        failedCheck(t.p, at, 'queue_call', 'queue', U.nurse);
      }
      for (let i = poisson(weekend ? 0.4 : 0.8); i > 0; i--) {
        const t = pick(todays);
        failedCheck(t.p, new Date(t.at.getTime() + 2 * 60_000), 'registration', 'search', U.clerk);
      }
      for (let i = poisson(0.3); i > 0; i--) {
        const t = pick(todays);
        failedCheck(t.p, new Date(t.at.getTime() + 50 * 60_000), 'chart_open', 'search', U.doctor);
      }
      for (let i = poisson(0.25); i > 0; i--) {
        const t = pick(todays);
        flag(t.p, new Date(t.at.getTime() + 70 * 60_000), {
          code: pick(['TRIAGE_DX_CONFLICT', 'NOTE_SEX']),
          severity: 'low',
          touchpoint: pick(['triage', 'consultation']),
          action: 'warn',
          message: 'Triage and consultation records do not agree (synthetic history)',
          fpRate: 0.3,
        });
      }
      for (let i = poisson(weekend ? 1.2 : 1.9); i > 0; i--) {
        const t = pick(todays);
        const p = t.p.partner && chance(0.6) ? t.p : pick(pairs);
        const night = chance(0.6);
        const at = night ? atEat(dayStart, pick([23, 0, 1, 2, 3, 5, 6]), Math.floor(rnd() * 60)) : new Date(t.at.getTime() + 90 * 60_000);
        guardRun(p, at, 'lab', p.partner ?? null, chance(0.85) ? 'BETTER_FIT_OTHER' : 'PATIENT_MISMATCH', U.lab);
      }
      for (let i = poisson(0.3); i > 0; i--) {
        const t = pick(todays);
        failedCheck(t.p, new Date(t.at.getTime() + 100 * 60_000), 'lab_sample', 'order_list', U.lab);
      }
      for (let i = poisson(0.35); i > 0; i--) {
        const t = pick(todays);
        const other = t.p.partner ?? (chance(0.5) ? pick(pairs) : null);
        flag(t.p, new Date(t.at.getTime() + 150 * 60_000), {
          code: pick(['SEX_CONFLICT', 'TIMELINE', 'BLOODGROUP_CONFLICT', 'AGE_CONFLICT']),
          severity: 'high',
          touchpoint: 'lab',
          action: 'hold',
          message: 'A lab result does not fit this patient (synthetic history)',
          other,
          resolveMin: [20, 600],
        });
      }
      for (let i = poisson(0.18); i > 0; i--) {
        const p = pick(pairs);
        const at = atEat(dayStart, 9 + Math.floor(rnd() * 8), Math.floor(rnd() * 60));
        const srId = sourceRecord(p.partner ?? p, at, 'lab', 'Lab result');
        rows.links.push({
          id: uuid(),
          source_record_id: srId,
          patient_id: p.id,
          status: 'undone',
          score: 72,
          band: 'strong',
          features: [],
          conflicts: [],
          engine_version: 'm1-hist',
          method: 'manual',
          suggested_at: at,
          decided_by: U.clerk,
          decided_at: new Date(at.getTime() + 30 * 60_000),
          undone_by: U.doctor,
          undone_at: new Date(at.getTime() + (6 + rnd() * 40) * 3600_000),
          undo_reason: 'Result belonged to a same-name patient (synthetic history)',
        });
      }
      for (let i = poisson(0.7); i > 0; i--) {
        const t = pick(todays);
        const other = t.p.partner ?? (chance(0.6) ? pick(pairs) : null);
        const allergy = chance(0.35);
        flag(t.p, new Date(t.at.getTime() + 120 * 60_000), {
          code: allergy ? 'ALLERGY_DISPENSED' : 'DX_RX_MISMATCH',
          severity: 'high',
          touchpoint: 'pharmacy',
          action: 'hold',
          message: allergy
            ? 'Dispensed despite a recorded allergy (synthetic history)'
            : 'Prescription does not fit this patient (synthetic history)',
          other: allergy ? null : other,
          resolveMin: [5, 120],
        });
      }
      for (let i = poisson(0.35); i > 0; i--) {
        const p = pick(pairs);
        guardRun(p, atEat(dayStart, opdHour() + 1, Math.floor(rnd() * 60)), 'medication', p.partner ?? null, 'BETTER_FIT_OTHER', U.nurse);
      }

      // Duplicate files at registration (and at admission, follow-up and birth further down).
      const dup = (orig: HPatient, at: Date, variant: 'exact' | 'spelling' | 'order' | 'dob' | 'mrn', status?: string) => {
        const given = variant === 'spelling' ? (SPELLING[orig.given] ?? `${orig.given}h`) : variant === 'order' ? orig.family : orig.given;
        const family = variant === 'order' ? orig.given : orig.family;
        const dob = variant === 'dob' ? `${orig.dob.slice(0, 4)}-01-01` : orig.dob;
        const copy = addPatient({
          given,
          middle: orig.middle,
          family,
          sex: orig.sex,
          dob,
          temporary: false,
          createdAt: at,
        });
        const [a, b] = orig.id < copy.id ? [orig, copy] : [copy, orig];
        const st = status ?? (chance(0.86) ? 'same_person' : 'different_people');
        const feat = (key: string, outcome: string) => ({
          key,
          outcome,
          points: 0,
          detail: 'synthetic history',
        });
        rows.dups.push({
          id: uuid(),
          patient_a: a.id,
          patient_b: b.id,
          score: variant === 'exact' ? 100 : 78,
          band: 'strong',
          features: [
            feat('name', variant === 'spelling' || variant === 'order' ? 'partial' : 'match'),
            feat('dob', variant === 'dob' ? 'mismatch' : 'match'),
            feat('mrn', variant === 'mrn' ? 'partial' : 'missing'),
            feat('sex', 'match'),
          ],
          conflicts: [],
          engine_version: 'm1-hist',
          status: st,
          suggested_at: new Date(at.getTime() + 30 * 60_000),
          decided_by: U.clerk,
          decided_at: new Date(at.getTime() + (60 + rnd() * 1400) * 60_000),
          decision_reason: 'Reviewed (synthetic history)',
        });
        return copy;
      };
      for (let i = poisson(weekend ? 0.8 : 1.6); i > 0; i--) {
        const orig = returning.length > 10 ? pick(returning) : pick(pairs);
        dup(
          orig,
          atEat(dayStart, opdHour(), Math.floor(rnd() * 60)),
          pick(['exact', 'exact', 'spelling', 'spelling', 'order', 'dob', 'mrn'] as const),
        );
      }
      for (let i = poisson(0.15); i > 0; i--) {
        const t = pick(todays);
        flag(t.p, new Date(t.at.getTime() + 5 * 60_000), {
          code: 'POLICY_VIOLATION',
          severity: 'medium',
          touchpoint: 'registration',
          action: 'ask_identifier',
          message: 'A guardian ID was recorded for a minor (synthetic history)',
        });
      }

      // Inpatient activity.
      const nAdm = Math.round(4 + rnd() * 3);
      for (let i = 0; i < nAdm; i++) {
        const t = pick(todays);
        const ward = pick(wards);
        const from = new Date(t.at.getTime() + (2 + rnd() * 4) * 3600_000);
        const los = (1 + rnd() * 5) * DAY;
        const to = new Date(Math.min(from.getTime() + los, todayStart - 3600_000));
        if (to <= from) continue;
        if (admissionsOpen.some((a) => a.p.id === t.p.id && a.to > from.getTime())) continue;
        const id = uuid();
        rows.admissions.push({
          id,
          patient_id: t.p.id,
          ward_id: ward.id,
          bed_label: `Bed ${1 + Math.floor(rnd() * 24)}`,
          admitted_at: from,
          discharged_at: to,
          attending: null,
          primary_diagnosis: 'Synthetic history admission',
        });
        admissionsOpen.push({
          p: t.p,
          id,
          ward,
          from: from.getTime(),
          to: to.getTime(),
        });
        if (chance(0.06)) dup(t.p, new Date(from.getTime() - 20 * 60_000), pick(['spelling', 'exact'] as const));
        // Only past follow-ups: a booked one dated today or later would show in the live "Expected today" list.
        if (chance(0.25) && to.getTime() + 7 * DAY < todayStart) {
          rows.appts.push({
            id: uuid(),
            patient_id: t.p.id,
            admission_id: id,
            appt_date: ymdEat(new Date(to.getTime() + 7 * DAY)),
            service_point: gen,
            reason: 'Review after discharge (synthetic history)',
            status: 'missed',
            created_by: U.doctor,
            created_at: to,
          });
          if (chance(0.25) && to.getTime() + 7 * DAY < todayStart)
            dup(t.p, new Date(to.getTime() + 7 * DAY + 9 * 3600_000), pick(['spelling', 'dob'] as const), 'same_person');
        }
      }
      const inpatientAt = (hourBias: number) => {
        const live = admissionsOpen.filter((a) => a.from < dayStart + DAY && a.to > dayStart);
        if (!live.length) return null;
        const a = pick(live);
        const at = atEat(dayStart, wardHour(hourBias), Math.floor(rnd() * 60));
        return at.getTime() > a.from && at.getTime() < a.to ? { a, at } : null;
      };
      for (let i = poisson(0.12); i > 0; i--) {
        const x = inpatientAt(0.35);
        if (x) guardRun(x.a.p, x.at, 'medication', x.a.p.partner ?? pick(pairs), chance(0.8) ? 'BETTER_FIT_OTHER' : 'ALLERGY', U.nurse);
      }
      for (let i = poisson(0.2); i > 0; i--) {
        const x = inpatientAt(0.5);
        if (x) guardRun(x.a.p, x.at, 'lab', x.a.p.partner ?? pick(pairs), 'BETTER_FIT_OTHER', U.lab);
      }
      for (let i = poisson(0.15); i > 0; i--) {
        const x = inpatientAt(0.2);
        if (x) failedCheck(x.a.p, x.at, 'chart_open', 'ward_board', U.nurse, chance(0.4));
      }
      for (let i = poisson(0.12); i > 0; i--) {
        const x = inpatientAt(0.2);
        if (x)
          rows.faces.push({
            id: uuid(),
            patient_id: x.a.p.id,
            user_id: U.nurse,
            kind: 'live',
            outcome: 'no_match',
            advisory: false,
            score_bucket: '0.2',
            created_at: x.at,
          });
      }
      for (let i = poisson(0.05); i > 0; i--) {
        const x = inpatientAt(0.3);
        if (x) failedCheck(x.a.p, x.at, 'med_admin', 'order_list', U.nurse);
      }
      for (let i = poisson(1.6); i > 0; i--) {
        const x = inpatientAt(0.15);
        if (!x) continue;
        const toWard = pick(wards.filter((w) => w.id !== x.a.ward.id));
        rows.moves.push({
          id: uuid(),
          admission_id: x.a.id,
          patient_id: x.a.p.id,
          from_ward_id: x.a.ward.id,
          from_bed: 'Bed 7',
          to_ward_id: toWard.id,
          to_bed: `Bed ${1 + Math.floor(rnd() * 24)}`,
          reason: 'Bed move (synthetic history)',
          moved_by: U.nurse,
          moved_at: x.at,
          handover: TAG,
        });
        if (chance(0.12) && x.at.getTime() + 2 * 3600_000 < x.a.to)
          failedCheck(x.a.p, new Date(x.at.getTime() + (20 + rnd() * 90) * 60_000), chance(0.5) ? 'med_admin' : 'chart_open', 'ward_board', U.nurse);
      }
      // Births on the maternity side: "Baby of" records.
      for (let i = poisson(0.7); i > 0; i--) {
        const mother = todays.find((t) => t.p.sex === 'female' && t.p.dob < new Date(dayStart - 18 * 365 * DAY).toISOString().slice(0, 10))?.p;
        if (!mother || !nameOk('Baby of', mother.given, mother.family)) continue;
        const at = atEat(dayStart, wardHour(0.4), Math.floor(rnd() * 60));
        const baby = addPatient({
          given: 'Baby of',
          middle: mother.given,
          family: mother.family,
          sex: chance(0.5) ? 'female' : 'male',
          dob: at.toISOString().slice(0, 10),
          temporary: false,
          createdAt: at,
        });
        const pmw = wards.find((w) => w.code === 'PMW') ?? wards[0];
        const to = new Date(Math.min(at.getTime() + 2 * DAY, todayStart - 3600_000));
        if (to > at)
          rows.admissions.push({
            id: uuid(),
            patient_id: baby.id,
            ward_id: pmw.id,
            bed_label: `Cot ${1 + Math.floor(rnd() * 10)}`,
            admitted_at: at,
            discharged_at: to,
            attending: null,
            primary_diagnosis: 'Synthetic history newborn',
          });
        if (chance(0.07))
          flag(baby, new Date(at.getTime() + 26 * 3600_000), {
            code: 'POLICY_VIOLATION',
            severity: 'medium',
            touchpoint: 'registration',
            action: 'ask_identifier',
            message: '"Baby of" record not renamed after 24 hours (synthetic history)',
            fpRate: 0.05,
          });
        if (chance(0.06)) dup(baby, new Date(at.getTime() + 5 * 3600_000), 'exact');
      }
      // Unidentified emergency arrivals, later reconciled.
      if (chance(0.25)) {
        const at = atEat(dayStart, wardHour(0.4), Math.floor(rnd() * 60));
        mrnSeq++;
        addPatient(
          {
            given: 'Unknown',
            middle: null,
            family: `Alias ${String(mrnSeq).padStart(4, '0')}`,
            sex: chance(0.6) ? 'male' : 'female',
            dob: birthFor(at, 'adult'),
            temporary: true,
            createdAt: at,
          },
          `DEMO-HT${String(mrnSeq).padStart(5, '0')}`,
        );
      }
    }

    const ins = async (table: string, list: Record<string, unknown>[]) => {
      for (let i = 0; i < list.length; i += 400) {
        const chunk = list.slice(i, i + 400);
        const cols = [...new Set(chunk.flatMap((r) => Object.keys(r)))];
        const filled = chunk.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null])));
        await tx`INSERT INTO ${tx(table)} ${tx(filled as never, cols)}`;
      }
    };
    await ins('patients', rows.patients);
    await ins('source_records', rows.sources);
    await ins('queue_tickets', rows.tickets);
    await ins('admissions', rows.admissions);
    await ins('appointments', rows.appts);
    await ins('admission_moves', rows.moves);
    await ins('duplicate_candidates', rows.dups);
    await ins('consistency_flags', rows.flags);
    await ins('orders', rows.orders);
    await ins('verification_events', rows.ver);
    await ins('watchdog_runs', rows.runs);
    await ins('watchdog_flags', rows.wflags);
    await ins('face_checks', rows.faces);
    await ins('record_links', rows.links);
    console.log(
      `Synthetic history: ${rows.patients.length} patients, ${rows.tickets.length} outpatient visits, ${rows.admissions.length} admissions, ` +
        `${rows.flags.length} flags, ${rows.runs.length} guard blocks, ${rows.ver.length} identity checks, ${rows.dups.length} duplicate pairs, ` +
        `${rows.moves.length} moves, ${rows.links.length} undone links.`,
    );
  });

  // The baseline is SIMULATED: a 14-day period before the checks, with the same visit volume and lab or pharmacy error
  // rate as the history, and no holds, so every error reaches the patient unless a later audit finds it.
  const days = 14;
  const visits = Math.round((9 * 68 + 5 * 38) * (0.95 + rnd() * 0.1));
  const errors = Math.round(days * 3.1);
  const baseline = {
    simulated: true,
    generatedAt: now.toISOString(),
    days,
    visits,
    errorsAtLabOrPharmacy: errors,
    reachedPatient: Math.round(errors * 0.9),
    method:
      'SIMULATED, not measured: 14 synthetic days before the checks were switched on, with the same visit volume and the same lab, pharmacy and medication error rate as the synthetic history, no holds, and 10% of errors found later by audit.',
  };
  const dir = path.join(process.cwd(), 'data/monitoring');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'baseline.json'), JSON.stringify(baseline, null, 2) + '\n');
  console.log(`Simulated baseline written to data/monitoring/baseline.json (${visits} visits, ${errors} errors at lab or pharmacy).`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
