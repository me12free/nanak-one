import { z } from 'zod';

export const HANDOFF_IDS = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'H8', 'H9', 'H10', 'H11', 'H12', 'H13'] as const;
export type HandoffId = (typeof HANDOFF_IDS)[number];

export const HANDOFFS: Record<HandoffId, { label: string; short: string; setting: 'outpatient' | 'inpatient' | 'both' }> = {
  H1: {
    label: 'Arrival to registration (search before create)',
    short: 'Registration',
    setting: 'both',
  },
  H2: {
    label: 'Registration to file retrieval and queue ticket',
    short: 'File and ticket',
    setting: 'outpatient',
  },
  H3: {
    label: 'Queue call to triage',
    short: 'Queue call',
    setting: 'outpatient',
  },
  H4: {
    label: 'Triage to consultation',
    short: 'Consultation',
    setting: 'outpatient',
  },
  H5: {
    label: 'Lab or imaging order to sample collection and labelling',
    short: 'Lab sample',
    setting: 'both',
  },
  H6: {
    label: 'Lab sample to result release',
    short: 'Lab result',
    setting: 'both',
  },
  H7: {
    label: 'Prescription to pharmacy dispensing',
    short: 'Pharmacy',
    setting: 'both',
  },
  H8: {
    label: 'Consultation to admission',
    short: 'Admission',
    setting: 'inpatient',
  },
  H9: {
    label: 'Admission to ward and bed',
    short: 'Ward and bed',
    setting: 'inpatient',
  },
  H10: {
    label: 'Ward to medication administration',
    short: 'Medication',
    setting: 'inpatient',
  },
  H11: {
    label: 'Ward to ward transfer or bed move',
    short: 'Transfer',
    setting: 'inpatient',
  },
  H12: {
    label: 'Birth to newborn registration ("Baby of")',
    short: 'Newborn',
    setting: 'inpatient',
  },
  H13: {
    label: 'Ward to discharge and follow-up',
    short: 'Discharge',
    setting: 'both',
  },
};

export const CARE_SETTINGS = ['outpatient', 'inpatient'] as const;
export type CareSetting = (typeof CARE_SETTINGS)[number];

export const AGE_GROUPS = ['newborn', 'child', 'adolescent', 'adult', 'elderly', 'unknown'] as const;
export type AgeGroup = (typeof AGE_GROUPS)[number];
export const AGE_LABEL: Record<AgeGroup, string> = {
  newborn: 'Newborn (under 28 days)',
  child: 'Child (under 12)',
  adolescent: 'Adolescent (12 to 17)',
  adult: 'Adult (18 to 64)',
  elderly: 'Elderly (65 and over)',
  unknown: 'Age not recorded',
};

/** Derived from this system's own records, not typed in: see the definitions section. */
export const SOURCES = ['new', 'returning', 'follow_up', 'emergency', 'newborn'] as const;
export type PatientSource = (typeof SOURCES)[number];
export const SOURCE_LABEL: Record<PatientSource, string> = {
  new: 'First visit',
  returning: 'Returning patient',
  follow_up: 'Booked follow-up',
  emergency: 'Emergency, unidentified on arrival',
  newborn: 'Newborn born here',
};

export const ISSUE_TYPES = [
  'exact_duplicate',
  'near_duplicate',
  'same_name_different_person',
  'wrong_record',
  'identity_check_failed',
  'stage_mismatch',
  'policy_violation',
  'timeline_error',
  'allergy_conflict',
  'missing_link',
] as const;
export type IssueType = (typeof ISSUE_TYPES)[number];
export const ISSUE_LABEL: Record<IssueType, string> = {
  exact_duplicate: 'Exact duplicate file',
  near_duplicate: 'Near-duplicate file',
  same_name_different_person: 'Same name, different person',
  wrong_record: 'Wrong record or patient selected',
  identity_check_failed: 'Identity check did not match',
  stage_mismatch: 'Record does not fit the patient',
  policy_violation: 'Identifier policy not followed',
  timeline_error: 'Timeline error',
  allergy_conflict: 'Allergy conflict',
  missing_link: 'Order and result not joined up',
};

export const METHODS = ['guard', 'consistency', 'identity_check', 'face_check', 'duplicate_scan', 'staff_review', 'claude_review'] as const;
export type Method = (typeof METHODS)[number];
export const METHOD_LABEL: Record<Method, string> = {
  guard: 'Wrong-patient guard (before an order)',
  consistency: 'Consistency sweep',
  identity_check: 'Two-identifier check',
  face_check: 'Face check against the photo on file',
  duplicate_scan: 'Duplicate scan',
  staff_review: 'Found later by staff (link undone)',
  claude_review: 'Rules plus Claude case review',
};

export type Outcome = 'confirmed' | 'false_positive' | 'pending';
export type Severity = 'high' | 'medium' | 'low';

export interface PatientFacts {
  patientId: string;
  ageGroup: AgeGroup;
  source: PatientSource;
  inpatient: boolean;
  ward: string | null;
  servicePoint: string | null;
}

export type RawEvent =
  | (PatientFacts & {
      kind: 'flag';
      id: string;
      at: Date;
      code: string;
      severity: Severity;
      touchpoint: string | null;
      status: 'open' | 'acknowledged' | 'resolved' | 'false_alarm';
      resolvedAt: Date | null;
      recommendedAction: string | null;
      otherPatient: boolean;
      caseReviewed: boolean;
    })
  | (PatientFacts & {
      kind: 'watchdog';
      id: string;
      at: Date;
      verdict: 'warn' | 'block' | 'hard_stop';
      orderKind: 'medication' | 'lab' | 'imaging';
      rules: string[];
      overriddenAt: Date | null;
    })
  | (PatientFacts & {
      kind: 'verification';
      id: string;
      at: Date;
      context: string;
      result: 'failed' | 'overridden';
      faceNoMatch: boolean;
      afterMove: boolean;
    })
  | (PatientFacts & {
      kind: 'face';
      id: string;
      at: Date;
      laterVerified: boolean;
    })
  | (PatientFacts & {
      kind: 'link_undone';
      id: string;
      at: Date;
      foundAt: Date;
      origin: string;
    })
  | (PatientFacts & {
      kind: 'duplicate';
      id: string;
      at: Date;
      status: 'candidate' | 'same_person' | 'different_people' | 'undone';
      decidedAt: Date | null;
      differing: string[];
      newborn: boolean;
      admittedSoon: boolean;
      afterFollowUp: boolean;
      caseReviewed: boolean;
    });

export interface Issue {
  id: string;
  at: Date;
  handoff: HandoffId;
  setting: CareSetting;
  department: string;
  ageGroup: AgeGroup;
  source: PatientSource;
  issueType: IssueType;
  cause: string;
  method: Method;
  outcome: Outcome;
  severity: Severity;
  beforeHarm: boolean;
  minutesToResolve: number | null;
  differing: string | null;
  patientId: string;
}

export interface Visit {
  at: Date;
  setting: CareSetting;
  department: string;
  ageGroup: AgeGroup;
  source: PatientSource;
  patientId: string;
}

const MED_FLAG_CODES = new Set(['DX_RX_MISMATCH', 'DOSE_AGE', 'ALLERGY_DISPENSED', 'RX_NOT_ORDERED']);

export function handoffForFlag(touchpoint: string | null, code: string, inpatient: boolean, ageGroup: AgeGroup): HandoffId {
  if (code === 'POLICY_VIOLATION' || touchpoint === 'registration' || touchpoint === null) return ageGroup === 'newborn' ? 'H12' : 'H1';
  switch (touchpoint) {
    case 'queue':
      return 'H3';
    case 'triage':
    case 'consultation':
      return inpatient && MED_FLAG_CODES.has(code) ? 'H10' : 'H4';
    case 'lab':
    case 'imaging':
      return code === 'ORDER_WITHOUT_RESULT' || code === 'LAB_WITHOUT_ORDER' ? 'H5' : 'H6';
    case 'pharmacy':
      return 'H7';
    case 'ward':
    case 'identity':
      return MED_FLAG_CODES.has(code) ? 'H10' : 'H9';
    case 'order':
      return 'H5';
    default:
      return inpatient ? 'H9' : 'H4';
  }
}

export function handoffForWatchdog(orderKind: 'medication' | 'lab' | 'imaging', inpatient: boolean): HandoffId {
  if (orderKind !== 'medication') return 'H5';
  return inpatient ? 'H10' : 'H7';
}

export function handoffForVerification(context: string, inpatient: boolean, afterMove: boolean): HandoffId {
  switch (context) {
    case 'registration':
      return 'H2';
    case 'queue_call':
      return 'H3';
    case 'lab_sample':
    case 'imaging':
      return 'H5';
    case 'med_admin':
      return inpatient ? (afterMove ? 'H11' : 'H10') : 'H7';
    default:
      return inpatient ? (afterMove ? 'H11' : 'H9') : 'H4';
  }
}

export function handoffForLink(origin: string, inpatient: boolean): HandoffId {
  switch (origin) {
    case 'lab':
    case 'radiology':
      return 'H6';
    case 'pharmacy':
      return 'H7';
    case 'registration':
      return 'H1';
    case 'order_entry':
      return 'H5';
    case 'ward':
      return 'H10';
    default:
      return inpatient ? 'H9' : 'H4';
  }
}

export function handoffForDuplicate(e: { newborn: boolean; admittedSoon: boolean; afterFollowUp: boolean }): HandoffId {
  if (e.newborn) return 'H12';
  if (e.afterFollowUp) return 'H13';
  if (e.admittedSoon) return 'H8';
  return 'H1';
}

function flagIssue(code: string, otherPatient: boolean): IssueType {
  switch (code) {
    case 'ALLERGY_DISPENSED':
      return 'allergy_conflict';
    case 'TIMELINE':
      return 'timeline_error';
    case 'POLICY_VIOLATION':
      return 'policy_violation';
    case 'ORDER_WITHOUT_RESULT':
    case 'LAB_WITHOUT_ORDER':
    case 'RX_NOT_ORDERED':
      return 'missing_link';
    case 'FACE_NO_MATCH':
      return 'wrong_record';
    default:
      return otherPatient ? 'wrong_record' : 'stage_mismatch';
  }
}

export function flagCause(code: string, handoff: HandoffId, otherPatient: boolean): string {
  if (code === 'POLICY_VIOLATION') return handoff === 'H12' ? '"Baby of" record not renamed or linked' : 'Guardian ID recorded for a minor';
  if (code === 'ALLERGY_DISPENSED') return 'Allergy not checked before dispensing';
  if (code === 'TIMELINE') return handoff === 'H6' ? 'Result filed before its sample was taken' : 'Record dated outside the stay';
  if (code === 'FACE_NO_MATCH') return 'Wrong patient at the bedside';
  if (code === 'ORDER_WITHOUT_RESULT' || code === 'LAB_WITHOUT_ORDER') return 'Sample label or order not matched';
  if (handoff === 'H6') return otherPatient ? 'Result filed to a same-name patient' : 'Sample labelled for the wrong patient';
  if (handoff === 'H7' || handoff === 'H10') return otherPatient ? 'Wrong open record (same-name patient)' : 'Medicine does not fit the patient';
  return otherPatient ? 'Wrong open record (same-name patient)' : 'Record entered on the wrong file';
}

const WRONG_PATIENT_RULES = new Set(['PATIENT_MISMATCH', 'BETTER_FIT_OTHER', 'IDENTITY_UNRESOLVED']);

const DUP_FIELD_LABEL: Record<string, string> = {
  name: 'name',
  dob: 'date of birth',
  phone: 'phone',
  mrn: 'hospital number',
  national_id: 'ID number',
  sha_number: 'SHA number',
  sex: 'sex',
};

export function duplicateCause(differing: string[]): string {
  if (differing.length === 0) return 'Registration search not done or missed an exact match';
  if (differing.includes('name')) return 'Spelling or name-order variant';
  if (differing.includes('dob')) return 'Date of birth defaulted or estimated';
  if (differing.includes('mrn')) return 'Hospital number typed with a slip';
  return 'A different identifier was recorded';
}

export function departmentOf(f: PatientFacts, handoff: HandoffId): string {
  if (f.inpatient && f.ward) return f.ward;
  if (handoff === 'H5' || handoff === 'H6') return 'Laboratory';
  if (handoff === 'H7') return 'Pharmacy';
  if (handoff === 'H1' || handoff === 'H2') return 'Records and registration';
  if (handoff === 'H12') return 'Maternity';
  return f.servicePoint ?? 'General outpatient clinic';
}

const minutes = (a: Date, b: Date | null) => (b ? Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000)) : null);

/** Maps one raw row from our tables onto a handoff issue. Returns null for rows that are not issues. */
export function classify(e: RawEvent): Issue | null {
  const setting: CareSetting = e.inpatient ? 'inpatient' : 'outpatient';
  const base = {
    id: `${e.kind}:${e.id}`,
    at: e.at,
    setting,
    ageGroup: e.ageGroup,
    source: e.source,
    patientId: e.patientId,
    differing: null as string | null,
  };
  switch (e.kind) {
    case 'flag': {
      const handoff = handoffForFlag(e.touchpoint, e.code, e.inpatient, e.ageGroup);
      const outcome: Outcome = e.status === 'resolved' ? 'confirmed' : e.status === 'false_alarm' ? 'false_positive' : 'pending';
      return {
        ...base,
        handoff,
        department: departmentOf(e, handoff),
        issueType: flagIssue(e.code, e.otherPatient),
        cause: flagCause(e.code, handoff, e.otherPatient),
        method: e.caseReviewed ? 'claude_review' : e.code === 'FACE_NO_MATCH' ? 'face_check' : 'consistency',
        outcome,
        severity: e.severity,
        beforeHarm: e.recommendedAction === 'hold',
        minutesToResolve: minutes(e.at, e.resolvedAt),
      };
    }
    case 'watchdog': {
      if (e.verdict === 'warn') return null;
      const handoff = handoffForWatchdog(e.orderKind, e.inpatient);
      const wrong = e.rules.some((r) => WRONG_PATIENT_RULES.has(r));
      const issueType: IssueType = wrong ? 'wrong_record' : e.rules.includes('ALLERGY') ? 'allergy_conflict' : 'stage_mismatch';
      const cause =
        handoff === 'H5'
          ? wrong
            ? 'Sample about to be labelled for the wrong patient'
            : 'Test does not fit the patient'
          : wrong
            ? 'Wrong open record (same-name patient)'
            : issueType === 'allergy_conflict'
              ? 'Allergy not checked before dispensing'
              : 'Medicine does not fit the patient';
      return {
        ...base,
        handoff,
        department: departmentOf(e, handoff),
        issueType,
        cause,
        method: 'guard',
        outcome: e.overriddenAt ? 'false_positive' : 'confirmed',
        severity: 'high',
        beforeHarm: true,
        minutesToResolve: e.overriddenAt ? minutes(e.at, e.overriddenAt) : 0,
      };
    }
    case 'verification': {
      const handoff = handoffForVerification(e.context, e.inpatient, e.afterMove);
      const cause =
        handoff === 'H2'
          ? 'Wrong file retrieved (same-name patient)'
          : handoff === 'H3'
            ? 'Similar name answered the queue call'
            : handoff === 'H5'
              ? 'Sample about to be labelled for the wrong patient'
              : handoff === 'H11'
                ? 'Patient moved bed or ward, identity not re-checked'
                : 'Wrong patient at the point of care';
      return {
        ...base,
        handoff,
        department: departmentOf(e, handoff),
        issueType: 'identity_check_failed',
        cause,
        method: e.faceNoMatch ? 'face_check' : 'identity_check',
        outcome: e.result === 'failed' ? 'confirmed' : 'pending',
        severity: handoff === 'H5' || handoff === 'H7' || handoff === 'H10' ? 'high' : 'medium',
        beforeHarm: true,
        minutesToResolve: 0,
      };
    }
    case 'face': {
      const handoff: HandoffId = e.inpatient ? 'H9' : 'H2';
      return {
        ...base,
        handoff,
        department: departmentOf(e, handoff),
        issueType: 'identity_check_failed',
        cause: 'Face did not match the photo on file',
        method: 'face_check',
        outcome: e.laterVerified ? 'false_positive' : 'confirmed',
        severity: 'medium',
        beforeHarm: true,
        minutesToResolve: 0,
      };
    }
    case 'link_undone': {
      const handoff = handoffForLink(e.origin, e.inpatient);
      return {
        ...base,
        handoff,
        department: departmentOf(e, handoff),
        issueType: 'wrong_record',
        cause: handoff === 'H6' ? 'Result filed to a same-name patient' : 'Record linked to the wrong patient',
        method: 'staff_review',
        outcome: 'confirmed',
        severity: 'high',
        beforeHarm: false,
        minutesToResolve: minutes(e.at, e.foundAt),
      };
    }
    case 'duplicate': {
      if (e.status === 'undone') return null;
      const handoff = handoffForDuplicate(e);
      const outcome: Outcome = e.status === 'same_person' ? 'confirmed' : e.status === 'different_people' ? 'false_positive' : 'pending';
      const issueType: IssueType =
        e.status === 'different_people' ? 'same_name_different_person' : e.differing.length === 0 ? 'exact_duplicate' : 'near_duplicate';
      return {
        ...base,
        handoff,
        department: departmentOf(e, handoff),
        issueType,
        cause:
          handoff === 'H13'
            ? 'Follow-up registered as a new patient'
            : handoff === 'H12'
              ? '"Baby of" record not renamed or linked'
              : handoff === 'H8'
                ? 'New file opened at admission'
                : duplicateCause(e.differing),
        method: e.caseReviewed ? 'claude_review' : 'duplicate_scan',
        outcome,
        severity: e.differing.length === 0 ? 'medium' : 'low',
        beforeHarm: true,
        minutesToResolve: minutes(e.at, e.decidedAt),
        differing: e.differing.length === 0 ? 'none (exact copy)' : e.differing.map((d) => DUP_FIELD_LABEL[d] ?? d).join(' and '),
      };
    }
  }
}

export function ageGroupOf(ageDays: number | null, ageYears: number | null): AgeGroup {
  if (ageDays === null || ageYears === null) return 'unknown';
  if (ageDays < 28) return 'newborn';
  if (ageYears < 12) return 'child';
  if (ageYears < 18) return 'adolescent';
  if (ageYears >= 65) return 'elderly';
  return 'adult';
}

/** The hospital runs on East Africa Time (UTC+3, no daylight saving). */
export function eatParts(d: Date): { hour: number; dow: number; ymd: string } {
  const t = new Date(d.getTime() + 3 * 3600_000);
  return {
    hour: t.getUTCHours(),
    dow: (t.getUTCDay() + 6) % 7,
    ymd: t.toISOString().slice(0, 10),
  };
}

export type Shift = 'day' | 'evening' | 'night';
export function shiftOf(hour: number): Shift {
  if (hour >= 7 && hour < 15) return 'day';
  if (hour >= 15 && hour < 23) return 'evening';
  return 'night';
}
export const SHIFT_LABEL: Record<Shift, string> = {
  day: 'day shift (07:00 to 15:00)',
  evening: 'evening shift (15:00 to 23:00)',
  night: 'night shift (23:00 to 07:00)',
};

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const opt = <T extends z.ZodType>(s: T) => z.preprocess((v) => (v === '' || v === 'all' ? undefined : v), s.optional());

export const MonitoringFilters = z.object({
  from: opt(ymd),
  to: opt(ymd),
  setting: opt(z.enum(CARE_SETTINGS)),
  dept: opt(z.string().min(1).max(60)),
  handoff: opt(z.enum(HANDOFF_IDS)),
  age: opt(z.enum(AGE_GROUPS)),
  source: opt(z.enum(SOURCES)),
  issue: opt(z.enum(ISSUE_TYPES)),
});
export type MonitoringFilters = z.infer<typeof MonitoringFilters>;

export const FILTER_KEYS = ['from', 'to', 'setting', 'dept', 'handoff', 'age', 'source', 'issue'] as const;

export function filtersToQuery(f: MonitoringFilters): string {
  const p = new URLSearchParams();
  for (const k of FILTER_KEYS) {
    const v = f[k];
    if (v) p.set(k, v);
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

export function describeFilters(f: MonitoringFilters, range: { from: string; to: string }): string {
  const parts = [`${range.from} to ${range.to}`];
  if (f.setting) parts.push(f.setting === 'outpatient' ? 'Outpatient' : 'Inpatient');
  if (f.dept) parts.push(f.dept);
  if (f.handoff) parts.push(`${f.handoff} ${HANDOFFS[f.handoff].short}`);
  if (f.age) parts.push(AGE_LABEL[f.age]);
  if (f.source) parts.push(SOURCE_LABEL[f.source]);
  if (f.issue) parts.push(ISSUE_LABEL[f.issue]);
  if (parts.length === 1) parts.push('all settings, departments, handoffs, age groups, sources and issue types');
  return parts.join(', ');
}
