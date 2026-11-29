import { dobParts } from '../matching/normalize';
import { POLICY } from './policy';
import type { DobPrecision } from '../matching/types';
import {
  PLAN_VERSION,
  type AgeBand,
  type ExcludedMethod,
  type IdFlag,
  type IdMethod,
  type IdPlan,
  type IdProfile,
  type PlanMethod,
  type VerifContext,
} from './types';

export interface AgeInfo {
  ageBand: AgeBand;
  ageYears: number | null;
  ageDays: number | null;
  ageUnknown: boolean;
}

const DAY_MS = 86_400_000;

/** The newborn cut-off comes from the identifier policy (policy.json), so plans and policy groups always agree. */
const NEWBORN_MAX_DAYS = POLICY.groups.newborn.match.maxAgeDays ?? 27;
const ADOLESCENT_MIN_YEARS = POLICY.groups.adolescent.match.minAgeYears ?? 12;

/** Newborn up to the policy cut-off (band neonate_lt_3m), child under 18, adult 18 to 64, elderly 65 and over. Unknown DOB counts as adult. */
export function ageBandFor(dob: string | null | undefined, precision: DobPrecision | undefined, now: Date): AgeInfo {
  const p = dobParts(dob, precision);
  if (!p) return { ageBand: 'adult', ageYears: null, ageDays: null, ageUnknown: true };
  const birth = Date.UTC(p.y, p.m - 1, p.d);
  const nowMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const ageDays = Math.max(0, Math.floor((nowMs - birth) / DAY_MS));
  let ageYears = now.getUTCFullYear() - p.y;
  if (now.getUTCMonth() + 1 < p.m || (now.getUTCMonth() + 1 === p.m && now.getUTCDate() < p.d)) ageYears -= 1;
  ageYears = Math.max(0, ageYears);
  let ageBand: AgeBand;
  if (ageDays <= NEWBORN_MAX_DAYS) ageBand = 'neonate_lt_3m';
  else if (ageYears < 18) ageBand = 'child';
  else if (ageYears < 65) ageBand = 'adult';
  else ageBand = 'elderly';
  return { ageBand, ageYears, ageDays, ageUnknown: false };
}

const WHY: Record<IdMethod, string> = {
  patient_states_name_dob: 'Ask the patient to say their full name and date of birth. Type what you hear.',
  id_document: 'Type the number from the ID document or birth certificate the patient has with them.',
  phone_stated: 'Ask for the phone number on file. Type what you hear.',
  phone_code: 'Press "Send code". A 6-digit code goes by SMS to the phone on file. The patient reads it out and you type it.',
  mother_mrn: "Scan or type the hospital number on the mother's wristband.",
  guardian_confirms: "Ask the parent or guardian to say the patient's name and date of birth, and their own name.",
  photo_compare: 'Compare the photo on file with the person in front of you. Use it when a similar name is nearby or the quicker checks are not possible.',
  second_staff_attest: 'A second staff member who knows the patient confirms with their own sign-in.',
  biometric: "Face check: the camera compares the patient's face with the photo on file, on this hospital's server. It never counts on its own.",
};

const SPOKEN: IdMethod[] = ['patient_states_name_dob', 'phone_stated', 'phone_code', 'guardian_confirms'];

interface Draft {
  methods: IdMethod[];
  excluded: ExcludedMethod[];
  unavailable: IdMethod[];
  notes: string[];
}

function exclude(d: Draft, method: IdMethod, reason: string): void {
  if (d.methods.includes(method)) d.methods = d.methods.filter((m) => m !== method);
  if (!d.excluded.some((e) => e.method === method)) d.excluded.push({ method, reason });
}

/**
 * Quick spoken and possession checks first, then the ID document, then the photo comparison and the face check last:
 * photos and faces are offered, but used only when a similar name is nearby or nothing quicker is possible.
 */
const PHOTO_LAST: IdMethod[] = ['id_document', 'photo_compare', 'biometric'];
function comfortableFirst(list: readonly IdMethod[]): IdMethod[] {
  return [...list.filter((m) => !PHOTO_LAST.includes(m)), ...PHOTO_LAST.filter((m) => list.includes(m))];
}

function base(profile: IdProfile): Draft {
  const d: Draft = { methods: [], excluded: [], unavailable: [], notes: [] };
  switch (profile.ageBand) {
    case 'neonate_lt_3m':
      d.methods = [...POLICY.planMethods.neonate_lt_3m];
      d.methods.push('biometric');
      exclude(d, 'photo_compare', "A newborn's face changes quickly, so a photo is not a reliable check.");
      exclude(d, 'patient_states_name_dob', 'A baby cannot state their own name.');
      exclude(d, 'id_document', 'Newborns usually have no identity document yet.');
      d.notes.push('Newborn: confirm through the mother or guardian.');
      break;
    case 'child':
      d.methods = [...POLICY.planMethods.child];
      if (profile.ageYears === null || profile.ageYears < 7)
        exclude(d, 'patient_states_name_dob', 'Children under 7 cannot reliably state their own name and date of birth.');
      if (profile.ageYears !== null && profile.ageYears >= ADOLESCENT_MIN_YEARS) {
        const first: IdMethod[] = ['patient_states_name_dob', 'guardian_confirms'];
        d.methods = [...first.filter((m) => d.methods.includes(m)), ...d.methods.filter((m) => !first.includes(m))];
        d.notes.push('Adolescent: the patient states their own name and date of birth first; the parent or guardian confirms second.');
      }
      d.methods = comfortableFirst([...d.methods, 'biometric']);
      d.notes.push('Child: children swap and lose wristband stickers, so never rely on the wristband alone.');
      break;
    case 'adult':
      d.methods = comfortableFirst(POLICY.planMethods.adult);
      break;
    case 'elderly':
      d.methods = comfortableFirst(POLICY.planMethods.elderly);
      d.notes.push('Older patient: faces can be harder to match, so the face check uses a stricter threshold.');
      break;
  }
  if (profile.ageUnknown) d.notes.push('Date of birth not recorded, so the adult check is used.');
  return d;
}

function applyFlags(d: Draft, profile: IdProfile): void {
  const has = (f: IdFlag) => profile.flags.includes(f);

  if (has('visual_impairment')) {
    d.methods = [...d.methods.filter((m) => SPOKEN.includes(m)), ...d.methods.filter((m) => !SPOKEN.includes(m))];
    d.notes.push('Visual impairment: use spoken checks. Never ask the patient to read or check the wristband.');
  }

  const cannotSpeak = has('non_verbal') || has('hearing_impairment') || has('cognitive_impairment');
  if (cannotSpeak) {
    exclude(d, 'patient_states_name_dob', 'The patient cannot reliably state their own name and date of birth.');
    if (profile.has.guardian) d.methods = ['guardian_confirms', ...d.methods.filter((m) => m !== 'guardian_confirms')];
    if (has('hearing_impairment')) d.notes.push('Hearing impairment: face the patient, or write the question down.');
  }

  if (has('unconscious_or_emergency')) {
    exclude(d, 'patient_states_name_dob', 'The patient cannot speak for themselves right now.');
    exclude(d, 'phone_stated', 'The patient cannot speak for themselves right now.');
    // The code then goes to the next of kin's phone on file and the relative who is present reads it out.
    if (phoneCodeTarget(profile) !== 'guardian') exclude(d, 'phone_code', 'The patient cannot read out a code, and no next of kin phone is on file.');
    exclude(d, 'mother_mrn', 'Not used for an emergency admission.');
    const order: IdMethod[] = ['second_staff_attest', 'biometric', 'photo_compare', 'id_document', 'guardian_confirms', 'phone_code'];
    d.methods = order.filter((m) => !d.excluded.some((e) => e.method === m));
    d.notes.push('Emergency: check with what is available (belongings, photo, relatives, a second staff member). An override with a reason is expected and will be reviewed.');
  }

  if (has('no_id')) exclude(d, 'id_document', 'The patient has no identity document with them.');

  if (has('no_documents')) d.notes.push('No Kenyan documents: use the refugee, alien or passport number. Never ask for a Kenyan national ID.');
}

function applyMissingData(d: Draft, profile: IdProfile): void {
  const missing: [IdMethod, boolean, string][] = [
    ['photo_compare', profile.has.photo, 'No photo on file: take one now (with consent).'],
    ['phone_stated', profile.has.phone, 'No phone number on file.'],
    ['phone_code', phoneCodeTarget(profile) !== null, minor(profile) ? 'No parent or guardian phone on file to send a code to.' : 'No phone number on file to send a code to.'],
    ['mother_mrn', profile.has.motherLinked, 'No mother linked to this record.'],
    ['guardian_confirms', profile.has.guardian, 'No parent or guardian recorded.'],
    ['id_document', profile.has.nationalId, minor(profile) ? 'No birth certificate or birth notification number on file.' : 'No ID document number on file.'],
  ];
  for (const [method, available, reason] of missing) {
    if (!available && d.methods.includes(method)) exclude(d, method, reason);
  }
  // Shown as a step so staff see why the face check is missing (no usable photo on file, or no face models).
  if (!profile.has.biometric && d.methods.includes('biometric')) {
    d.methods = d.methods.filter((m) => m !== 'biometric');
    d.unavailable.push('biometric');
  }
}

function minor(profile: IdProfile): boolean {
  return profile.ageBand === 'neonate_lt_3m' || profile.ageBand === 'child';
}

/** Minors and dependents (cognitive impairment, unconscious) get the code on the guardian's or next of kin's phone, never their own. */
export function phoneCodeTarget(profile: IdProfile): 'patient' | 'guardian' | null {
  if (profile.has.phoneCode !== undefined) return profile.has.phoneCode;
  if (!profile.has.phone) return null;
  if (minor(profile) || profile.flags.includes('cognitive_impairment') || profile.flags.includes('unconscious_or_emergency'))
    return profile.has.guardian ? 'guardian' : null;
  return 'patient';
}

const CONTEXT_RISK = POLICY.riskRules.highRiskContexts;

/** Routine chart open with no similar name nearby is low risk (one check); everything else is high risk (two). */
export function riskFor(profile: IdProfile, context: VerifContext | 'queue_call'): IdPlan['risk'] {
  const reasons: string[] = [];
  if (profile.flags.includes('unconscious_or_emergency')) reasons.push(POLICY.riskRules.emergency);
  if (profile.inNameAlertGroup && context !== 'queue_call') reasons.push(POLICY.riskRules.nameAlert);
  if (context !== 'chart_open' && CONTEXT_RISK[context]) reasons.push(CONTEXT_RISK[context]);
  return { level: reasons.length ? 'high' : 'low', reasons };
}

const UNAVAILABLE_WHY: Partial<Record<IdMethod, string>> = {
  biometric: 'Face check not available for this patient: no usable photo on file to compare with. Take a photo (with consent), or use another check.',
};

function adaptWhy(method: IdMethod, profile: IdProfile): string {
  const emergency = profile.flags.includes('unconscious_or_emergency');
  if (method === 'biometric') {
    if (profile.ageBand === 'neonate_lt_3m') return "Face check is advice only for a newborn: it never counts. Confirm with the mother's band.";
    if (emergency) return 'After the second staff member: a face check if the face can be read. It never counts on its own.';
    if (profile.ageBand === 'child') return 'Face check with a stricter match level. The parent or guardian also confirms; a birth certificate has no photo.';
    if (profile.ageBand === 'elderly') return 'Face check with a stricter match level: only when the quicker checks are not possible.';
    return 'Face check: only when a similar name is nearby or the quicker checks are not possible. The face is compared with the photo on file on this hospital\'s server; it never counts on its own.';
  }
  if (method === 'phone_code') {
    const to =
      phoneCodeTarget(profile) === 'guardian'
        ? `the ${minor(profile) ? 'parent or guardian' : 'guardian or next of kin'}'s phone on file. They read it out`
        : 'the phone on file. The patient reads it out';
    const shared = profile.has.phoneShared ? ' This phone is shared with other patients, so the code needs another check alongside it.' : '';
    return `Press "Send code". A 6-digit code goes by SMS to ${to} and you type it.${shared}`;
  }
  if (method === 'id_document' && !minor(profile) && !profile.flags.includes('no_documents') && !profile.flags.includes('unconscious_or_emergency'))
    return 'Scan the national ID or passport (the code lines are checked), or type the number. If the card has a photo, capture it to compare with the face.';
  if (method === 'phone_stated' && (profile.ageBand === 'neonate_lt_3m' || profile.ageBand === 'child'))
    return 'Ask the parent or guardian for the phone number on file. Type what you hear.';
  if (method === 'id_document' && minor(profile))
    return 'Scan or type the birth certificate or birth notification number the parent or guardian has with them. Only these two documents count for a child. A birth certificate has no photo, so there is no card photo check.';
  if (method === 'id_document' && profile.flags.includes('no_documents'))
    return "Scan the refugee, alien or UNHCR card or the passport, or type the number. If the card has a photo, capture it to compare with the face.";
  if (method === 'id_document' && profile.flags.includes('unconscious_or_emergency'))
    return "Type the number from any ID document found in the patient's belongings.";
  if (method === 'guardian_confirms' && profile.flags.includes('unconscious_or_emergency'))
    return "Ask a relative who is present to say the patient's name and date of birth, and their own name.";
  if (method === 'id_document') return 'Type the number from the ID document. If the card has a photo, capture it to compare with the face.';
  return WHY[method];
}

/**
 * Builds the identity check for one patient and context. Pure and deterministic.
 * The wristband is never a method: it only finds the record.
 */
/** A patient who prefers no photo is never offered a photo comparison or a face check, whatever else applies. */
function applyNoPhoto(d: Draft, profile: IdProfile): void {
  if (!profile.flags.includes('prefers_no_photo')) return;
  d.excluded = d.excluded.filter((e) => e.method !== 'photo_compare' && e.method !== 'biometric');
  exclude(d, 'photo_compare', 'The patient prefers no photo.');
  exclude(d, 'biometric', 'The patient prefers no photo, so no face check.');
  d.unavailable = d.unavailable.filter((m) => m !== 'biometric');
  d.notes.push('Patient prefers no photo: use the other checks. If the patient asks, a staff member of the same sex can do the check.');
}

export function idPlan(profile: IdProfile, context: VerifContext): IdPlan {
  const d = base(profile);
  applyFlags(d, profile);
  applyMissingData(d, profile);
  applyNoPhoto(d, profile);

  const emergency = profile.flags.includes('unconscious_or_emergency');
  const risk = riskFor(profile, context);
  const requiredPasses: 1 | 2 = risk.level === 'high' ? 2 : 1;
  const supportOnly: IdMethod[] = ['biometric', ...(profile.has.phoneShared && d.methods.includes('phone_code') ? (['phone_code'] as IdMethod[]) : [])];
  if (context === 'chart_open' && profile.inNameAlertGroup)
    d.notes.unshift('Another patient nearby has a similar name. Two checks are needed.');

  const methods: PlanMethod[] = d.methods.map((method) => ({ method, why: adaptWhy(method, profile) }));
  // A newborn face check is advice only. Support-only methods count towards the passes but at least one other method must pass.
  const countable = methods.filter((m) => m.method !== 'biometric').length + (profile.ageBand !== 'neonate_lt_3m' && methods.some((m) => m.method === 'biometric') ? 1 : 0);
  const enoughMethods = countable >= requiredPasses && methods.some((m) => !supportOnly.includes(m.method));
  if (!enoughMethods)
    d.notes.push(
      `Only ${methods.length} of the ${requiredPasses} checks needed can be done. Complete what you can, then override with a reason.`,
    );

  return {
    version: PLAN_VERSION,
    ageBand: profile.ageBand,
    context,
    requiredPasses,
    methods,
    excluded: d.excluded,
    unavailable: d.unavailable.map((method) => ({ method, why: UNAVAILABLE_WHY[method] ?? 'Not available on this system.' })),
    enoughMethods,
    overrideExpected: emergency,
    overrideAllowed: true,
    notes: d.notes,
    risk,
    supportOnly,
    phoneCodeTo: methods.some((m) => m.method === 'phone_code') ? phoneCodeTarget(profile) : null,
  };
}
