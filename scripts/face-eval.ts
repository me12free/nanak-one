/**
 * Face verification accuracy on synthetic faces with augmentation. Not a substitute for on-site validation.
 * Usage: npx tsx scripts/face-eval.ts [--write]   (--write stores the calibrated thresholds in src/lib/face/calibration.json)
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { analyse } from '../src/lib/face/runtime';
import { cosine, fuse, type FaceGroup, type FaceCalibration } from '../src/lib/face/compare';
import { buildIdCard } from './face-card';

const ROOT = process.cwd();
const PHOTOS = path.join(ROOT, 'scripts/fixtures/photos');
const CAL_PATH = path.join(ROOT, 'src/lib/face/calibration.json');
const NOW = Date.UTC(2026, 10, 29);
const TARGET_FMR = 0.001;

type SharpImg = ReturnType<typeof sharp>;
interface Rec { name: string; dob: string | null }
type Aug = { name: string; apply: (s: SharpImg, w: number, h: number) => SharpImg };

const AUGS: Aug[] = [
  { name: 'brighter', apply: (s) => s.modulate({ brightness: 1.25 }) },
  { name: 'darker_low_contrast', apply: (s) => s.linear(0.7, 10) },
  { name: 'rotate_+10', apply: (s) => s.rotate(10, { background: '#808080' }) },
  { name: 'rotate_-10', apply: (s) => s.rotate(-10, { background: '#808080' }) },
  { name: 'crop_scale', apply: (s, w, h) => s.extract({ left: Math.round(w * 0.06), top: Math.round(h * 0.04), width: Math.round(w * 0.88), height: Math.round(h * 0.9) }).resize(Math.round(w * 1.15)) },
  { name: 'blur_1px', apply: (s) => s.blur(1) },
  { name: 'perspective', apply: (s) => s.affine([[1, 0.08], [0.03, 0.95]], { background: '#808080' }) },
];

async function augment(bytes: Buffer, aug: Aug): Promise<Buffer> {
  const meta = await sharp(bytes).metadata();
  const out = await aug.apply(sharp(bytes), meta.width ?? 256, meta.height ?? 256).jpeg({ quality: 90 }).toBuffer();
  // Webcam frames are 640x480: probes are upscaled so the face size gate sees a bedside-sized face.
  return sharp(out).resize({ width: 560, height: 560, fit: 'inside' }).jpeg({ quality: 50 }).toBuffer();
}

function groupOf(dob: string | null): FaceGroup {
  if (!dob) return 'adult';
  const d = Date.parse(dob.length === 4 ? `${dob}-07-01` : dob.length === 7 ? `${dob}-15` : dob);
  if (Number.isNaN(d)) return 'adult';
  const days = (NOW - d) / 86_400_000;
  if (days <= 27) return 'newborn';
  const years = days / 365.25;
  return years < 18 ? 'child' : years < 65 ? 'adult' : 'elderly';
}

function loadRecords(): Map<string, Rec> {
  const raw = JSON.parse(readFileSync(path.join(ROOT, 'scripts/fixtures/records.json'), 'utf8')) as unknown;
  const list = (Array.isArray(raw) ? raw : (raw as { records: unknown[] }).records) as { identity?: { mrn?: string; rawName?: string; rawDob?: string } }[];
  const m = new Map<string, Rec>();
  for (const r of list) {
    const id = r.identity;
    if (id?.mrn && id.rawName && !m.has(id.mrn)) m.set(id.mrn, { name: id.rawName, dob: id.rawDob ?? null });
  }
  return m;
}

function familyKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z ]/g, '').replace(/mm/g, 'm').replace(/ah/g, 'a').replace(/\s+/g, ' ').trim();
}

const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(2)}%` : 'n/a');

function thresholdForFmr(impostor: number[], target: number): number {
  const s = [...impostor].sort((a, b) => b - a);
  const allowed = Math.floor(s.length * target);
  return (s[allowed] ?? -1) + 1e-4;
}

async function main() {
  const write = process.argv.includes('--write');
  const recs = loadRecords();
  const map = JSON.parse(readFileSync(path.join(PHOTOS, 'map.json'), 'utf8')) as Record<string, string>;
  const fileToMrn = new Map<string, string>();
  for (const [mrn, file] of Object.entries(map)) if (!fileToMrn.has(file) && file !== 'newborn-no-photo.jpg') fileToMrn.set(file, mrn);
  const subjects = [...fileToMrn.entries()].filter(([f]) => existsSync(path.join(PHOTOS, f)));
  console.info(`subjects: ${subjects.length}`);

  type Subj = { mrn: string; file: string; group: FaceGroup; name: string; enrol: Float32Array; enrolPlain: Float32Array; probes: { tta: Float32Array[]; plain: Float32Array[]; aug: string[] }; rejected: Record<string, number> };
  const subj: Subj[] = [];
  let enrolFail = 0;
  for (const [file, mrn] of subjects) {
    const bytes = readFileSync(path.join(PHOTOS, file));
    const e = await analyse(bytes, { mode: 'enrol', gate: false });
    const ep = await analyse(bytes, { mode: 'enrol', gate: false, tta: false });
    if (!e.ok || !ep.ok) { enrolFail++; continue; }
    const rec = recs.get(mrn);
    const s: Subj = { mrn, file, group: groupOf(rec?.dob ?? null), name: rec?.name ?? mrn, enrol: e.embedding, enrolPlain: ep.embedding, probes: { tta: [], plain: [], aug: [] }, rejected: {} };
    for (const aug of AUGS) {
      const pb = await augment(bytes, aug);
      const a = await analyse(pb, { mode: 'live' });
      if (!a.ok) { s.rejected[a.reason] = (s.rejected[a.reason] ?? 0) + 1; continue; }
      const ap = await analyse(pb, { mode: 'live', tta: false });
      s.probes.tta.push(a.embedding);
      s.probes.plain.push(ap.ok ? ap.embedding : a.embedding);
      s.probes.aug.push(aug.name);
    }
    subj.push(s);
  }

  type Variant = 'plain_single' | 'tta_single' | 'tta_3frame';
  const genuine: Record<Variant, { g: FaceGroup; s: number }[]> = { plain_single: [], tta_single: [], tta_3frame: [] };
  const impostor: Record<Variant, { g: FaceGroup; s: number; sameName: boolean }[]> = { plain_single: [], tta_single: [], tta_3frame: [] };
  const sameNamePairs: { a: string; b: string; score: number }[] = [];
  for (const s of subj) {
    s.probes.plain.forEach((p) => genuine.plain_single.push({ g: s.group, s: cosine(p, s.enrolPlain) }));
    s.probes.tta.forEach((p) => genuine.tta_single.push({ g: s.group, s: cosine(p, s.enrol) }));
    for (let i = 0; i + 3 <= s.probes.tta.length; i += 3) genuine.tta_3frame.push({ g: s.group, s: cosine(fuse(s.probes.tta.slice(i, i + 3)), s.enrol) });
  }
  for (const a of subj) {
    if (a.probes.tta.length < 3) continue;
    const fused = fuse(a.probes.tta.slice(0, 3));
    for (const b of subj) {
      if (a === b) continue;
      const sameName = familyKey(a.name) === familyKey(b.name);
      impostor.plain_single.push({ g: a.group, s: cosine(a.probes.plain[0], b.enrolPlain), sameName });
      impostor.tta_single.push({ g: a.group, s: cosine(a.probes.tta[0], b.enrol), sameName });
      const sc = cosine(fused, b.enrol);
      impostor.tta_3frame.push({ g: a.group, s: sc, sameName });
      if (sameName && a.mrn < b.mrn) sameNamePairs.push({ a: a.mrn, b: b.mrn, score: sc });
    }
  }

  const cal = JSON.parse(readFileSync(CAL_PATH, 'utf8')) as FaceCalibration & Record<string, unknown>;
  const lines: string[] = [];
  const out = (l = '') => { lines.push(l); console.info(l); };
  out(`Subjects: ${subj.length} synthetic faces (enrolment failures: ${enrolFail}); augmentations per subject: ${AUGS.length} (each also re-encoded at JPEG quality 50).`);
  const rejectTotals: Record<string, number> = {};
  for (const s of subj) for (const [k, v] of Object.entries(s.rejected)) rejectTotals[k] = (rejectTotals[k] ?? 0) + v;
  out(`Probes rejected by the quality gate (would be "try again"): ${JSON.stringify(rejectTotals)} of ${subj.length * AUGS.length}.`);
  out();
  out('| Variant | Genuine pairs | Impostor pairs | Threshold at FMR <= 0.1% | FNMR at that threshold | EER-ish: FNMR at 0.42 / FMR at 0.42 |');
  out('|---|---|---|---|---|---|');
  for (const v of ['plain_single', 'tta_single', 'tta_3frame'] as Variant[]) {
    const imp = impostor[v].map((x) => x.s), gen = genuine[v].map((x) => x.s);
    const t = thresholdForFmr(imp, TARGET_FMR);
    out(`| ${v} | ${gen.length} | ${imp.length} | ${t.toFixed(3)} | ${pct(gen.filter((x) => x < t).length, gen.length)} | ${pct(gen.filter((x) => x < 0.42).length, gen.length)} / ${pct(imp.filter((x) => x >= 0.42).length, imp.length)} |`);
  }
  out();

  const v: Variant = 'tta_3frame';
  const allImp = impostor[v].map((x) => x.s);
  const tGlobal = thresholdForFmr(allImp, TARGET_FMR);
  const groups: FaceGroup[] = ['adult', 'elderly', 'child', 'newborn'];
  out('Chosen thresholds (variant tta_3frame, the production path):');
  out('| Group | Genuine | Impostor | match >= | no_match < | FMR | FNMR (not match) | Genuine rejected as no_match |');
  out('|---|---|---|---|---|---|---|---|');
  const strictBump: Record<FaceGroup, number> = { adult: 0, elderly: 0.03, child: 0.03, newborn: 0.03 };
  for (const g of groups) {
    const imp = impostor[v].filter((x) => x.g === g).map((x) => x.s);
    const gen = genuine[v].filter((x) => x.g === g).map((x) => x.s);
    const tGroup = imp.length >= 1000 ? thresholdForFmr(imp, TARGET_FMR) : tGlobal;
    const match = Math.round(Math.max(tGlobal, tGroup) * 1000) / 1000 + strictBump[g];
    const noMatch = Math.round(Math.min(match - 0.08, 0.3) * 1000) / 1000;
    cal.groups[g] = { ...cal.groups[g], match: Number(match.toFixed(3)), noMatch: Number(noMatch.toFixed(3)) };
    const fm = imp.filter((x) => x >= match).length, fn = gen.filter((x) => x < match).length, hard = gen.filter((x) => x < noMatch).length;
    out(`| ${g} | ${gen.length} | ${imp.length} | ${match.toFixed(3)} | ${noMatch.toFixed(3)} | ${pct(fm, imp.length)} | ${pct(fn, gen.length)} | ${pct(hard, gen.length)} |`);
  }
  out();
  const sn = impostor[v].filter((x) => x.sameName).map((x) => x.s).sort((a, b) => b - a);
  const adultMatch = cal.groups.adult.match;
  out(`Same-name impostor pairs (different people, similar names): ${sameNamePairs.length} pairs; max score ${sn[0]?.toFixed(3) ?? 'n/a'}; any at or above adult match + same-name margin (${(adultMatch + cal.sameNameExtraMargin).toFixed(3)}): ${sn.filter((x) => x >= adultMatch + cal.sameNameExtraMargin).length}.`);
  out('| Pair | Score |');
  out('|---|---|');
  for (const p of sameNamePairs.sort((a, b) => b.score - a.score).slice(0, 12)) out(`| ${p.a} / ${p.b} | ${p.score.toFixed(3)} |`);
  out();

  const cards: { label: string; s: number | string }[] = [];
  const bySubj = new Map(subj.map((s) => [s.mrn, s]));
  const cardMrns = ['DEMO-000233', 'DEMO-000417'].filter((m) => bySubj.has(m));
  for (const m of cardMrns) {
    const card = await buildIdCard(m, path.join(PHOTOS, map[m]));
    const a = await analyse(card, { mode: 'card' });
    for (const other of cardMrns) {
      const label = `card ${m} vs photo on file ${other} (${m === other ? 'genuine' : 'impostor'})`;
      cards.push({ label, s: a.ok ? cosine(a.embedding, bySubj.get(other)!.enrol) : `rejected: ${a.reason}` });
    }
  }
  out('ID card face (synthetic specimen card, photographed flat):');
  for (const c of cards) out(`- ${c.label}: ${typeof c.s === 'number' ? c.s.toFixed(3) : c.s}`);

  if (write) {
    cal.version = `fc1-${new Date().toISOString().slice(0, 10)}`;
    cal.evalDate = new Date().toISOString();
    cal.evalNote = `Calibrated by scripts/face-eval.ts on ${subj.length} synthetic faces with augmentation, target FMR <= 0.1%. Synthetic faces only; not a substitute for on-site validation.`;
    writeFileSync(CAL_PATH, `${JSON.stringify(cal, null, 2)}\n`);
    console.info(`wrote ${CAL_PATH}`);
  }
  writeFileSync(path.join(ROOT, 'test-results/face-eval.txt'), `${lines.join('\n')}\n`);
}

main().catch((e) => { console.error(e); process.exit(1); });
