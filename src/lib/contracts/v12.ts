import { z } from 'zod';
import { Band, OrderKind, Origin, Sex } from './enums';
import { FeatureResult } from './engine';
import { SourceRecordInput } from './import';
import { IDENTIFIERS, POLICY_GROUPS, TOUCHPOINTS } from '../identity/policy';

/* Contracts v1.2 (D25): registration check, HMIS event hook, patient journey, reassign, unified flag fields. */

const Uuid = z.uuid();
const Iso = z.string();

export const Touchpoint = z.enum(TOUCHPOINTS);
export type Touchpoint = z.infer<typeof Touchpoint>;
export const PolicyGroup = z.enum(POLICY_GROUPS);
export const IdentifierKind = z.enum(IDENTIFIERS);
export const RecommendedAction = z.enum(['allow', 'warn', 'hold', 'ask_identifier', 'review']);
export type RecommendedAction = z.infer<typeof RecommendedAction>;
export const AskIdentifier = z.object({ identifier: IdentifierKind, label: z.string() });

/** G7: fields every consistency flag carries in addition to v1.1 ConsistencyFlag. */
export const FlagExtras = z.object({
  touchpoint: Touchpoint.nullable(),
  recommendedAction: RecommendedAction.nullable(),
  askForIdentifier: AskIdentifier.nullable(),
  relatedPatientIds: z.array(z.string()),
  likelyBelongsTo: z
    .object({ patientId: z.string(), displayName: z.string(), mrnTail: z.string().nullable(), wardBed: z.string().nullable() })
    .nullable(),
  /** Present when the questioned record is confirmed to this patient and another patient fits better: drives "Reassign". */
  reassign: z
    .object({ linkId: z.string(), linkVersion: z.number().int(), sourceRecordId: z.string(), toPatientId: z.string() })
    .nullable(),
});
export type FlagExtras = z.infer<typeof FlagExtras>;

/* G6 reassign: undo + confirm to the other patient in one audited transaction; reversible by reassigning back. */

export const ReassignLinkInput = z
  .object({ toPatientId: Uuid, reason: z.string().trim().min(3).max(200), expectedVersion: z.number().int().min(1) })
  .strict();
export type ReassignLinkInput = z.infer<typeof ReassignLinkInput>;
export const ReassignLinkOutput = z.object({ undoneLinkId: z.string(), confirmedLinkId: z.string(), sourceRecordId: z.string(), fromPatientId: z.string(), toPatientId: z.string() });
export type ReassignLinkOutput = z.infer<typeof ReassignLinkOutput>;

/* G1 registration check (search before create). Never creates a patient. */

export const RegistrationCheckInput = z
  .object({
    givenName: z.string().trim().min(1).max(80),
    middleNames: z.string().trim().max(120).optional(),
    familyName: z.string().trim().min(1).max(80),
    otherNames: z.array(z.string().trim().min(1).max(80)).max(5).optional(),
    dob: z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/).optional(),
    sex: Sex,
    phone: z.string().trim().max(30).optional(),
    nationalId: z.string().trim().max(30).optional(),
    shaNumber: z.string().trim().max(30).optional(),
    birthCertificate: z.string().trim().max(30).optional(),
    guardianName: z.string().trim().max(120).optional(),
    noKenyanDocuments: z.boolean().optional(),
    unidentified: z.boolean().optional(),
  })
  .strict();
export type RegistrationCheckInput = z.infer<typeof RegistrationCheckInput>;

export const RegistrationCandidate = z.object({
  patientId: z.string(),
  displayName: z.string(),
  mrn: z.string(),
  wardBed: z.string().nullable(),
  score: z.number().int(),
  band: Band,
  features: z.array(FeatureResult),
  conflicts: z.array(z.string()),
});

export const RegistrationCheckOutput = z.object({
  check: z.object({
    verdict: z.enum(['likely_existing', 'possibly_existing', 'new']),
    candidates: z.array(RegistrationCandidate),
    group: PolicyGroup,
    askNext: AskIdentifier.nullable(),
    policyViolations: z.array(z.object({ code: z.string(), message: z.string() })),
  }),
  advice: z
    .object({
      verdict: z.enum(['likely_existing', 'possibly_existing', 'new']),
      confidence: z.enum(['low', 'medium', 'high']),
      likelyCandidatePatientId: z.string().nullable(),
      reasons: z.array(z.string()),
      askNext: AskIdentifier.nullable(),
      model: z.string(),
      generatedAt: z.string(),
    })
    .nullable(),
});
export type RegistrationCheckOutput = z.infer<typeof RegistrationCheckOutput>;

/* G3 HMIS event hook (service to service, HMAC signed) */

export const HmisEventInput = z
  .object({
    eventId: z.string().trim().min(8).max(100).regex(/^[A-Za-z0-9._:-]+$/),
    touchpoint: Touchpoint,
    occurredAt: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'invalid date'),
    /** The MRN the HMIS attached this event to. Used to evaluate the fit; it never links anything by itself. */
    patientMrn: z.string().trim().min(1).max(40).optional(),
    record: SourceRecordInput,
  })
  .strict();
export type HmisEventInput = z.infer<typeof HmisEventInput>;

export const HmisDecision = z.enum(['allow', 'warn', 'hold']);
export type HmisDecision = z.infer<typeof HmisDecision>;

export const HmisEventOutput = z.object({
  eventId: z.string(),
  decision: HmisDecision,
  sourceRecordId: z.string().nullable(),
  patientResolved: z.boolean(),
  flags: z.array(
    z.object({
      code: z.string(),
      severity: z.enum(['low', 'medium', 'high']),
      message: z.string(),
      recommendedAction: RecommendedAction,
      askForIdentifier: AskIdentifier.nullable(),
    }),
  ),
  replayed: z.boolean(),
});
export type HmisEventOutput = z.infer<typeof HmisEventOutput>;

/* G4 patient journey */

export const JourneyQuery = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });
export type JourneyQuery = z.infer<typeof JourneyQuery>;

export const JourneyEvent = z.object({
  id: z.string(),
  touchpoint: z.enum(['registration', 'queue', 'triage', 'consultation', 'lab', 'pharmacy', 'imaging', 'ward', 'identity', 'order']),
  at: Iso,
  title: z.string(),
  detail: z.string().nullable(),
  sourceRecordId: z.string().nullable(),
  origin: Origin.nullable(),
  orderKind: OrderKind.nullable(),
  staff: z.string().nullable(),
  flags: z.array(z.object({ id: z.string(), kind: z.enum(['consistency', 'watchdog']), severity: z.string(), message: z.string(), status: z.string().nullable() })),
});
export type JourneyEvent = z.infer<typeof JourneyEvent>;
export const JourneyOutput = z.object({ patientId: z.string(), date: z.string(), events: z.array(JourneyEvent) });
export type JourneyOutput = z.infer<typeof JourneyOutput>;

/* Queue service points */

export const ServicePointList = z.array(z.object({ code: z.string(), name: z.string(), waiting: z.number().int() }));
export type ServicePointList = z.infer<typeof ServicePointList>;

/* SMS one-time identity code. The code itself never appears in any response or log. */

export const PhoneCodeSentOutput = z.object({
  sentTo: z.string(),
  recipient: z.enum(['patient', 'guardian']),
  expiresAt: z.string(),
  demoOutbox: z.boolean(),
});
export type PhoneCodeSentOutput = z.infer<typeof PhoneCodeSentOutput>;

export const SmsOutboxOutput = z.object({
  messages: z.array(z.object({ id: z.string(), toMasked: z.string(), body: z.string(), createdAt: z.string() })),
});
export type SmsOutboxOutput = z.infer<typeof SmsOutboxOutput>;

/* Digital visit pass. It finds the visit and patient; it never proves identity. */

export const VisitPassSentOutput = z.object({ sentTo: z.string(), recipient: z.enum(['patient', 'guardian']), ticketLabel: z.string(), demoOutbox: z.boolean() });
export type VisitPassSentOutput = z.infer<typeof VisitPassSentOutput>;
export const VisitPassScanOutput = z.object({ patientId: z.string(), visitId: z.string(), ticketLabel: z.string() });
export type VisitPassScanOutput = z.infer<typeof VisitPassScanOutput>;
