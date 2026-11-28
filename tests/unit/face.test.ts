import { describe, expect, it } from 'vitest';
import { CALIBRATION, cosine, decide, fuse, l2normalize, scoreBucket, bytesToEmbedding, embeddingToBytes, faceGroup } from '@/lib/face/compare';
import { evaluateFrames, FaceAdapter, type FaceSubject } from '@/lib/face/adapter';
import { similarityTransform, SFACE_REF, yawRatio, sharpness, flipHorizontal } from '@/lib/face/align';
import type { Analysis } from '@/lib/face/runtime';
import { evaluateVerification, idPlan } from '@/lib/identity';
import type { IdProfile } from '@/lib/identity';

function vec(seed: number, n = 128): Float32Array {
  const v = new Float32Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) {
    x = (x * 16807) % 2147483647;
    v[i] = (x / 2147483647) - 0.5;
  }
  return l2normalize(v);
}

function mix(a: Float32Array, b: Float32Array, t: number): Float32Array {
  return l2normalize(a.map((x, i) => x * (1 - t) + b[i] * t));
}

const ok = (embedding: Float32Array): Analysis => ({ ok: true, embedding, detScore: 0.95, facePx: 200, sharpness: 500, yaw: 0.05 });
const bad = (reason: 'no_face' | 'blurry' | 'several_faces'): Analysis => ({ ok: false, reason });

describe('compare', () => {
  it('cosine of identical and opposite vectors', () => {
    const a = vec(1);
    expect(cosine(a, a)).toBeCloseTo(1, 5);
    expect(cosine(a, a.map((x) => -x))).toBeCloseTo(-1, 5);
    expect(() => cosine(a, new Float32Array(3))).toThrow();
  });
  it('fuse returns a unit vector between its inputs', () => {
    const f = fuse([vec(1), vec(2)]);
    expect(Math.hypot(...f)).toBeCloseTo(1, 5);
    expect(cosine(f, vec(1))).toBeGreaterThan(cosine(vec(1), vec(2)));
  });
  it('embedding bytes round-trip', () => {
    const a = vec(7);
    expect(Array.from(bytesToEmbedding(embeddingToBytes(a)))).toEqual(Array.from(a));
  });
  it('score buckets are coarse', () => {
    expect(scoreBucket(0.634)).toBe('0.6-0.7');
    expect(scoreBucket(Number.NaN)).toBe('none');
  });
});

describe('thresholds per age group', () => {
  const g = CALIBRATION.groups;
  it('children and the elderly need a higher score than adults', () => {
    expect(g.child.match).toBeGreaterThan(g.adult.match);
    expect(g.elderly.match).toBeGreaterThan(g.adult.match);
    for (const k of ['adult', 'elderly', 'child', 'newborn'] as const) expect(g[k].noMatch).toBeLessThan(g[k].match);
  });
  it('match, grey zone and no-match', () => {
    expect(decide(g.adult.match + 0.01, 'adult').outcome).toBe('match');
    expect(decide((g.adult.match + g.adult.noMatch) / 2, 'adult').outcome).toBe('inconclusive');
    expect(decide(g.adult.noMatch - 0.01, 'adult').outcome).toBe('no_match');
  });
  it('an adult-passing score is not enough for a child', () => {
    expect(decide(g.adult.match + 0.001, 'child').outcome).not.toBe('match');
  });
  it('a similar-named neighbour raises the bar', () => {
    const s = g.adult.match + CALIBRATION.sameNameExtraMargin / 2;
    expect(decide(s, 'adult').outcome).toBe('match');
    expect(decide(s, 'adult', { sameNameRisk: true }).outcome).toBe('inconclusive');
  });
  it('newborn results are advisory', () => {
    expect(decide(0.99, 'newborn').advisory).toBe(true);
    expect(faceGroup('neonate_lt_3m')).toBe('newborn');
  });
});

describe('evaluateFrames', () => {
  const person = vec(11);
  const other = vec(99);
  const subject: FaceSubject = { template: person, group: 'adult', sameNameRisk: false };
  it('three good frames of the same person match', () => {
    const r = evaluateFrames([ok(mix(person, vec(1), 0.4)), ok(mix(person, vec(2), 0.4)), ok(mix(person, vec(3), 0.4))], subject);
    expect(r.outcome).toBe('match');
    expect(r.goodFrames).toBe(3);
  });
  it('another person does not match', () => {
    expect(evaluateFrames([ok(other), ok(other), ok(other)], subject).outcome).toBe('no_match');
  });
  it('one good frame out of three is inconclusive, with the quality reason', () => {
    const r = evaluateFrames([ok(mix(person, vec(4), 0.4)), bad('blurry'), bad('blurry')], subject);
    expect(r.outcome).toBe('inconclusive');
    expect(r.reason).toBe('blurry');
    expect(r.probe).toBeNull();
  });
  it('no face and several faces are inconclusive', () => {
    expect(evaluateFrames([bad('no_face')], subject).reason).toBe('no_face');
    expect(evaluateFrames([bad('several_faces')], subject).outcome).toBe('inconclusive');
  });
  it('no template or no models is unavailable', () => {
    expect(evaluateFrames([ok(person)], null).outcome).toBe('unavailable');
    expect(evaluateFrames([{ ok: false, reason: 'unavailable' }], subject).reason).toBe('models_missing');
  });
  it('a probe that is the enrolment photo itself is refused as a replay', () => {
    const r = evaluateFrames([ok(person), ok(person), ok(person)], subject);
    expect(r.outcome).toBe('inconclusive');
    expect(r.reason).toBe('replay_suspected');
    expect(r.probe).toBeNull();
  });
  it('the replay rule does not apply to an ID card compared with the live face', () => {
    expect(evaluateFrames([ok(person)], subject, { mode: 'card', compareWith: person }).outcome).toBe('match');
  });
  it('newborn match is advisory', () => {
    const r = evaluateFrames([ok(mix(person, vec(4), 0.4))], { ...subject, group: 'newborn' });
    expect(r.outcome).toBe('match');
    expect(r.advisory).toBe(true);
  });
});

describe('FaceAdapter with a mocked runtime', () => {
  const person = vec(5);
  it('reports unavailable when models are missing', async () => {
    const a = new FaceAdapter({ available: async () => false, analyse: async () => ok(person) }, async () => null);
    expect(a.kind).toBe('face');
    expect(await a.available()).toBe(false);
    expect((await a.verify('p', new Uint8Array([1]))).outcome).toBe('unavailable');
  });
  it('matches and refuses through the BiometricAdapter interface', async () => {
    const subject: FaceSubject = { template: person, group: 'adult', sameNameRisk: false };
    const yes = new FaceAdapter({ available: async () => true, analyse: async () => ok(mix(person, vec(6), 0.4)) }, async () => subject);
    const no = new FaceAdapter({ available: async () => true, analyse: async () => ok(vec(77)) }, async () => subject);
    expect((await yes.verify('p', new Uint8Array([1]))).outcome).toBe('match');
    expect((await no.verify('p', new Uint8Array([1]))).outcome).toBe('no_match');
  });
  it('an advisory newborn match never reaches the interface as a match', async () => {
    const a = new FaceAdapter({ available: async () => true, analyse: async () => ok(mix(person, vec(6), 0.4)) }, async () => ({ template: person, group: 'newborn', sameNameRisk: false }));
    expect((await a.verify('p', new Uint8Array([1]))).outcome).toBe('inconclusive');
  });
});

describe('alignment and quality helpers', () => {
  it('similarity transform recovers a known scale and shift', () => {
    const src = SFACE_REF.map(([x, y]) => [x * 2 + 10, y * 2 + 5] as [number, number]);
    const t = similarityTransform(src, SFACE_REF);
    expect(t.a).toBeCloseTo(0.5, 4);
    expect(t.b).toBeCloseTo(0, 4);
  });
  it('yaw ignores head tilt but sees a turned face', () => {
    expect(yawRatio(SFACE_REF)).toBeLessThan(0.05);
    const turned = SFACE_REF.map((p, i) => (i === 2 ? [p[0] + 20, p[1]] : p) as [number, number]);
    expect(yawRatio(turned)).toBeGreaterThan(0.35);
  });
  it('a flat image has no sharpness and flipping twice is identity', () => {
    const img = { data: new Uint8Array(10 * 10 * 3).fill(128), width: 10, height: 10 };
    expect(sharpness(img)).toBe(0);
    const r = { data: Uint8Array.from({ length: 300 }, (_, i) => i % 251), width: 10, height: 10 };
    expect(Array.from(flipHorizontal(flipHorizontal(r)).data)).toEqual(Array.from(r.data));
  });
});

describe('face never counts alone', () => {
  const profile: IdProfile = {
    ageBand: 'adult', ageYears: 40, ageUnknown: false, flags: [], inNameAlertGroup: false,
    has: { photo: true, nationalId: true, phone: true, motherLinked: false, guardian: false, biometric: true },
  };
  it('a face match on its own does not verify a one-check chart open', () => {
    const plan = idPlan(profile, 'chart_open');
    expect(plan.requiredPasses).toBe(1);
    expect(evaluateVerification(plan, [{ method: 'biometric', outcome: 'pass' }]).result).toBe('failed');
    expect(evaluateVerification(plan, [{ method: 'biometric', outcome: 'pass' }, { method: 'id_document', outcome: 'pass' }]).result).toBe('verified');
  });
  it('a face no-match fails the check', () => {
    const plan = idPlan(profile, 'med_admin');
    expect(evaluateVerification(plan, [{ method: 'patient_states_name_dob', outcome: 'pass' }, { method: 'id_document', outcome: 'pass' }, { method: 'biometric', outcome: 'fail' }]).result).toBe('failed');
  });
});
