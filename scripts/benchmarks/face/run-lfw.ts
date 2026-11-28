/**
 * LFW verification benchmark (standard 10-fold, 6,000 pairs from pairs.txt) through the production face pipeline:
 * detect, quality gate, align, embed, cosine compare, and the calibrated per-group decision.
 * Usage: FACE_BENCH_DATA=/abs/dir npx tsx scripts/benchmarks/face/run-lfw.ts
 */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { analyse, MODEL_ID } from '../../../src/lib/face/runtime';
import { CALIBRATION, cosine, decide, type FaceGroup } from '../../../src/lib/face/compare';
import { dataRoot, round, writeResults } from './common';

interface Pair { fold: number; same: boolean; a: string; b: string }
interface ImageResult { embedding: Float32Array | null; reason: string; gated: boolean }

function parsePairs(file: string): Pair[] {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() !== '');
  const [folds, n] = lines[0].split(/\s+/).map(Number);
  if (folds !== 10 || n !== 300) throw new Error('unexpected pairs.txt header');
  const img = (name: string, i: string) => {
    if (!/^[A-Za-z0-9_.'-]+$/.test(name) || !/^\d{1,4}$/.test(i)) throw new Error('unexpected pairs.txt entry');
    return `${name}/${name}_${i.padStart(4, '0')}.jpg`;
  };
  const pairs: Pair[] = [];
  let k = 1;
  for (let f = 0; f < folds; f++) {
    for (let j = 0; j < n; j++, k++) {
      const [name, i1, i2] = lines[k].split('\t');
      pairs.push({ fold: f, same: true, a: img(name, i1), b: img(name, i2) });
    }
    for (let j = 0; j < n; j++, k++) {
      const [n1, i1, n2, i2] = lines[k].split('\t');
      pairs.push({ fold: f, same: false, a: img(n1, i1), b: img(n2, i2) });
    }
  }
  if (pairs.length !== 6000) throw new Error('expected 6000 pairs');
  return pairs;
}

async function analyseImage(file: string): Promise<ImageResult> {
  const bytes = readFileSync(file);
  const gated = await analyse(bytes, { mode: 'enrol' });
  if (gated.ok) return { embedding: gated.embedding, reason: 'ok', gated: true };
  if (gated.reason === 'no_face' || gated.reason === 'unavailable') return { embedding: null, reason: gated.reason, gated: false };
  const ungated = await analyse(bytes, { mode: 'enrol', gate: false });
  return { embedding: ungated.ok ? ungated.embedding : null, reason: gated.reason, gated: false };
}

function accuracyAt(scores: number[], labels: boolean[], t: number): number {
  let c = 0;
  for (let i = 0; i < scores.length; i++) if ((scores[i] >= t) === labels[i]) c++;
  return c / scores.length;
}

function bestThreshold(scores: number[], labels: boolean[]): number {
  const cands = [...new Set(scores)].sort((x, y) => x - y);
  let best = cands[0], bestAcc = -1;
  for (const t of cands) {
    const a = accuracyAt(scores, labels, t);
    if (a > bestAcc) { bestAcc = a; best = t; }
  }
  return best;
}

function tenFold(scored: { fold: number; s: number; same: boolean }[]) {
  const accs: number[] = [], ths: number[] = [];
  for (let f = 0; f < 10; f++) {
    const train = scored.filter((p) => p.fold !== f), test = scored.filter((p) => p.fold === f);
    const t = bestThreshold(train.map((p) => p.s), train.map((p) => p.same));
    ths.push(t);
    accs.push(accuracyAt(test.map((p) => p.s), test.map((p) => p.same), t));
  }
  const mean = accs.reduce((x, y) => x + y, 0) / accs.length;
  const std = Math.sqrt(accs.reduce((x, y) => x + (y - mean) ** 2, 0) / accs.length);
  return { accuracyMean: round(mean), accuracyStd: round(std), thresholdMean: round(ths.reduce((x, y) => x + y, 0) / 10) };
}

function tarAtFar(scored: { s: number; same: boolean }[], far: number) {
  const imp = scored.filter((p) => !p.same).map((p) => p.s).sort((x, y) => y - x);
  const gen = scored.filter((p) => p.same).map((p) => p.s);
  const allowed = Math.floor(far * imp.length);
  const t = allowed === 0 ? imp[0] + 1e-9 : imp[allowed - 1] + 1e-9;
  const tar = gen.filter((s) => s >= t).length / gen.length;
  const actualFar = imp.filter((s) => s >= t).length / imp.length;
  return { far, impostorPairs: imp.length, allowedFalseAccepts: allowed, threshold: round(t), tar: round(tar), actualFar: round(actualFar) };
}

function rocCurve(scored: { s: number; same: boolean }[]) {
  return [0.1, 0.05, 0.01, 0.005, 0.001].map((f) => tarAtFar(scored, f));
}

function eer(scored: { s: number; same: boolean }[]) {
  const gen = scored.filter((p) => p.same).map((p) => p.s), imp = scored.filter((p) => !p.same).map((p) => p.s);
  let best = { t: 0, diff: 2, frr: 0, far: 0 };
  for (let t = -0.2; t <= 1; t += 0.001) {
    const frr = gen.filter((s) => s < t).length / gen.length, far = imp.filter((s) => s >= t).length / imp.length;
    if (Math.abs(frr - far) < best.diff) best = { t, diff: Math.abs(frr - far), frr, far };
  }
  return { threshold: round(best.t, 3), eer: round((best.frr + best.far) / 2) };
}

function calibrated(scored: { s: number; same: boolean }[]) {
  const out: Record<string, unknown> = {};
  for (const group of ['adult', 'elderly', 'child'] as FaceGroup[]) {
    const tally = (same: boolean) => {
      const sub = scored.filter((p) => p.same === same);
      const c = { match: 0, inconclusive: 0, no_match: 0 };
      for (const p of sub) c[decide(p.s, group).outcome as 'match' | 'inconclusive' | 'no_match']++;
      return { pairs: sub.length, match: round(c.match / sub.length), inconclusive: round(c.inconclusive / sub.length), noMatch: round(c.no_match / sub.length) };
    };
    const t = CALIBRATION.groups[group];
    out[group] = { matchThreshold: t.match, noMatchThreshold: t.noMatch, genuine: tally(true), impostor: tally(false) };
  }
  return out;
}

function summarise(scored: { fold: number; s: number; same: boolean }[]) {
  return { pairs: scored.length, genuine: scored.filter((p) => p.same).length, impostor: scored.filter((p) => !p.same).length, tenFold: tenFold(scored), eer: eer(scored), roc: rocCurve(scored), calibratedDecision: calibrated(scored) };
}

async function main(): Promise<void> {
  const root = path.join(dataRoot(), 'lfw');
  const pairs = parsePairs(path.join(root, 'pairs.txt'));
  const files = [...new Set(pairs.flatMap((p) => [p.a, p.b]))];
  const results = new Map<string, ImageResult>();
  const started = Date.now();
  for (const [i, f] of files.entries()) {
    const abs = path.join(root, 'lfw', f);
    results.set(f, existsSync(abs) ? await analyseImage(abs) : { embedding: null, reason: 'missing_file', gated: false });
    if (results.get(f)!.reason === 'unavailable') throw new Error('face runtime unavailable');
    if ((i + 1) % 500 === 0) process.stdout.write(`${i + 1}/${files.length} images, ${Math.round((Date.now() - started) / 1000)} s\n`);
  }

  const reasons: Record<string, number> = {};
  for (const r of results.values()) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;

  const all = pairs.map((p) => {
    const a = results.get(p.a)!.embedding, b = results.get(p.b)!.embedding;
    return { fold: p.fold, same: p.same, s: a && b ? cosine(a, b) : -1, detected: !!a && !!b, gated: results.get(p.a)!.gated && results.get(p.b)!.gated };
  });

  const out = {
    benchmark: 'LFW verification, standard 10-fold View 2 protocol (pairs.txt)',
    images: 'LFW original (unaligned 250x250), scikit-learn figshare mirror',
    model: MODEL_ID,
    calibrationVersion: (CALIBRATION as { version: string }).version,
    pipeline: "analyse(mode 'enrol', flip TTA): YuNet detection, largest face, 5-point alignment, SFace embedding, cosine",
    runtimeSeconds: Math.round((Date.now() - started) / 1000),
    images_total: files.length,
    detector: {
      failureRate: round((reasons.no_face ?? 0) / files.length),
      qualityGatePassRate: round((reasons.ok ?? 0) / files.length),
      reasons,
    },
    allPairs_failuresScoredAsNonMatch: summarise(all),
    detectedPairsOnly: summarise(all.filter((p) => p.detected)),
    qualityGatedPairsOnly: summarise(all.filter((p) => p.gated)),
  };
  const file = writeResults('lfw.json', out);
  process.stdout.write(`${JSON.stringify({ detector: out.detector, all: out.allPairs_failuresScoredAsNonMatch.tenFold, roc: out.allPairs_failuresScoredAsNonMatch.roc }, null, 1)}\nwritten ${file}\n`);
}

main().catch((e: unknown) => {
  console.error((e as Error).message);
  process.exit(1);
});
