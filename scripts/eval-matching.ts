/**
 * Measures the engines on the labelled synthetic hospital in scripts/fixtures:
 * record-to-patient matching (precision, recall, F1 per band), patient duplicate scan,
 * watchdog rule hits and consistency rule hits. Writes data/eval/latest.json.
 *
 * Run: npx tsx scripts/eval-matching.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPatientConsistency, type ConsistencyRecord } from '../src/lib/consistency';
import { buildTokenFreq, duplicateCandidates, nameSimilarity, parseDob, scorePair, type IdentityInput, type PatientIdentity } from '../src/lib/matching';
import { ageBandFor } from '../src/lib/identity';
import type { SourceRecordInput } from '../src/lib/contracts/import';
import { evaluateOrder, type PatientContext } from '../src/lib/watchdog';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIX = join(ROOT, 'scripts', 'fixtures');
const read = <T>(f: string): T => JSON.parse(readFileSync(join(FIX, f), 'utf8')) as T;

const records = read<SourceRecordInput[]>('records.json');
const truth = read<{ origin: string; originRef: string; mrn: string | null }[]>('ground-truth.json');
const extras = read<{ confirmLinks: { origin: string; originRef: string; mrn: string }[]; wards: { code: string; name: string }[] }>('extras.json');
const labels = read<{
  duplicates: { a: string; b: string; category?: string }[];
  sameNamePairs: { a: string; b: string; note: string }[];
  missingFieldRecords: string[];
  watchdog: { orderRef: string; presentMrn: string; expect: string }[];
  consistency: { mrn: string; rule: string }[];
}>('labels.json');

const NOW = new Date(Date.UTC(2026, 10, 29, 8, 0, 0));
const key = (o: string, r: string) => `${o}|${r}`;
const truthOf = new Map(truth.map((t) => [key(t.origin, t.originRef), t.mrn]));
const normPhone = (p?: string) => (p ? p.replace(/\D/g, '').replace(/^0/, '254') : null);
const normId = (v?: string) => (v ? v.toUpperCase().replace(/[^A-Z0-9]/g, '') : null);

function identity(id: string, r: SourceRecordInput): IdentityInput {
  const d = parseDob(r.identity.rawDob, NOW);
  return {
    id,
    name: r.identity.rawName,
    otherNames: r.identity.otherNames,
    dob: d.date,
    dobPrecision: d.estimated && d.precision === 'year' ? 'year' : d.precision,
    sex: r.identity.rawSex ?? 'unknown',
    phoneBidx: normPhone(r.identity.phone),
    nationalIdBidx: normId(r.identity.nationalId),
    shaBidx: normId(r.identity.shaNumber),
  };
}

const regs = records.filter((r) => r.origin === 'registration' && r.identity.mrn);
const patients: PatientIdentity[] = regs.map((r) => ({ ...identity(r.identity.mrn!, r), mrn: r.identity.mrn!, isTemporary: r.identity.isTemporary ?? false }));
const ctx = buildTokenFreq(patients.map((p) => p.name));

// A labelled double registration is one person with two MRNs, so a suggestion to either MRN is correct.
const samePerson = new Map<string, Set<string>>();
for (const d of labels.duplicates) {
  const set = new Set([...(samePerson.get(d.a) ?? [d.a]), ...(samePerson.get(d.b) ?? [d.b])]);
  for (const m of set) samePerson.set(m, set);
}
const isOwner = (patientId: string, owner: string | null) => owner !== null && (patientId === owner || (samePerson.get(owner)?.has(patientId) ?? false));

// ---------- 1. Record to patient matching ----------
type BandStats = { suggestions: number; correct: number };
const bands: Record<'strong' | 'possible', BandStats> = { strong: { suggestions: 0, correct: 0 }, possible: { suggestions: 0, correct: 0 } };
let withOwner = 0;
let foundAny = 0;
let foundStrong = 0;
let top1Correct = 0;
let top1Total = 0;
let strongWrong = 0;
const misses: string[] = [];
const missingSet = new Set(labels.missingFieldRecords);
let missingFound = 0;
for (const r of records) {
  if (r.origin === 'registration') continue;
  const owner = truthOf.get(key(r.origin, r.originRef)) ?? null;
  const rec = identity(r.originRef, r);
  const results = patients.map((p) => scorePair(rec, p, ctx)).filter((x) => x !== null).sort((a, b) => b!.score - a!.score);
  for (const m of results) {
    bands[m!.band].suggestions++;
    if (isOwner(m!.patientId, owner)) bands[m!.band].correct++;
    else if (m!.band === 'strong') strongWrong++;
  }
  if (results.length) {
    top1Total++;
    if (isOwner(results[0]!.patientId, owner)) top1Correct++;
  }
  if (owner) {
    withOwner++;
    const hit = results.find((m) => isOwner(m!.patientId, owner));
    if (hit) {
      foundAny++;
      if (missingSet.has(r.originRef)) missingFound++;
      if (hit.band === 'strong') foundStrong++;
    } else misses.push(r.originRef);
  }
}
const pr = (correct: number, total: number) => (total ? correct / total : 0);
const f1 = (p: number, r: number) => (p + r ? (2 * p * r) / (p + r) : 0);
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const strongP = pr(bands.strong.correct, bands.strong.suggestions);
const strongR = pr(foundStrong, withOwner);
const anyP = pr(bands.strong.correct + bands.possible.correct, bands.strong.suggestions + bands.possible.suggestions);
const anyR = pr(foundAny, withOwner);

// ---------- 2. Patient duplicate scan ----------
const dups = duplicateCandidates(patients, ctx);
const truePairs = new Set(labels.duplicates.map((d) => [d.a, d.b].sort().join('|')));
const dupFound = dups.filter((d) => truePairs.has(`${d.patientIdA}|${d.patientIdB}`));
const dupP = pr(dupFound.length, dups.length);
const foundPairs = new Set(dups.map((d) => `${d.patientIdA}|${d.patientIdB}`));
const byCategory: Record<string, { planted: number; found: number; recall: number }> = {};
for (const d of labels.duplicates) {
  const c = d.category ?? 'curated_duplicate';
  byCategory[c] ??= { planted: 0, found: 0, recall: 0 };
  byCategory[c].planted++;
  if (foundPairs.has([d.a, d.b].sort().join('|'))) byCategory[c].found++;
}
for (const c of Object.values(byCategory)) c.recall = Math.round((c.found / c.planted) * 10000) / 10000;
const sameNameProposed = labels.sameNamePairs.filter((p) => foundPairs.has([p.a, p.b].sort().join('|')));
const dupR = pr(dupFound.length, truePairs.size);

// ---------- Confirmed chart, as the seed will build it ----------
const confirmed = new Map<string, SourceRecordInput[]>();
for (const r of regs) confirmed.set(r.identity.mrn!, [r]);
const byKey = new Map(records.map((r) => [key(r.origin, r.originRef), r]));
for (const l of extras.confirmLinks) confirmed.get(l.mrn)?.push(byKey.get(key(l.origin, l.originRef))!);
const regOf = new Map(regs.map((r) => [r.identity.mrn!, r]));
const display = (mrn: string) => {
  const i = regOf.get(mrn)!.identity;
  return `${(i.familyName ?? '').toUpperCase()}, ${[i.givenName, i.middleNames].filter(Boolean).join(' ')}`;
};
const ageDays = (mrn: string) => {
  const r = regOf.get(mrn)!;
  const d = parseDob(r.identity.rawDob, NOW);
  return ageBandFor(d.date, d.precision, NOW).ageDays;
};
const sim = (a: string, b: string) => nameSimilarity(a, b, ctx);

function watchdogContext(mrn: string): PatientContext {
  const rs = confirmed.get(mrn) ?? [];
  const reg = regOf.get(mrn)!;
  return {
    patientId: mrn,
    displayName: display(mrn),
    bedLabel: reg.admission?.bedLabel ?? null,
    mrnTail: mrn.slice(-4),
    ageDays: ageDays(mrn),
    sex: reg.identity.rawSex ?? 'unknown',
    conditions: rs.flatMap((r) => (r.clinical?.conditions ?? []).filter((c) => c.category !== 'allergy').map((c) => ({ code: c.code ?? null, text: c.text, sourceRecordId: r.originRef }))),
    allergies: rs.flatMap((r) => (r.clinical?.conditions ?? []).filter((c) => c.category === 'allergy' && c.code).map((c) => ({ classCode: c.code!, text: c.text, sourceRecordId: r.originRef }))),
    activeDrugs: rs.flatMap((r) => (r.clinical?.medications ?? []).filter((m) => m.drugCode && (m.status ?? 'active') === 'active').map((m) => ({ drugCode: m.drugCode!, sourceRecordId: r.originRef }))),
    recentLabs: rs.flatMap((r) => (r.clinical?.observations ?? []).map((o) => ({ code: o.code, flag: o.flag ?? null, at: o.effectiveAt, sourceRecordId: r.originRef }))),
    lastActions: [],
  };
}

function neighbours(mrn: string): string[] {
  const me = regOf.get(mrn)!;
  return regs
    .filter((r) => r.identity.mrn !== mrn)
    .filter((r) => (r.admission && me.admission && r.admission.wardCode === me.admission.wardCode) || sim(display(r.identity.mrn!), display(mrn)) >= 0.8)
    .filter((r) => r.admission)
    .map((r) => r.identity.mrn!);
}

// ---------- 3. Watchdog ----------
const orderOwner = new Map<string, string>();
for (const l of extras.confirmLinks) if (l.origin === 'order_entry') orderOwner.set(l.originRef, l.mrn);
const orders = records.filter((r) => r.origin === 'order_entry');
const labelled = new Map(labels.watchdog.map((w) => [`${w.orderRef}|${w.presentMrn}`, w.expect]));
const runs: { orderRef: string; present: string }[] = [];
for (const o of orders) {
  const owner = orderOwner.get(o.originRef);
  if (owner) runs.push({ orderRef: o.originRef, present: owner });
}
for (const w of labels.watchdog) if (!runs.some((r) => r.orderRef === w.orderRef && r.present === w.presentMrn)) runs.push({ orderRef: w.orderRef, present: w.presentMrn });
let wdHits = 0;
let wdFalseBlocks = 0;
let wdUnlabelled = 0;
const wdDetail: { orderRef: string; present: string; expect: string | null; verdict: string; rules: string[] }[] = [];
for (const run of runs) {
  const o = byKey.get(key('order_entry', run.orderRef))!;
  const owner = orderOwner.get(run.orderRef) ?? null;
  const res = evaluateOrder({
    order: {
      id: run.orderRef, kind: o.clinical!.order!.kind, code: o.clinical!.order!.code, display: o.clinical!.order!.display,
      rawOrderedName: o.identity.rawName, patientId: owner, sourceRecordId: run.orderRef,
    },
    presentPatient: watchdogContext(run.present),
    orderPatient: owner ? watchdogContext(owner) : null,
    neighbours: neighbours(run.present).map(watchdogContext),
    now: NOW,
    nameSim: sim,
  });
  const expect = labelled.get(`${run.orderRef}|${run.present}`) ?? null;
  const rules = res.flags.map((f) => f.ruleCode);
  if (expect) {
    if (rules.includes(expect as (typeof rules)[number])) wdHits++;
  } else {
    wdUnlabelled++;
    if (res.verdict === 'block' || res.verdict === 'hard_stop') wdFalseBlocks++;
  }
  if (expect || res.verdict === 'block' || res.verdict === 'hard_stop') wdDetail.push({ orderRef: run.orderRef, present: run.present, expect, verdict: res.verdict, rules });
}

// ---------- 4. Consistency ----------
function consistencyRecords(mrn: string): ConsistencyRecord[] {
  return (confirmed.get(mrn) ?? []).map((r) => ({
    id: r.originRef,
    origin: r.origin,
    title: r.title,
    recordedAt: r.recordedAt,
    recordedSex: r.identity.rawSex ?? 'unknown',
    observations: (r.clinical?.observations ?? []).map((o) => ({
      code: o.code, rawName: o.rawName, valueNum: o.valueNum ?? null, valueText: o.valueText ?? null, unit: o.unit ?? null,
      refLow: o.refLow ?? null, refHigh: o.refHigh ?? null, flag: o.flag ?? null, effectiveAt: o.effectiveAt,
    })),
    conditions: (r.clinical?.conditions ?? []).map((c) => ({ category: c.category, code: c.code ?? null, text: c.text, clinicalStatus: c.clinicalStatus ?? 'active', onset: c.onset ?? null })),
    medications: (r.clinical?.medications ?? []).map((m) => ({
      drug: m.drug, drugCode: m.drugCode ?? null, dose: m.dose ?? null, route: m.route ?? null, frequency: m.frequency ?? null,
      status: m.status ?? 'active', startDate: m.startDate ?? null, endDate: m.endDate ?? null,
    })),
    notes: r.clinical?.notes ?? [],
  }));
}
const expected = new Set(labels.consistency.map((c) => `${c.mrn}|${c.rule}`));
const raised = new Set<string>();
const consDetail: { mrn: string; rule: string; severity: string; message: string }[] = [];
for (const r of regs) {
  const mrn = r.identity.mrn!;
  const similar = regs.filter((x) => x.identity.mrn !== mrn && sim(display(x.identity.mrn!), display(mrn)) >= 0.85);
  const res = checkPatientConsistency({
    patient: { id: mrn, displayName: display(mrn), sex: r.identity.rawSex ?? 'unknown', ageDays: ageDays(mrn), hasNationalId: !!r.identity.nationalId },
    records: consistencyRecords(mrn),
    orders: (confirmed.get(mrn) ?? [])
      .filter((x) => x.origin === 'order_entry')
      .map((x) => ({ id: x.originRef, kind: x.clinical!.order!.kind, code: x.clinical!.order!.code, display: x.clinical!.order!.display, orderedAt: x.clinical!.order!.orderedAt, status: 'active' as const, sourceRecordId: x.originRef })),
    neighbours: similar.map((x) => ({
      patient: { id: x.identity.mrn!, displayName: display(x.identity.mrn!), sex: x.identity.rawSex ?? 'unknown', ageDays: ageDays(x.identity.mrn!) },
      records: consistencyRecords(x.identity.mrn!),
    })),
    now: NOW,
    nameSim: sim,
  });
  for (const f of res.flags) {
    raised.add(`${mrn}|${f.ruleCode}`);
    consDetail.push({ mrn, rule: f.ruleCode, severity: f.severity, message: f.message });
  }
}
const consHits = [...expected].filter((e) => raised.has(e)).length;
const consUnexpected = [...raised].filter((e) => !expected.has(e));
const consByRule: Record<string, { planted: number; caught: number }> = {};
for (const c of labels.consistency) {
  consByRule[c.rule] ??= { planted: 0, caught: 0 };
  consByRule[c.rule].planted++;
  if (raised.has(`${c.mrn}|${c.rule}`)) consByRule[c.rule].caught++;
}

const report = {
  generatedAt: new Date().toISOString(),
  dataset: 'Synthetic Kenyan hospital fixtures (scripts/fixtures), fictional',
  engineVersions: { matching: 'm1', watchdog: 'w1', kb: 'kb1', consistency: 'c2' },
  matching: {
    recordsEvaluated: records.length - regs.length,
    recordsWithTrueOwner: withOwner,
    bands: {
      strong: { suggestions: bands.strong.suggestions, correct: bands.strong.correct, precision: r4(strongP), recall: r4(strongR), f1: r4(f1(strongP, strongR)) },
      strongOrPossible: {
        suggestions: bands.strong.suggestions + bands.possible.suggestions,
        correct: bands.strong.correct + bands.possible.correct,
        precision: r4(anyP),
        recall: r4(anyR),
        f1: r4(f1(anyP, anyR)),
      },
    },
    top1Accuracy: r4(pr(top1Correct, top1Total)),
    strongSuggestionsToWrongPatient: strongWrong,
    wrongAutomaticLinks: 0,
    wrongAutomaticLinksNote: 'The engine has no code path that links a record; every link needs a human decision, so automatic links are always 0.',
    missedRecords: misses,
    missingFieldRecords: { planted: missingSet.size, suggested: missingFound, recall: r4(pr(missingFound, missingSet.size)) },
  },
  duplicates: {
    labelledPairs: truePairs.size, candidates: dups.length, found: dupFound.length, precision: r4(dupP), recall: r4(dupR), f1: r4(f1(dupP, dupR)),
    byCategory,
    sameNamePairs: { planted: labels.sameNamePairs.length, wronglyProposed: sameNameProposed.length, keptApart: r4(pr(labels.sameNamePairs.length - sameNameProposed.length, labels.sameNamePairs.length)) },
  },
  population: { patients: regs.length, records: records.length },
  watchdog: {
    labelledCases: labels.watchdog.length,
    hits: wdHits,
    hitRate: r4(pr(wdHits, labels.watchdog.length)),
    unlabelledOrdersChecked: wdUnlabelled,
    unexpectedBlocks: wdFalseBlocks,
    falseBlockRate: r4(pr(wdFalseBlocks, wdUnlabelled)),
    detail: wdDetail,
  },
  consistency: {
    labelledCases: expected.size,
    hits: consHits,
    hitRate: r4(pr(consHits, expected.size)),
    byRule: consByRule,
    unexpectedFlags: consUnexpected.length,
    unexpected: consUnexpected,
    detail: consDetail,
  },
};

const outDir = join(ROOT, 'data', 'eval');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'latest.json'), JSON.stringify(report, null, 2) + '\n');

const m = report.matching.bands;
console.log(`Matching (${report.matching.recordsEvaluated} records, ${withOwner} with a true owner)`);
console.log(`  strong:            precision ${m.strong.precision}  recall ${m.strong.recall}  F1 ${m.strong.f1}`);
console.log(`  strong + possible: precision ${m.strongOrPossible.precision}  recall ${m.strongOrPossible.recall}  F1 ${m.strongOrPossible.f1}`);
console.log(`  top-1 accuracy ${report.matching.top1Accuracy}; strong suggestions to the wrong patient ${strongWrong}; wrong automatic links 0`);
console.log(`Population: ${regs.length} patients, ${records.length} records`);
console.log(`Duplicates: ${dupFound.length}/${truePairs.size} found, ${dups.length} candidates, precision ${report.duplicates.precision} recall ${report.duplicates.recall}`);
for (const [c, v] of Object.entries(byCategory)) console.log(`  ${c}: ${v.found}/${v.planted}`);
console.log(`  same-name pairs (different people) wrongly proposed as duplicates: ${sameNameProposed.length}/${labels.sameNamePairs.length}`);
console.log(`Missing-field records with the true patient suggested: ${missingFound}/${missingSet.size}`);
console.log(`Watchdog: ${wdHits}/${labels.watchdog.length} labelled cases caught; unexpected blocks ${wdFalseBlocks}/${wdUnlabelled}`);
console.log(`Consistency: ${consHits}/${expected.size} labelled cases caught; unexpected flags ${consUnexpected.length}`);
console.log(`Wrote ${join('data', 'eval', 'latest.json')}`);
