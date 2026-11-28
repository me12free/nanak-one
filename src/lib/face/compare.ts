import calibrationJson from './calibration.json';

export type FaceGroup = 'newborn' | 'child' | 'adult' | 'elderly';
export type FaceOutcome = 'match' | 'no_match' | 'inconclusive' | 'unavailable';

export interface GroupThreshold {
  match: number;
  noMatch: number;
  advisory?: boolean;
}

export interface FaceCalibration {
  version: string;
  evalDate: string | null;
  detector: { scoreMin: number; nms: number; inputMaxSide: number };
  quality: { minFacePx: number; minCardFacePx: number; minDetScore: number; minSharpness: number; maxYawRatio: number };
  groups: Record<FaceGroup, GroupThreshold>;
  sameNameExtraMargin: number;
  searchMinGap: number;
  /** A live probe this close to the enrolment photo is the photo itself (or a print of it), not a person. */
  replayCosine: number;
  /** Minimum mean absolute grey-level change between consecutive frames; a still image stays below it. */
  minFrameDiff: number;
}

export const CALIBRATION: FaceCalibration = calibrationJson as FaceCalibration;

export function l2normalize(v: ArrayLike<number>): Float32Array {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  const d = Math.sqrt(n) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / d;
  return out;
}

export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || a.length === 0) throw new Error('embedding size mismatch');
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) || 1);
}

/** Averages L2-normalised embeddings and renormalises: the fused template for several frames or a flipped pair. */
export function fuse(embeddings: ArrayLike<number>[]): Float32Array {
  if (embeddings.length === 0) throw new Error('nothing to fuse');
  const sum = new Float32Array(embeddings[0].length);
  for (const e of embeddings) {
    const n = l2normalize(e);
    for (let i = 0; i < sum.length; i++) sum[i] += n[i];
  }
  return l2normalize(sum);
}

export function faceGroup(ageBand: 'neonate_lt_3m' | 'child' | 'adult' | 'elderly'): FaceGroup {
  return ageBand === 'neonate_lt_3m' ? 'newborn' : ageBand;
}

export interface Decision {
  outcome: FaceOutcome;
  /** True when the result is shown to staff but never counts (newborns). */
  advisory: boolean;
}

/**
 * Two thresholds leave a grey zone between them: a score there is reported as inconclusive
 * rather than forced into match or no-match. A patient with a similar-named neighbour needs a higher match score.
 */
export function decide(score: number, group: FaceGroup, opts: { sameNameRisk?: boolean } = {}, cal: FaceCalibration = CALIBRATION): Decision {
  const t = cal.groups[group];
  const match = t.match + (opts.sameNameRisk ? cal.sameNameExtraMargin : 0);
  const outcome: FaceOutcome = score >= match ? 'match' : score < t.noMatch ? 'no_match' : 'inconclusive';
  return { outcome, advisory: t.advisory === true };
}

export function scoreBucket(score: number): string {
  if (!Number.isFinite(score)) return 'none';
  const lo = Math.max(-0.1, Math.min(0.9, Math.floor(score * 10) / 10));
  return `${lo.toFixed(1)}-${(lo + 0.1).toFixed(1)}`;
}

export function embeddingToBytes(e: Float32Array): Buffer {
  return Buffer.from(e.buffer, e.byteOffset, e.byteLength);
}

export function bytesToEmbedding(b: Buffer | Uint8Array): Float32Array {
  const copy = Buffer.from(b);
  if (copy.length % 4 !== 0) throw new Error('bad embedding length');
  return new Float32Array(copy.buffer, copy.byteOffset, copy.length / 4).slice();
}
