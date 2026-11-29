import { z } from 'zod';
import { Band, DobPrecision, Sex } from './enums';
import { FeatureResult } from './engine';
import { FlagExtras } from './v12';

/* Contracts v1.1 (D19, D21 to D23): duplicates (flag, never merge), consistency flags, queue caller, case review, safety impact. */

const Uuid = z.uuid();

export const ConsistencyFlagCode = z.string();
const Iso = z.string();
const Reason = (min: number, max: number) => z.string().trim().min(min).max(max);
const Actor = z.object({ id: z.string(), displayName: z.string() });

/* Duplicates: patient-to-patient. A decision is a flag for the HMIS records team; nothing is merged, moved or deleted. */

export const DuplicateStatus = z.enum(['candidate', 'same_person', 'different_people', 'undone']);
export type DuplicateStatus = z.infer<typeof DuplicateStatus>;

export const DuplicatePatientSide = z.object({
  id: z.string(),
  mrn: z.string(),
  mrnTail: z.string(),
  displayName: z.string(),
  dob: z.string().nullable(),
  dobPrecision: DobPrecision,
  sex: Sex,
  wardBed: z.string().nullable(),
  bedLabel: z.string().nullable(),
  phoneMasked: z.string().nullable(),
  nationalIdMasked: z.string().nullable(),
  shaMasked: z.string().nullable(),
  hasPhoto: z.boolean(),
  confirmedRecordCount: z.number().int(),
  createdAt: Iso,
});
export type DuplicatePatientSide = z.infer<typeof DuplicatePatientSide>;

export const DuplicateItem = z.object({
  id: z.string(),
  status: DuplicateStatus,
  score: z.number().int(),
  band: Band,
  version: z.number().int(),
  features: z.array(FeatureResult),
  conflicts: z.array(z.string()),
  engineVersion: z.string(),
  suggestedAt: Iso,
  decidedAt: Iso.nullable(),
  decidedBy: Actor.nullable(),
  decisionReason: z.string().nullable(),
  undoneAt: Iso.nullable(),
  undoReason: z.string().nullable(),
  patientA: DuplicatePatientSide,
  patientB: DuplicatePatientSide,
});
export type DuplicateItem = z.infer<typeof DuplicateItem>;

export const DuplicatesQuery = z.object({
  status: DuplicateStatus.optional(),
  band: Band.optional(),
  cursor: z.string().max(200).optional(),
});
export type DuplicatesQuery = z.infer<typeof DuplicatesQuery>;
export const DuplicatesOutput = z.object({ items: z.array(DuplicateItem), nextCursor: z.string().nullable() });
export type DuplicatesOutput = z.infer<typeof DuplicatesOutput>;

export const DuplicateDetail = DuplicateItem.extend({
  history: z.array(z.object({ at: Iso, action: z.string(), actor: Actor.nullable(), reason: z.string().nullable() })),
  latestReview: z.lazy(() => CaseReviewView).nullable(),
});
export type DuplicateDetail = z.infer<typeof DuplicateDetail>;

export const DuplicateDecisionInput = z.object({ expectedVersion: z.number().int().min(1), reason: Reason(3, 200) }).strict();
export type DuplicateDecisionInput = z.infer<typeof DuplicateDecisionInput>;

export const DuplicateScanOutput = z.object({ scanned: z.number().int(), created: z.number().int() });
export type DuplicateScanOutput = z.infer<typeof DuplicateScanOutput>;

/* Consistency flags (cross-stage sweep over confirmed records) */

export const FlagStatus = z.enum(['open', 'acknowledged', 'resolved', 'false_alarm']);
export type FlagStatus = z.infer<typeof FlagStatus>;
export const ConsistencySeverity = z.enum(['low', 'medium', 'high']);
export type ConsistencySeverity = z.infer<typeof ConsistencySeverity>;

export const ConsistencyFlag = z.object({
  id: z.string(),
  latestReview: z.lazy(() => CaseReviewView).nullable(),
  patient: z.object({ id: z.string(), displayName: z.string(), mrnTail: z.string(), wardBed: z.string().nullable() }),
  code: z.string(),
  severity: ConsistencySeverity,
  message: z.string(),
  evidence: z.object({
    sourceRecordIds: z.array(z.string()),
    otherPatientId: z.string().optional(),
    otherDisplayName: z.string().optional(),
    otherMrnTail: z.string().nullable().optional(),
    otherWardBed: z.string().nullable().optional(),
  }),
  status: FlagStatus,
  engineVersion: z.string(),
  createdAt: Iso,
  acknowledgedBy: Actor.nullable(),
  acknowledgedAt: Iso.nullable(),
  resolvedBy: Actor.nullable(),
  resolvedAt: Iso.nullable(),
  resolutionReason: z.string().nullable(),
  version: z.number().int(),
  ...FlagExtras.shape,
});
export type ConsistencyFlag = z.infer<typeof ConsistencyFlag>;

export const FlagsQuery = z.object({
  status: FlagStatus.optional(),
  wardId: Uuid.optional(),
  patientId: Uuid.optional(),
  cursor: z.string().max(200).optional(),
});
export type FlagsQuery = z.infer<typeof FlagsQuery>;
export const FlagsOutput = z.object({ items: z.array(ConsistencyFlag), nextCursor: z.string().nullable() });
export type FlagsOutput = z.infer<typeof FlagsOutput>;

export const FlagAckInput = z.object({ expectedVersion: z.number().int().min(1) }).strict();
export type FlagAckInput = z.infer<typeof FlagAckInput>;
export const FlagResolveInput = z.object({ expectedVersion: z.number().int().min(1), reason: Reason(3, 200) }).strict();
export type FlagResolveInput = z.infer<typeof FlagResolveInput>;

export const ConsistencyRunInput = z.object({ patientId: Uuid.optional() }).strict();
export type ConsistencyRunInput = z.infer<typeof ConsistencyRunInput>;
export const ConsistencyRunOutput = z.object({ patientsScanned: z.number().int(), flagsCreated: z.number().int() });
export type ConsistencyRunOutput = z.infer<typeof ConsistencyRunOutput>;

/* Queue caller */

export const ServicePointParams = z.object({ servicePoint: z.string().regex(/^[A-Za-z0-9-]{2,20}$/).transform((s) => s.toUpperCase()) });
export const TicketStatus = z.enum(['waiting', 'called', 'in_service', 'served', 'no_show', 'missed', 'transferred', 'left', 'cancelled']);
export type TicketStatus = z.infer<typeof TicketStatus>;

export const QueueTicket = z.object({
  id: z.string(),
  servicePoint: z.string(),
  ticketNo: z.number().int(),
  ticketLabel: z.string(),
  status: TicketStatus,
  patient: z.object({ id: z.string(), displayName: z.string(), birthYear: z.number().int().nullable(), mrnTail: z.string() }),
  createdAt: Iso,
  calledAt: Iso.nullable(),
  closedAt: Iso.nullable(),
  /** Waiting tickets only: place in line times the recent median service time; null until there is history. */
  estimatedWaitMinutes: z.number().int().nullable(),
});
export type QueueTicket = z.infer<typeof QueueTicket>;

export const QueueView = z.object({
  servicePoint: z.string(),
  room: z.string().nullable(),
  medianServiceMinutes: z.number().nullable(),
  waiting: z.array(QueueTicket.extend({ similarNameWaiting: z.boolean() })),
  called: z.array(QueueTicket),
});
export type QueueView = z.infer<typeof QueueView>;

export const CreateTicketInput = z.object({ patientId: Uuid }).strict();
export type CreateTicketInput = z.infer<typeof CreateTicketInput>;

export const CallNextOutput = z.object({
  ticket: QueueTicket.nullable(),
  callScript: z.string().nullable(),
  /** For a public display or the waiting area: ticket and room only, no name. */
  announcement: z.string().nullable(),
  similarWaiting: z.array(z.object({ ticketId: z.string(), ticketNo: z.number().int(), ticketLabel: z.string(), displayName: z.string(), similarity: z.number() })),
  secondIdentifierRequired: z.boolean(),
});
export type CallNextOutput = z.infer<typeof CallNextOutput>;

/* Case review (opt-in AI, advisory only) */

export const CaseReviewSubject = z.enum(['duplicate', 'consistency_flag']);
export type CaseReviewSubject = z.infer<typeof CaseReviewSubject>;
export const CaseReviewRecommendation = z.enum(['same_person', 'different_people', 'record_misattributed', 'needs_more_info']);

export const CaseReviewView = z.object({
  id: z.string(),
  recommendation: CaseReviewRecommendation,
  confidence: z.enum(['low', 'medium', 'high']),
  reasons: z.array(z.object({ text: z.string(), sourceRecordIds: z.array(z.string()) })),
  askPatient: z.array(z.string()),
  model: z.string(),
  promptVersion: z.string(),
  generatedAt: z.string(),
  createdAt: Iso,
});
export type CaseReviewView = z.infer<typeof CaseReviewView>;

export const CaseReviewInput = z.object({ subjectType: CaseReviewSubject, subjectId: Uuid }).strict();
export type CaseReviewInput = z.infer<typeof CaseReviewInput>;
export const CaseReviewOutput = z.object({
  review: CaseReviewView.nullable(),
  reason: z.enum(['disabled', 'timeout', 'refused', 'validation_failed', 'error', 'rate_limited']).nullable(),
});
export type CaseReviewOutput = z.infer<typeof CaseReviewOutput>;

/* Safety impact (real counts from the DB and audit log) */

export const ImpactQuery = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});
export type ImpactQuery = z.infer<typeof ImpactQuery>;

export const ImpactOutput = z.object({
  from: Iso.nullable(),
  to: Iso,
  watchdog: z.object({
    checks: z.number().int(),
    passes: z.number().int(),
    warnings: z.number().int(),
    blocks: z.number().int(),
    hardStops: z.number().int(),
    overrides: z.number().int(),
    wrongPatientCaught: z.number().int(),
    byRule: z.array(z.object({ ruleCode: z.string(), count: z.number().int() })),
  }),
  identity: z.object({
    verified: z.number().int(),
    failed: z.number().int(),
    overridden: z.number().int(),
    medianStepsToVerify: z.number().nullable(),
  }),
  /** Ward level only, never per person: share of today's identity checks that passed on the first attempt. */
  wardChecksToday: z.array(
    z.object({ wardId: z.string(), wardName: z.string(), checks: z.number().int(), firstTime: z.number().int(), firstTimeCheckRate: z.number().nullable() }),
  ),
  links: z.object({ confirmed: z.number().int(), rejected: z.number().int(), undone: z.number().int(), pending: z.number().int() }),
  duplicates: z.object({ flagged: z.number().int(), samePerson: z.number().int(), differentPeople: z.number().int(), pending: z.number().int() }),
  consistency: z.object({
    raised: z.number().int(),
    open: z.number().int(),
    resolved: z.number().int(),
    falseAlarm: z.number().int(),
    medianHoursToResolution: z.number().nullable(),
  }),
  queue: z.object({ calls: z.number().int(), callsWithSimilarNames: z.number().int() }),
  dataQuality: z.object({
    missingIdentifiers: z.array(
      z.object({
        group: z.string(),
        patients: z.number().int(),
        noNationalIdOrSha: z.number().int(),
        noPhone: z.number().int(),
        noDob: z.number().int(),
        noPhoto: z.number().int(),
      }),
    ),
    flagsByTouchpoint: z.array(z.object({ touchpoint: z.string(), raised: z.number().int(), open: z.number().int() })),
    flagsByRule: z.array(z.object({ ruleCode: z.string(), count: z.number().int() })),
  }),
  matcherEval: z
    .object({
      generatedAt: z.string().nullable(),
      dataset: z.string().nullable(),
      metrics: z.array(
        z.object({
          name: z.string(),
          precision: z.number().nullable(),
          recall: z.number().nullable(),
          f1: z.number().nullable(),
          hitRate: z.number().nullable(),
          cases: z.number().int().nullable(),
          note: z.string().nullable(),
        }),
      ),
      plantedCaught: z.array(z.object({ category: z.string(), planted: z.number().int(), caught: z.number().int() })),
      wrongAutomaticLinks: z.number().int().nullable(),
    })
    .nullable(),
});
export type ImpactOutput = z.infer<typeof ImpactOutput>;
