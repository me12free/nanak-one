/**
 * FairFace capture benchmark: face detection rate and quality-gate pass rate per age group and race label,
 * through the production analyse() in live-capture mode. FairFace has no identity pairs, so no matching accuracy here.
 * Usage: FACE_BENCH_DATA=/abs/dir npx tsx scripts/benchmarks/face/run-fairface.ts   (after fetch-fairface.ts)
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { analyse, MODEL_ID } from '../../../src/lib/face/runtime';
import { CALIBRATION } from '../../../src/lib/face/compare';
import { AGE_GROUPS, RACES, dataRoot, round, writeResults } from './common';
import type { FairFaceItem } from './fetch-fairface';

interface Tally { n: number; detected: number; passed: number; reasons: Record<string, number> }

function empty(): Tally {
  return { n: 0, detected: 0, passed: 0, reasons: {} };
}

function report(t: Tally) {
  return { images: t.n, detectionRate: round(t.detected / t.n), qualityPassRate: round(t.passed / t.n), failureReasons: t.reasons };
}

async function main(): Promise<void> {
  const dir = path.join(dataRoot(), 'fairface');
  const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as { revision: string; config: string; items: FairFaceItem[] };
  const byAge = new Map<string, Tally>(AGE_GROUPS.map((g) => [g.label, empty()]));
  const byRace = new Map<string, Tally>(RACES.map((r) => [r, empty()]));
  const byAgeRace = new Map<string, Tally>();
  const total = empty();
  let checksumFailures = 0;
  const started = Date.now();

  for (const [i, it] of manifest.items.entries()) {
    const bytes = readFileSync(path.join(dir, 'images', `${it.idx}.jpg`));
    if (createHash('sha256').update(bytes).digest('hex') !== it.sha256) { checksumFailures++; continue; }
    const res = await analyse(bytes, { mode: 'live', tta: false });
    if (!res.ok && res.reason === 'unavailable') throw new Error('face runtime unavailable');
    const ageLabel = AGE_GROUPS.find((g) => g.bins.includes(it.age))!.label;
    const race = RACES[it.race];
    const ageRace = `${ageLabel} | ${race}`;
    if (!byAgeRace.has(ageRace)) byAgeRace.set(ageRace, empty());
    for (const t of [total, byAge.get(ageLabel)!, byRace.get(race)!, byAgeRace.get(ageRace)!]) {
      t.n++;
      if (res.ok || res.reason !== 'no_face') t.detected++;
      if (res.ok) t.passed++;
      else t.reasons[res.reason] = (t.reasons[res.reason] ?? 0) + 1;
    }
    if ((i + 1) % 100 === 0) process.stdout.write(`${i + 1}/${manifest.items.length}\n`);
  }

  const out = {
    benchmark: 'FairFace validation sample: detection and capture-quality gate by age group and race label',
    dataset: { source: 'HuggingFaceM4/FairFace (Hugging Face mirror of FairFace)', revision: manifest.revision, config: `padding ${manifest.config}`, licence: 'CC BY 4.0' },
    model: MODEL_ID,
    calibrationVersion: CALIBRATION.version,
    pipeline: "analyse(mode 'live'): YuNet detection, rejects a second large face, quality gate (size, detector score, sharpness, yaw)",
    qualityGate: CALIBRATION.quality,
    runtimeSeconds: Math.round((Date.now() - started) / 1000),
    checksumFailures,
    overall: report(total),
    byAgeGroup: Object.fromEntries([...byAge].map(([k, v]) => [k, report(v)])),
    byRace: Object.fromEntries([...byRace].map(([k, v]) => [k, report(v)])),
    byAgeGroupAndRace: Object.fromEntries([...byAgeRace].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, report(v)])),
  };
  const file = writeResults('fairface.json', out);
  process.stdout.write(`${JSON.stringify({ overall: out.overall, byAgeGroup: out.byAgeGroup, byRace: out.byRace }, null, 1)}\nwritten ${file}\n`);
}

main().catch((e: unknown) => {
  console.error((e as Error).message);
  process.exit(1);
});
