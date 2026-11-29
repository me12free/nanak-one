import { z } from 'zod';
import {
  Action,
  AdapterId,
  AgeBand,
  AiFallbackReason,
  Band,
  DobPrecision,
  ErrorCode,
  FlagSeverity,
  GuardianRelation,
  IdFlag,
  NoPhotoReason,
  IdMethod,
  LinkMethod,
  LinkStatus,
  NameAlertReason,
  OrderActionKind,
  OrderKind,
  OrderStatus,
  Origin,
  PhotoMime,
  Role,
  RuleCode,
  Sex,
  StepOutcome,
  VerifContext,
  VerifEntry,
  VerifResult,
  WatchdogVerdict,
} from './enums';
import {
  AiExplanation,
  AiSummary,
  Condition,
  FeatureResult,
  FlagEvidence,
  IdPlan,
  Medication,
  Note,
  Observation,
  StructuredSummary,
} from './engine';

const Uuid = z.uuid();
const IsoDateTime = z.string();
const Reason = (min: number, max: number) => z.string().trim().min(min).max(max);

export const ApiError = z.object({ error: z.object({ code: ErrorCode, message: z.string(), requestId: z.string().optional() }) });
export type ApiError = z.infer<typeof ApiError>;

export const IdParams = z.object({ id: Uuid });
export const WardParams = z.object({ wardId: Uuid });
export const TokenParams = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) });
export const WristbandPayloadParams = z.object({ token: z.string().max(100) });

export const UserRef = z.object({ id: z.string(), displayName: z.string(), role: Role });
export type UserRef = z.infer<typeof UserRef>;

/* 1-3 auth */

export const LoginInput = z.object({ username: z.string().trim().toLowerCase().min(1).max(64), password: z.string().min(1).max(256) }).strict();
export type LoginInput = z.infer<typeof LoginInput>;

export const DEMO_LOGIN_ROLES = ['nurse', 'doctor', 'records_clerk', 'lab', 'pharmacist', 'admin', 'auditor'] as const;
export const DemoLoginInput = z.object({ role: z.enum(DEMO_LOGIN_ROLES) }).strict();
export type DemoLoginInput = z.infer<typeof DemoLoginInput>;

export const SessionUser = z.object({
  id: z.string(),
  username: z.string(),
  displayName: z.string(),
  role: Role,
  mustChangePassword: z.boolean(),
});
export type SessionUser = z.infer<typeof SessionUser>;

export const LoginOutput = z.object({ user: SessionUser });
export type LoginOutput = z.infer<typeof LoginOutput>;

export const MeOutput = z.object({ user: SessionUser, permissions: z.array(Action), aiEnabled: z.boolean() });
export type MeOutput = z.infer<typeof MeOutput>;

export const HealthOutput = z.object({ ok: z.literal(true) });

/* 5-6 wards */

export const WardListItem = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  occupiedBeds: z.number().int(),
  alertCount: z.number().int(),
  dueOrders: z.number().int(),
});
export type WardListItem = z.infer<typeof WardListItem>;
export const WardListOutput = z.array(WardListItem);

export const NameAlert = z.object({
  groupId: z.string(),
  reason: NameAlertReason,
  others: z.array(z.object({ patientId: z.string(), displayName: z.string(), bedLabel: z.string().nullable() })),
});
export type NameAlert = z.infer<typeof NameAlert>;

export const BoardPatient = z.object({
  id: z.string(),
  displayName: z.string(),
  initials: z.string(),
  hasPhoto: z.boolean(),
  mrnTail: z.string(),
  ageYears: z.number().nullable(),
  ageBand: AgeBand,
  sex: Sex,
  primaryDiagnosis: z.string().nullable(),
  idFlags: z.array(IdFlag),
  isTemporary: z.boolean(),
});
export type BoardPatient = z.infer<typeof BoardPatient>;

export const BoardBed = z.object({
  bedLabel: z.string(),
  admissionId: z.string(),
  admittedAt: IsoDateTime,
  patient: BoardPatient,
  nameAlert: NameAlert.nullable(),
  pendingReviewCount: z.number().int(),
  dueOrderCount: z.number().int(),
  openFlagCount: z.number().int(),
  recentMove: z
    .object({ fromWard: z.string(), fromBed: z.string(), toWard: z.string(), toBed: z.string(), movedAt: IsoDateTime, reason: z.string() })
    .nullable()
    .optional(),
});
export type BoardBed = z.infer<typeof BoardBed>;

export const WardBoard = z.object({
  ward: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  beds: z.array(BoardBed),
});
export type WardBoard = z.infer<typeof WardBoard>;

/* 7-8, 10 patients */

export const PatientSearchQuery = z.object({
  q: z.string().trim().min(2).max(100),
  dob: z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type PatientSearchQuery = z.infer<typeof PatientSearchQuery>;

export const PatientSearchItem = z.object({
  id: z.string(),
  displayName: z.string(),
  mrn: z.string(),
  ageYears: z.number().nullable(),
  sex: Sex,
  wardBed: z.string().nullable(),
  nameAlert: z.object({ groupId: z.string(), reason: NameAlertReason }).nullable(),
});
export type PatientSearchItem = z.infer<typeof PatientSearchItem>;
export const PatientSearchOutput = z.array(PatientSearchItem);

export const Guardian = z.object({
  id: z.string(),
  name: z.string(),
  relation: GuardianRelation,
  guardianPatientId: z.string().nullable(),
  mrnTail: z.string().nullable(),
  phoneMasked: z.string().nullable(),
  isPrimary: z.boolean(),
});
export type Guardian = z.infer<typeof Guardian>;

export const IdProfileView = z.object({ flags: z.array(IdFlag), guardians: z.array(Guardian), noPhotoReason: NoPhotoReason.nullable().optional() });
export type IdProfileView = z.infer<typeof IdProfileView>;

export const PatientAdmission = z.object({
  id: z.string(),
  wardId: z.string(),
  wardCode: z.string(),
  wardName: z.string(),
  bedLabel: z.string(),
  admittedAt: IsoDateTime,
  attending: z.string().nullable(),
  primaryDiagnosis: z.string().nullable(),
});
export type PatientAdmission = z.infer<typeof PatientAdmission>;

export const ActiveVerification = z.object({ validUntil: IsoDateTime, context: VerifContext, result: VerifResult });
export type ActiveVerification = z.infer<typeof ActiveVerification>;

export const PatientDetail = z.object({
  id: z.string(),
  mrn: z.string(),
  givenName: z.string(),
  middleNames: z.string().nullable(),
  familyName: z.string(),
  otherNames: z.array(z.string()),
  displayName: z.string(),
  dob: z.string().nullable(),
  dobPrecision: DobPrecision,
  ageYears: z.number().nullable(),
  ageBand: AgeBand,
  sex: Sex,
  isTemporary: z.boolean(),
  phoneMasked: z.string().nullable(),
  nationalIdMasked: z.string().nullable(),
  shaMasked: z.string().nullable(),
  admission: PatientAdmission.nullable(),
  nameAlert: NameAlert.nullable(),
  idProfile: IdProfileView,
  hasPhoto: z.boolean(),
  wristband: z.object({ issuedAt: IsoDateTime }).nullable(),
  verification: ActiveVerification.nullable(),
  verificationRequired: z.boolean(),
});
export type PatientDetail = z.infer<typeof PatientDetail>;

export const RevealInput = z.object({ reason: Reason(5, 200) }).strict();
export type RevealInput = z.infer<typeof RevealInput>;
export const RevealOutput = z.object({ phone: z.string().nullable(), nationalId: z.string().nullable(), shaNumber: z.string().nullable() });
export type RevealOutput = z.infer<typeof RevealOutput>;

/* 11-12 records */

export const RecordCard = z.object({
  id: z.string(),
  origin: Origin,
  title: z.string(),
  recordedAt: IsoDateTime,
  linkId: z.string(),
  linkMethod: LinkMethod,
  confirmedAt: IsoDateTime.nullable(),
  confirmedBy: z.string().nullable(),
  counts: z.object({ observations: z.number().int(), conditions: z.number().int(), medications: z.number().int(), notes: z.number().int() }),
  highlights: z.array(z.string()),
});
export type RecordCard = z.infer<typeof RecordCard>;

export const PendingReviewItem = z.object({
  linkId: z.string(),
  sourceRecordId: z.string(),
  origin: Origin,
  title: z.string(),
  recordedAt: IsoDateTime,
  band: Band,
  score: z.number().int(),
});
export type PendingReviewItem = z.infer<typeof PendingReviewItem>;

export const PatientRecordsOutput = z.object({ confirmed: z.array(RecordCard), pendingReview: z.array(PendingReviewItem) });
export type PatientRecordsOutput = z.infer<typeof PatientRecordsOutput>;

export const RecordIdentity = z.object({
  rawName: z.string(),
  rawDob: z.string().nullable(),
  parsedDob: z.string().nullable(),
  dobPrecision: DobPrecision,
  sex: Sex,
  phoneMasked: z.string().nullable(),
  nationalIdMasked: z.string().nullable(),
  shaMasked: z.string().nullable(),
});
export type RecordIdentity = z.infer<typeof RecordIdentity>;

export const RecordOrder = z.object({
  id: z.string(),
  kind: OrderKind,
  code: z.string(),
  display: z.string(),
  dose: z.string().nullable(),
  route: z.string().nullable(),
  frequency: z.string().nullable(),
  orderedAt: IsoDateTime,
  dueAt: IsoDateTime.nullable(),
  status: OrderStatus,
});
export type RecordOrder = z.infer<typeof RecordOrder>;

export const SourceRecordDetail = z.object({
  id: z.string(),
  origin: Origin,
  originRef: z.string(),
  title: z.string(),
  recordedAt: IsoDateTime,
  receivedAt: IsoDateTime,
  identity: RecordIdentity,
  confirmedPatientId: z.string().nullable(),
  clinical: z
    .object({
      observations: z.array(Observation),
      conditions: z.array(Condition),
      medications: z.array(Medication),
      notes: z.array(Note),
      order: RecordOrder.nullable(),
    })
    .nullable(),
});
export type SourceRecordDetail = z.infer<typeof SourceRecordDetail>;

/* 13-14 summary */

export const SummaryOutput = z.object({
  structured: StructuredSummary,
  ai: AiSummary.nullable(),
  aiStale: z.boolean(),
  aiAvailable: z.boolean(),
  pendingReviewCount: z.number().int(),
});
export type SummaryOutput = z.infer<typeof SummaryOutput>;

export const EmptyInput = z.object({}).strict();

export const AiFallback = z.object({ fallback: z.literal(true), reason: AiFallbackReason });
export type AiFallback = z.infer<typeof AiFallback>;
export const AiSummaryOutput = z.union([z.object({ ai: AiSummary }), AiFallback]);
export type AiSummaryOutput = z.infer<typeof AiSummaryOutput>;

/* 15-21 links and matching */

export const LinkRecordSide = z.object({
  id: z.string(),
  origin: Origin,
  originRef: z.string(),
  title: z.string(),
  recordedAt: IsoDateTime,
  rawName: z.string(),
  rawDob: z.string().nullable(),
  dobPrecision: DobPrecision,
  sex: Sex,
  phoneMasked: z.string().nullable(),
  nationalIdMasked: z.string().nullable(),
  shaMasked: z.string().nullable(),
});
export type LinkRecordSide = z.infer<typeof LinkRecordSide>;

export const LinkPatientSide = z.object({
  id: z.string(),
  mrn: z.string(),
  displayName: z.string(),
  dob: z.string().nullable(),
  dobPrecision: DobPrecision,
  sex: Sex,
  wardBed: z.string().nullable(),
  phoneMasked: z.string().nullable(),
  nationalIdMasked: z.string().nullable(),
  shaMasked: z.string().nullable(),
  hasPhoto: z.boolean(),
});
export type LinkPatientSide = z.infer<typeof LinkPatientSide>;

export const LinkItem = z.object({
  id: z.string(),
  status: LinkStatus,
  score: z.number().int(),
  band: Band,
  version: z.number().int(),
  features: z.array(FeatureResult),
  conflicts: z.array(z.string()),
  engineVersion: z.string(),
  method: LinkMethod,
  suggestedAt: IsoDateTime,
  suggestedBy: z.object({ id: z.string(), displayName: z.string() }).nullable(),
  decidedAt: IsoDateTime.nullable(),
  decidedBy: z.object({ id: z.string(), displayName: z.string() }).nullable(),
  decisionReason: z.string().nullable(),
  undoneAt: IsoDateTime.nullable(),
  undoReason: z.string().nullable(),
  sourceRecord: LinkRecordSide,
  patient: LinkPatientSide,
});
export type LinkItem = z.infer<typeof LinkItem>;

export const LinkQueueQuery = z.object({
  band: Band.optional(),
  wardId: Uuid.optional(),
  cursor: z.string().max(200).optional(),
});
export type LinkQueueQuery = z.infer<typeof LinkQueueQuery>;
export const LinkQueueOutput = z.object({ items: z.array(LinkItem), nextCursor: z.string().nullable() });
export type LinkQueueOutput = z.infer<typeof LinkQueueOutput>;

export const LinkHistoryEntry = z.object({
  at: IsoDateTime,
  action: z.string(),
  actor: z.object({ id: z.string(), displayName: z.string() }).nullable(),
  reason: z.string().nullable(),
});
export type LinkHistoryEntry = z.infer<typeof LinkHistoryEntry>;

export const LinkDetail = LinkItem.extend({
  otherOpenCandidates: z.array(
    z.object({ linkId: z.string(), patientId: z.string(), displayName: z.string(), mrn: z.string(), score: z.number().int(), band: Band, status: LinkStatus }),
  ),
  confirmedElsewhere: z.object({ linkId: z.string(), patientId: z.string(), displayName: z.string(), mrn: z.string() }).nullable(),
  history: z.array(LinkHistoryEntry),
});
export type LinkDetail = z.infer<typeof LinkDetail>;

export const CONFIRM_IDENTIFIER_KINDS = ['dob', 'mrn_last4', 'phone_last4', 'national_id'] as const;
export const ConfirmIdentifier = z.object({ kind: z.enum(CONFIRM_IDENTIFIER_KINDS), value: z.string().trim().min(1).max(32) }).strict();
export type ConfirmIdentifier = z.infer<typeof ConfirmIdentifier>;
/**
 * Identifiers the clerk read from the incoming record, all different. Required when the patient is in a name-alert
 * group: two, or one plus a reason when the patient has only one identifier on file (an unidentified patient).
 */
export const ConfirmIdentifiers = z
  .array(ConfirmIdentifier)
  .min(1)
  .max(2)
  .refine((a) => new Set(a.map((i) => i.kind)).size === a.length, { message: 'Use different identifiers.' });
export const ConfirmLinkInput = z
  .object({ expectedVersion: z.number().int().min(1), reason: Reason(0, 200).optional(), identifiers: ConfirmIdentifiers.optional() })
  .strict();
export type ConfirmLinkInput = z.infer<typeof ConfirmLinkInput>;
export const RejectLinkInput = z.object({ expectedVersion: z.number().int().min(1), reason: Reason(3, 200) }).strict();
export type RejectLinkInput = z.infer<typeof RejectLinkInput>;
export const UndoLinkInput = RejectLinkInput;
export type UndoLinkInput = RejectLinkInput;
export const UndoLinkOutput = z.object({ undone: LinkItem, requeued: LinkItem });
export type UndoLinkOutput = z.infer<typeof UndoLinkOutput>;

export const SuggestLinkInput = z.object({ sourceRecordId: Uuid, patientId: Uuid, note: Reason(0, 200).optional() }).strict();
export type SuggestLinkInput = z.infer<typeof SuggestLinkInput>;

export const MatchingRunInput = z.object({ sourceRecordIds: z.array(Uuid).max(500).optional() }).strict();
export type MatchingRunInput = z.infer<typeof MatchingRunInput>;
export const MatchingRunOutput = z.object({ scanned: z.number().int(), created: z.number().int() });
export type MatchingRunOutput = z.infer<typeof MatchingRunOutput>;

/* 22-23 audit */

const AuditDetailValue = z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.string())]);
export const AuditDetails = z.record(z.string(), AuditDetailValue);
export type AuditDetails = z.infer<typeof AuditDetails>;

export const AuditEntry = z.object({
  id: z.string(),
  at: IsoDateTime,
  actor: z.object({ id: z.string(), displayName: z.string(), role: Role }).nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  patientId: z.string().nullable(),
  details: AuditDetails,
  requestId: z.string().nullable(),
});
export type AuditEntry = z.infer<typeof AuditEntry>;

export const AuditQuery = z.object({
  patientId: Uuid.optional(),
  actorId: Uuid.optional(),
  action: z.string().max(64).regex(/^[a-z_.]+$/).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  cursor: z.string().regex(/^\d+$/).optional(),
});
export type AuditQuery = z.infer<typeof AuditQuery>;
export const AuditListOutput = z.object({ items: z.array(AuditEntry), nextCursor: z.string().nullable() });
export type AuditListOutput = z.infer<typeof AuditListOutput>;
export const AuditVerifyOutput = z.object({ ok: z.boolean(), checked: z.number().int(), firstBrokenId: z.string().nullable() });
export type AuditVerifyOutput = z.infer<typeof AuditVerifyOutput>;

/* 24-26 users */

export const UserSummary = z.object({
  id: z.string(),
  username: z.string(),
  displayName: z.string(),
  role: Role,
  active: z.boolean(),
  lockedUntil: IsoDateTime.nullable(),
  mustChangePassword: z.boolean(),
  createdAt: IsoDateTime,
});
export type UserSummary = z.infer<typeof UserSummary>;
export const UserListOutput = z.array(UserSummary);

const Username = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/);
const NewPassword = z.string().min(12).max(256);

export const CreateUserInput = z
  .object({ username: Username, displayName: z.string().trim().min(2).max(80), role: Role, password: NewPassword })
  .strict();
export type CreateUserInput = z.infer<typeof CreateUserInput>;

export const UpdateUserInput = z
  .object({
    displayName: z.string().trim().min(2).max(80).optional(),
    role: Role.optional(),
    active: z.boolean().optional(),
    password: NewPassword.optional(),
    unlock: z.literal(true).optional(),
  })
  .strict();
export type UpdateUserInput = z.infer<typeof UpdateUserInput>;

/* 27-29 identity */

export const IdPlanQuery = z.object({ context: VerifContext });
export type IdPlanQuery = z.infer<typeof IdPlanQuery>;
export const IdPlanOutput = IdPlan;

export const VerificationStep = z
  .object({
    method: IdMethod,
    value: z.string().trim().max(100).optional(),
    name: z.string().trim().max(120).optional(),
    dob: z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/).optional(),
    guardianName: z.string().trim().max(120).optional(),
    attest: z.boolean().optional(),
    secondStaff: z.object({ username: z.string().trim().toLowerCase().min(1).max(64), password: z.string().min(1).max(256) }).strict().optional(),
  })
  .strict();
export type VerificationStep = z.infer<typeof VerificationStep>;

export const VerificationInput = z
  .object({
    context: VerifContext,
    orderId: Uuid.optional(),
    entry: VerifEntry,
    steps: z.array(VerificationStep).max(8),
    override: z.object({ reason: Reason(10, 300) }).strict().optional(),
  })
  .strict();
export type VerificationInput = z.infer<typeof VerificationInput>;

/** Shown to the patient only after a passed check, so the expected answers never reach the browser before it. */
export const ConfirmCardOutput = z.object({ firstName: z.string(), birthYear: z.string().nullable(), photoUrl: z.string().nullable(), isMinor: z.boolean() });
export type ConfirmCardOutput = z.infer<typeof ConfirmCardOutput>;
export const PatientConfirmInput = z.object({ answer: z.enum(['yes', 'no']) }).strict();
export type PatientConfirmInput = z.infer<typeof PatientConfirmInput>;
export const PatientConfirmOutput = z.object({ verificationId: z.string(), answer: z.enum(['yes', 'no']), verificationValid: z.boolean(), flagId: z.string().nullable() });
export type PatientConfirmOutput = z.infer<typeof PatientConfirmOutput>;
export const VerificationParams = z.object({ id: Uuid, vid: Uuid });
export const BreakGlassInput = z.object({ reason: z.string().trim().min(10).max(300) }).strict();
export type BreakGlassInput = z.infer<typeof BreakGlassInput>;
export const BreakGlassOutput = z.object({ grantId: z.string(), expiresAt: IsoDateTime });
export type BreakGlassOutput = z.infer<typeof BreakGlassOutput>;

export const VerificationOutput = z.object({
  verificationEventId: z.string(),
  result: VerifResult,
  passes: z.number().int(),
  requiredPasses: z.number().int(),
  stepOutcomes: z.array(z.object({ method: IdMethod, outcome: StepOutcome })),
  validUntil: IsoDateTime,
});
export type VerificationOutput = z.infer<typeof VerificationOutput>;

export const IdProfileInput = z
  .object({
    flags: z.array(IdFlag).max(9),
    noPhotoReason: NoPhotoReason.nullable().optional(),
    guardians: z
      .array(
        z
          .object({
            id: Uuid.optional(),
            guardianPatientId: Uuid.nullable().optional(),
            guardianName: z.string().trim().min(2).max(120),
            relation: GuardianRelation,
            phone: z.string().trim().max(20).optional(),
            isPrimary: z.boolean(),
          })
          .strict(),
      )
      .max(6)
      .optional(),
  })
  .strict();
export type IdProfileInput = z.infer<typeof IdProfileInput>;

/* 30-33 photos and wristbands */

export const PhotoUploadInput = z
  .object({
    mime: PhotoMime,
    dataBase64: z.string().max(409_600).regex(/^[A-Za-z0-9+/]+={0,2}$/),
    consentRecorded: z.literal(true),
  })
  .strict();
export type PhotoUploadInput = z.infer<typeof PhotoUploadInput>;
export const PhotoUploadOutput = z.object({ photoId: z.string() });

export const WristbandInput = z.object({ reason: Reason(0, 200).optional() }).strict();
export type WristbandInput = z.infer<typeof WristbandInput>;
export const WristbandOutput = z.object({ wristbandId: z.string(), qrSvg: z.string(), payload: z.string() });
export type WristbandOutput = z.infer<typeof WristbandOutput>;
export const WristbandScanOutput = z.object({ patientId: z.string() });
export type WristbandScanOutput = z.infer<typeof WristbandScanOutput>;

/* 34-37 orders and watchdog */

export const OrdersQuery = z.object({
  patientId: Uuid.optional(),
  wardId: Uuid.optional(),
  status: z.enum(['due', 'active', 'all']).default('due'),
});
export type OrdersQuery = z.infer<typeof OrdersQuery>;

export const OrderListItem = z.object({
  id: z.string(),
  kind: OrderKind,
  code: z.string(),
  display: z.string(),
  dose: z.string().nullable(),
  route: z.string().nullable(),
  frequency: z.string().nullable(),
  orderedAt: IsoDateTime,
  dueAt: IsoDateTime.nullable(),
  status: OrderStatus,
  patient: z.object({ id: z.string(), displayName: z.string(), bedLabel: z.string().nullable(), mrnTail: z.string() }).nullable(),
  identityUnresolved: z.boolean(),
});
export type OrderListItem = z.infer<typeof OrderListItem>;
export const OrderListOutput = z.array(OrderListItem);

export const WatchdogFlag = z.object({
  id: z.string(),
  ruleCode: RuleCode,
  severity: FlagSeverity,
  message: z.string(),
  evidence: FlagEvidence,
  aiExplanation: AiExplanation.nullable(),
});
export type WatchdogFlag = z.infer<typeof WatchdogFlag>;

export const WatchdogRun = z.object({
  runId: z.string(),
  verdict: WatchdogVerdict,
  flags: z.array(WatchdogFlag),
  presentPatientId: z.string(),
  verificationEventId: z.string(),
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
  acknowledged: z.boolean(),
  overridden: z.object({ by: z.string(), reason: z.string(), at: IsoDateTime }).nullable(),
});
export type WatchdogRun = z.infer<typeof WatchdogRun>;

export const OrderActionView = z.object({
  id: z.string(),
  action: OrderActionKind,
  notes: z.string().nullable(),
  performedBy: z.string(),
  performedAt: IsoDateTime,
  watchdogRunId: z.string(),
});
export type OrderActionView = z.infer<typeof OrderActionView>;

export const OrderDetail = OrderListItem.extend({
  indicationText: z.string().nullable(),
  orderedByName: z.string().nullable(),
  sourceRecordId: z.string(),
  lastRun: WatchdogRun.nullable(),
  actions: z.array(OrderActionView),
});
export type OrderDetail = z.infer<typeof OrderDetail>;

export const OrderCheckInput = z.object({ presentPatientId: Uuid, verificationEventId: Uuid }).strict();
export type OrderCheckInput = z.infer<typeof OrderCheckInput>;
export const OrderCheckOutput = z.object({
  runId: z.string(),
  verdict: WatchdogVerdict,
  flags: z.array(WatchdogFlag),
  expiresAt: IsoDateTime,
});
export type OrderCheckOutput = z.infer<typeof OrderCheckOutput>;

export const OrderActionInput = z
  .object({
    watchdogRunId: Uuid,
    verificationEventId: Uuid,
    action: OrderActionKind,
    acknowledgeWarn: z.literal(true).optional(),
    override: z.object({ reason: Reason(10, 300) }).strict().optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();
export type OrderActionInput = z.infer<typeof OrderActionInput>;
export const OrderActionOutput = z.object({ actionId: z.string() });
export type OrderActionOutput = z.infer<typeof OrderActionOutput>;

/* 38-39 watchdog explain and review */

export const ExplainOutput = z.union([z.object({ explanation: AiExplanation }), AiFallback]);
export type ExplainOutput = z.infer<typeof ExplainOutput>;

export const OverridesQuery = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  cursor: z.string().max(200).optional(),
});
export type OverridesQuery = z.infer<typeof OverridesQuery>;

export const OverrideItem = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('watchdog'),
    runId: z.string(),
    order: z.object({ id: z.string(), kind: OrderKind, display: z.string() }),
    patientId: z.string(),
    patientMrnTail: z.string(),
    verdict: WatchdogVerdict,
    flags: z.array(z.object({ ruleCode: RuleCode, severity: FlagSeverity, message: z.string() })),
    overriddenBy: z.object({ id: z.string(), displayName: z.string() }),
    reason: z.string(),
    at: IsoDateTime,
  }),
  z.object({
    type: z.literal('identity'),
    verificationEventId: z.string(),
    patientId: z.string(),
    patientMrnTail: z.string(),
    context: VerifContext,
    passes: z.number().int(),
    requiredPasses: z.number().int(),
    overriddenBy: z.object({ id: z.string(), displayName: z.string() }),
    reason: z.string(),
    at: IsoDateTime,
  }),
]);
export type OverrideItem = z.infer<typeof OverrideItem>;
export const OverridesOutput = z.object({ items: z.array(OverrideItem), nextCursor: z.string().nullable() });
export type OverridesOutput = z.infer<typeof OverridesOutput>;

/* 40 import */

export const ImportInput = z
  .object({
    adapter: AdapterId,
    mapping: z.record(z.string().max(64), z.string().max(64)).optional(),
    payload: z.string().min(1).max(5 * 1024 * 1024),
  })
  .strict();
export type ImportInput = z.infer<typeof ImportInput>;

export const ImportResult = z.object({
  batchId: z.string(),
  received: z.number().int(),
  inserted: z.number().int(),
  duplicates: z.number().int(),
  rejected: z.array(z.object({ line: z.number().int(), error: z.string() })),
  matchingCreated: z.number().int(),
});
export type ImportResult = z.infer<typeof ImportResult>;
