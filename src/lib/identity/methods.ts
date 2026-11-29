import { dobParts, parseDob } from '../matching/normalize';
import { nameSimilarity } from '../matching/similarity';
import type { IdentityFacts, IdMethod, IdPlan, StepEvidence, StepOutcome, StepResult, VerificationOutcome } from './types';

export const STATED_NAME_MIN = 0.88;
export const GUARDIAN_NAME_MIN = 0.8;

/** Compares a stated DOB with the record at the precision the record holds. Placeholder dates compare on year only. */
export function dobAgrees(stated: string, facts: Pick<IdentityFacts, 'dob' | 'dobPrecision'>): StepOutcome {
  const rec = dobParts(facts.dob, facts.dobPrecision);
  if (!rec) return 'unavailable';
  const said = parseDob(stated);
  const s = dobParts(said.date, said.precision);
  if (!s) return 'fail';
  if (rec.estimated || s.precision === 'year') return s.y === rec.y ? 'pass' : 'fail';
  if (rec.precision === 'month' || s.precision === 'month') return s.y === rec.y && s.m === rec.m ? 'pass' : 'fail';
  return s.y === rec.y && s.m === rec.m && s.d === rec.d ? 'pass' : 'fail';
}

function bestName(stated: string, names: string[]): number {
  return names.reduce((best, n) => Math.max(best, nameSimilarity(stated, n)), 0);
}

function inList(value: string, list: string[]): StepOutcome {
  if (list.length === 0) return 'unavailable';
  return list.includes(value) ? 'pass' : 'fail';
}

/** Server-side check of one step. Entered values are compared here and never returned or stored. */
export function checkStep(e: StepEvidence, facts: IdentityFacts): StepOutcome {
  switch (e.method) {
    case 'patient_states_name_dob': {
      if (!e.statedName.trim() || !e.statedDob.trim()) return 'fail';
      const dob = dobAgrees(e.statedDob, facts);
      if (dob === 'unavailable') return 'unavailable';
      return bestName(e.statedName, facts.names) >= STATED_NAME_MIN && dob === 'pass' ? 'pass' : 'fail';
    }
    case 'id_document': {
      const doc = inList(e.valueBidx, facts.idDocumentBidxs);
      if (doc !== 'pass' || !e.statedDob) return doc;
      // A date of birth read from the document must agree too; a record without a DOB cannot contradict it.
      return dobAgrees(e.statedDob, facts) === 'fail' ? 'fail' : 'pass';
    }
    case 'phone_code':
      return e.outcome;
    case 'phone_stated':
      return inList(e.valueBidx, facts.phoneBidxs);
    case 'mother_mrn': {
      if (!facts.motherMrn) return 'unavailable';
      const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
      return norm(e.value) !== '' && norm(e.value) === norm(facts.motherMrn) ? 'pass' : 'fail';
    }
    case 'guardian_confirms': {
      if (facts.guardians.length === 0) return 'unavailable';
      const dob = dobAgrees(e.childDob, facts);
      const childOk = bestName(e.childName, facts.names) >= STATED_NAME_MIN && dob !== 'fail';
      const guardianOk = bestName(e.guardianName, facts.guardians.map((g) => g.name)) >= GUARDIAN_NAME_MIN;
      return childOk && guardianOk ? 'pass' : 'fail';
    }
    case 'photo_compare':
      return e.attest ? 'pass' : 'fail';
    case 'second_staff_attest':
      return e.attesterVerified && !e.attesterIsSameUser ? 'pass' : 'fail';
    case 'biometric':
      if (e.outcome === 'match') return 'pass';
      if (e.outcome === 'no_match') return 'fail';
      return 'unavailable';
  }
}

/**
 * Combines step outcomes. Any failed step fails the whole check, because a wrong
 * answer is the signal that this may be a different person.
 */
export function evaluateVerification(plan: IdPlan, steps: StepResult[]): VerificationOutcome {
  const allowed = new Set<IdMethod>(plan.methods.map((m) => m.method));
  const seen = new Set<IdMethod>();
  const normalized: StepResult[] = steps.map((s) => {
    if (!allowed.has(s.method) || seen.has(s.method)) return { method: s.method, outcome: 'skipped' };
    seen.add(s.method);
    return s;
  });
  const passes = normalized.filter((s) => s.outcome === 'pass').length;
  const anyFail = normalized.some((s) => s.outcome === 'fail');
  // A face match, or a code sent to a phone other patients share, supports identity but is never the only proof.
  const supportOnly = new Set<IdMethod>(plan.supportOnly ?? ['biometric']);
  return {
    result: !anyFail && passes >= plan.requiredPasses && normalized.some((s) => s.outcome === 'pass' && !supportOnly.has(s.method)) ? 'verified' : 'failed',
    passes,
    requiredPasses: plan.requiredPasses,
    steps: normalized,
  };
}

type TextEvidence =
  | { method: 'patient_states_name_dob'; statedName: string; statedDob: string }
  | { method: 'guardian_confirms'; childName: string; childDob: string; guardianName: string }
  | { method: 'mother_mrn'; value: string };

function str(o: Record<string, unknown>, k: string): string | null {
  const v = o[k];
  return typeof v === 'string' && v.length <= 200 ? v : null;
}

/**
 * Parses the `value` string of a verification step for the methods whose value is text.
 * patient_states_name_dob: JSON {"name","dob"}; guardian_confirms: JSON {"childName","childDob","guardianName"};
 * mother_mrn: the MRN as typed. Returns null when the value is malformed.
 */
export function parseStepValue(method: IdMethod, value: string | undefined): TextEvidence | null {
  if (value === undefined || value.length > 1000) return null;
  if (method === 'mother_mrn') return { method, value: value.trim() };
  if (method !== 'patient_states_name_dob' && method !== 'guardian_confirms') return null;
  let o: unknown;
  try {
    o = JSON.parse(value);
  } catch {
    return null;
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const rec = o as Record<string, unknown>;
  if (method === 'patient_states_name_dob') {
    const name = str(rec, 'name');
    const dob = str(rec, 'dob');
    return name !== null && dob !== null ? { method, statedName: name, statedDob: dob } : null;
  }
  const childName = str(rec, 'childName');
  const childDob = str(rec, 'childDob');
  const guardianName = str(rec, 'guardianName');
  return childName !== null && childDob !== null && guardianName !== null
    ? { method, childName, childDob, guardianName }
    : null;
}
