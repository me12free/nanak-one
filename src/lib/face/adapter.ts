import type { BiometricAdapter, BiometricKind, BiometricOutcome } from '../identity/types';
import { CALIBRATION, cosine, decide, fuse, scoreBucket, type FaceGroup, type FaceOutcome } from './compare';
import type { FaceReason } from './contracts';
import type { Analysis, AnalyseOptions } from './runtime';

export interface FaceSubject {
  template: Float32Array;
  group: FaceGroup;
  sameNameRisk: boolean;
}

export interface FaceEngine {
  available(): Promise<boolean>;
  analyse(image: Uint8Array, opts: AnalyseOptions): Promise<Analysis>;
}

export interface FaceResult {
  outcome: FaceOutcome;
  advisory: boolean;
  reason: FaceReason | null;
  scoreBucket: string;
  /** Fused probe embedding, kept only so an ID card photo can be compared with the live face moments later. */
  probe: Float32Array | null;
  goodFrames: number;
}

const none = (outcome: FaceOutcome, reason: FaceReason, advisory = false): FaceResult => ({ outcome, advisory, reason, scoreBucket: 'none', probe: null, goodFrames: 0 });

/**
 * Pure decision over analysed frames. With several frames, at least two must pass the quality gate,
 * so a single lucky frame cannot carry the decision.
 */
export function evaluateFrames(frames: Analysis[], subject: FaceSubject | null, opts: { compareWith?: Float32Array; mode?: 'live' | 'card' } = {}): FaceResult {
  if (frames.some((f) => !f.ok && f.reason === 'unavailable')) return none('unavailable', 'models_missing');
  const target = opts.compareWith ?? subject?.template;
  if (!subject || !target) return none('unavailable', 'not_enrolled');
  const good = frames.filter((f): f is Extract<Analysis, { ok: true }> => f.ok);
  const needed = frames.length >= 3 ? 2 : 1;
  if (good.length < needed) {
    const bad = frames.find((f) => !f.ok);
    const reason = bad && !bad.ok && bad.reason !== 'unavailable' ? bad.reason : 'no_face';
    return none('inconclusive', reason, subject.group === 'newborn');
  }
  const probe = fuse(good.map((g) => g.embedding));
  const score = cosine(probe, target);
  if ((opts.mode ?? 'live') === 'live' && !opts.compareWith && score >= CALIBRATION.replayCosine)
    return { outcome: 'inconclusive', advisory: subject.group === 'newborn', reason: 'replay_suspected', scoreBucket: scoreBucket(score), probe: null, goodFrames: good.length };
  const d = decide(score, subject.group, { sameNameRisk: subject.sameNameRisk });
  return { outcome: d.outcome, advisory: d.advisory, reason: d.outcome === 'inconclusive' ? 'grey_zone' : null, scoreBucket: scoreBucket(score), probe, goodFrames: good.length };
}

export class FaceAdapter implements BiometricAdapter {
  readonly kind: BiometricKind = 'face';

  constructor(
    private readonly engine: FaceEngine,
    private readonly loadSubject: (patientId: string) => Promise<FaceSubject | null>,
  ) {}

  available(): Promise<boolean> {
    return this.engine.available();
  }

  async verifyFrames(patientId: string, frames: Uint8Array[], mode: 'live' | 'card' = 'live', compareWith?: Float32Array): Promise<FaceResult> {
    if (!(await this.engine.available())) return none('unavailable', 'models_missing');
    const subject = await this.loadSubject(patientId);
    if (!subject) return none('unavailable', 'not_enrolled');
    const analyses: Analysis[] = [];
    for (const f of frames) analyses.push(await this.engine.analyse(f, { mode }));
    return evaluateFrames(analyses, subject, { compareWith, mode });
  }

  async verify(patientId: string, sample: Uint8Array): Promise<{ outcome: BiometricOutcome; vendorRef?: string }> {
    const r = await this.verifyFrames(patientId, [sample]);
    return { outcome: r.advisory ? 'inconclusive' : r.outcome, vendorRef: 'yunet-sface' };
  }
}
