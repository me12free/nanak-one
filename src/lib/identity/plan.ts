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
  mother_mrn: "Scan or type the hospital number on the mother's wristband.",
  guardian_confirms: "Ask the parent or guardian to say the patient's name and date of birth, and their own name.",
  photo_compare: 'Compare the photo on file with the person in front of you.',
  second_staff_attest: 'A second staff member who knows the patient confirms with their own sign-in.',
  biometric: 'Use the certified biometric reader.',
};

const SPOKEN: IdMethod[] = ['patient_states_name_dob', 'phone_stated', 'guardian_confirms'];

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

function base(profile: IdProfile): Draft {
  const d: Draft = { methods: [], excluded: [], unavailable: [], notes: [] };
  switch (profile.ageBand) {
    case 'neonate_lt_3m':
      d.methods = [...POLICY.planMethods.neonate_lt_3m];
      exclude(d, 'biometric', 'Fingerprints and other biometrics are not usable for newborns.');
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
      exclude(d, 'biometric', 'Biometrics are not used to identify children.');
      d.notes.push('Child: children swap and lose wristband stickers, so never rely on the wristband alone.');
      break;
    case 'adult':
      d.methods = [...POLICY.planMethods.adult];
      break;
    case 'elderly':
      d.methods = [...POLICY.planMethods.elderly];
      d.notes.push('Older patient: fingerprints and faces can be harder to match, so the biometric reader comes last.');
      break;
  }
  if (profile.ageUnknown) d.notes.push('Date of birth not recorded, so the adult check is used.');
  return d;
}

function applyFlags(d: Draft, profile: IdProfile): void {
  const has = (f: IdFlag) => profile.flags.includes(f);

  if (has('no_fingerprint')) exclude(d, 'biometric', 'Fingerprints are not usable for this patient.');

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
    exclude(d, 'mother_mrn', 'Not used for an emergency admission.');
    exclude(d, 'biometric', 'Not used for an emergency admission.');
    const order: IdMethod[] = ['photo_compare', 'id_document', 'guardian_confirms', 'second_staff_attest'];
    d.methods = order.filter((m) => !d.excluded.some((e) => e.method === m));
    d.notes.push('Emergency: check with what is available (belongings, photo, relatives, a second staff member). An override with a reason is expected and will be reviewed.');
  }

  if (has('no_id')) exclude(d, 'id_document', 'The patient has no identity document with them.');

  if (has('no_documents')) d.notes.push('No Kenyan documents: use the refugee, alien or passport number. Never ask for a Kenyan national ID.');
}

function applyMissingData(d: Draft, profile: IdProfile): void {
  const missing: [IdMethod, boolean, string][] = [
    ['photo_compare', profile.has.photo, 'No photo on file yet.'],
    ['phone_stated', profile.has.phone, 'No phone number on file.'],
    ['mother_mrn', profile.has.motherLinked, 'No mother linked to this record.'],
    ['guardian_confirms', profile.has.guardian, 'No parent or guardian recorded.'],
    ['id_document', profile.has.nationalId, minor(profile) ? 'No birth certificate or birth notification number on file.' : 'No ID document number on file.'],
  ];
  for (const [method, available, reason] of missing) {
    if (!available && d.methods.includes(method)) exclude(d, method, reason);
  }
  // Shown as a step so the stance is visible: no certified engine, so no biometric check is offered (D30).
  if (!profile.has.biometric && d.methods.includes('biometric')) {
    d.methods = d.methods.filter((m) => m !== 'biometric');
    d.unavailable.push('biometric');
  }
}

function minor(profile: IdProfile): boolean {
  return profile.ageBand === 'neonate_lt_3m' || profile.ageBand === 'child';
}

const UNAVAILABLE_WHY: Partial<Record<IdMethod, string>> = {
  biometric: 'Not available on this system: no certified biometric engine is connected. Compare the photo on file instead.',
};

function adaptWhy(method: IdMethod, profile: IdProfile): string {
  if (method === 'phone_stated' && (profile.ageBand === 'neonate_lt_3m' || profile.ageBand === 'child'))
    return 'Ask the parent or guardian for the phone number on file. Type what you hear.';
  if (method === 'id_document' && minor(profile))
    return 'Type the birth certificate or birth notification number the parent or guardian has with them. Only these two documents count for a child.';
  if (method === 'id_document' && profile.flags.includes('no_documents'))
    return "Type the refugee, alien or passport number from the patient's document.";
  if (method === 'id_document' && profile.flags.includes('unconscious_or_emergency'))
    return "Type the number from any ID document found in the patient's belongings.";
  if (method === 'guardian_confirms' && profile.flags.includes('unconscious_or_emergency'))
    return "Ask a relative who is present to say the patient's name and date of birth, and their own name.";
  return WHY[method];
}

/**
 * Builds the identity check for one patient and context. Pure and deterministic.
 * The wristband is never a method: it only finds the record.
 */
export function idPlan(profile: IdProfile, context: VerifContext): IdPlan {
  const d = base(profile);
  applyFlags(d, profile);
  applyMissingData(d, profile);

  const emergency = profile.flags.includes('unconscious_or_emergency');
  const requiredPasses: 1 | 2 =
    emergency || context !== 'chart_open' || profile.inNameAlertGroup ? 2 : 1;
  if (context === 'chart_open' && profile.inNameAlertGroup)
    d.notes.unshift('Another patient nearby has a similar name. Two checks are needed.');

  const methods: PlanMethod[] = d.methods.map((method) => ({ method, why: adaptWhy(method, profile) }));
  const enoughMethods = methods.length >= requiredPasses;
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
  };
}
