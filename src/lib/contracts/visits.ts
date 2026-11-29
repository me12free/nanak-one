import { z } from 'zod';
import { QueueTicket, QueueView } from './v11';

/* Outpatient visit flow (D52): one visit per patient per day through linked stage queues. */

const Uuid = z.string().uuid();
const Reason = z.string().trim().min(3).max(300);
const PointCode = z.string().regex(/^[A-Za-z0-9-]{2,20}$/).transform((s) => s.toUpperCase());

export const OpdStage = z.enum(['registration', 'triage', 'consultation', 'lab', 'pharmacy']);
export type OpdStage = z.infer<typeof OpdStage>;
export const OpdTarget = z.enum(['registration', 'triage', 'consultation', 'lab', 'pharmacy', 'done']);
export type OpdTarget = z.infer<typeof OpdTarget>;
export const OpdPriority = z.enum(['emergency', 'pregnant', 'elderly', 'disability', 'child_under5']);
export type OpdPriority = z.infer<typeof OpdPriority>;
export const VisitStatus = z.enum(['active', 'completed', 'left', 'cancelled']);
export type VisitStatus = z.infer<typeof VisitStatus>;

export const StaffTicket = QueueTicket.extend({
  visitId: z.string().nullable(),
  stage: OpdStage.nullable(),
  room: z.string().nullable(),
  priority: OpdPriority.nullable(),
  recallCount: z.number().int(),
  announceCount: z.number().int(),
  identityFailCount: z.number().int(),
  lastCalledAt: z.string().nullable(),
  startedAt: z.string().nullable(),
  missedAt: z.string().nullable(),
  arrivedAt: z.string(),
  waitedMinutes: z.number(),
  sex: z.string(),
  ageYears: z.number().int().nullable(),
  hasPhoto: z.boolean(),
  nextAction: z.string().nullable(),
  fromStage: OpdStage.nullable(),
  skipReason: z.string().nullable(),
  arrivalReason: z.string().nullable(),
  /** The newest identity check for this patient since the last call failed: the wrong person may have come forward. */
  lastCheckFailed: z.boolean(),
  similarActive: z.array(z.object({ ticketLabel: z.string(), displayName: z.string(), where: z.string() })),
});
export type StaffTicket = z.infer<typeof StaffTicket>;

export const StagePanel = z.object({
  waiting: z.number().int(),
  medianWaitMin: z.number().nullable(),
  longestWaitMin: z.number().nullable(),
  overTarget: z.boolean(),
  throughputPerHour: z.number().int(),
  missed: z.number().int(),
  served: z.number().int(),
  targetMin: z.number().int(),
});
export type StagePanel = z.infer<typeof StagePanel>;

export const FlowPoint = z.object({
  code: z.string(),
  name: z.string(),
  room: z.string().nullable(),
  stage: OpdStage.nullable(),
  waiting: z.number().int(),
  paused: z.boolean(),
});
export type FlowPoint = z.infer<typeof FlowPoint>;

export const FlowQueueView = QueueView.extend({
  name: z.string(),
  stage: OpdStage.nullable(),
  paused: z.object({ at: z.string(), reason: z.string().nullable() }).nullable(),
  panel: StagePanel,
  waiting: z.array(StaffTicket.extend({ similarNameWaiting: z.boolean() })),
  called: z.array(StaffTicket),
  inService: z.array(StaffTicket),
  missed: z.array(StaffTicket),
  points: z.array(FlowPoint),
  displayMode: z.enum(['ticket_only', 'ticket_first_name']),
  /** First names are withheld from the public display while similar names are waiting or called here. */
  displayNamesHidden: z.boolean(),
});
export type FlowQueueView = z.infer<typeof FlowQueueView>;

export const StartVisitInput = z
  .object({ patientId: Uuid, priority: OpdPriority.nullable().optional(), priorityNote: z.string().trim().max(200).optional() })
  .strict();
export type StartVisitInput = z.infer<typeof StartVisitInput>;

export const AdvanceInput = z.object({ to: OpdTarget, servicePoint: PointCode.optional(), reason: Reason.optional() }).strict();
export type AdvanceInput = z.infer<typeof AdvanceInput>;

export const TransferInput = z.object({ servicePoint: PointCode, reason: Reason }).strict();
export type TransferInput = z.infer<typeof TransferInput>;

export const ReasonInput = z.object({ reason: Reason }).strict();
export type ReasonInput = z.infer<typeof ReasonInput>;

export const OptionalReasonInput = z.object({ reason: Reason.optional() }).strict();
export type OptionalReasonInput = z.infer<typeof OptionalReasonInput>;

export const ArrivedInput = z.object({ verificationEventId: Uuid }).strict();
export type ArrivedInput = z.infer<typeof ArrivedInput>;

export const PriorityInput = z.object({ priority: OpdPriority.nullable(), note: z.string().trim().max(200).optional() }).strict();
export type PriorityInput = z.infer<typeof PriorityInput>;

export const PauseInput = z.object({ paused: z.boolean(), reason: z.string().trim().min(3).max(200).optional() }).strict();
export type PauseInput = z.infer<typeof PauseInput>;

export const QueueSettingsInput = z.object({ waitTargetMinutes: z.number().int().min(1).max(480) }).strict();
export type QueueSettingsInput = z.infer<typeof QueueSettingsInput>;

export const TicketActionOutput = z.object({
  ticket: StaffTicket,
  /** Ticket and room only, for the waiting area. */
  announcement: z.string().nullable(),
  message: z.string(),
  flagId: z.string().nullable().optional(),
});
export type TicketActionOutput = z.infer<typeof TicketActionOutput>;

export const VisitStageEntry = z.object({
  ticketId: z.string(),
  stage: OpdStage,
  servicePoint: z.string(),
  room: z.string().nullable(),
  status: z.string(),
  arrivedAt: z.string(),
  calledAt: z.string().nullable(),
  startedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
  waitMin: z.number(),
  serviceMin: z.number().nullable(),
  stageMin: z.number(),
  recallCount: z.number().int(),
  reason: z.string().nullable(),
});
export type VisitStageEntry = z.infer<typeof VisitStageEntry>;

export const VisitRow = z.object({
  id: z.string(),
  ticketLabel: z.string(),
  patient: z.object({ id: z.string(), displayName: z.string(), mrnTail: z.string() }),
  stage: OpdTarget,
  status: VisitStatus,
  priority: OpdPriority.nullable(),
  room: z.string().nullable(),
  ticketStatus: z.string().nullable(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  endReason: z.string().nullable(),
  timeInStageMin: z.number(),
  totalMin: z.number(),
  recallCount: z.number().int(),
  history: z.array(VisitStageEntry),
});
export type VisitRow = z.infer<typeof VisitRow>;

export const VisitsQuery = z
  .object({
    stage: OpdTarget.optional(),
    status: VisitStatus.optional(),
    priority: z.enum(['any']).optional(),
    q: z.string().trim().max(40).optional(),
  })
  .strict();
export type VisitsQuery = z.infer<typeof VisitsQuery>;

export const FlowStageStats = z.object({
  stage: OpdStage,
  label: z.string(),
  tickets: z.number().int(),
  medianWaitMin: z.number().nullable(),
  p90WaitMin: z.number().nullable(),
  medianServiceMin: z.number().nullable(),
  missed: z.number().int(),
  left: z.number().int(),
  waitingNow: z.number().int(),
  targetMin: z.number().int(),
});
export type FlowStageStats = z.infer<typeof FlowStageStats>;

export const FlowStats = z.object({
  from: z.string(),
  to: z.string(),
  visits: z.number().int(),
  completed: z.number().int(),
  left: z.number().int(),
  cancelled: z.number().int(),
  active: z.number().int(),
  medianTurnaroundMin: z.number().nullable(),
  p90TurnaroundMin: z.number().nullable(),
  stages: z.array(FlowStageStats),
  bottleneck: z.object({ stage: OpdStage, label: z.string(), medianWaitMin: z.number() }).nullable(),
  byHour: z.array(z.object({ hour: z.number().int(), arrivals: z.number().int() })),
});
export type FlowStats = z.infer<typeof FlowStats>;

export const VisitsOutput = z.object({ visits: z.array(VisitRow), stats: FlowStats, namesHidden: z.boolean() });
export type VisitsOutput = z.infer<typeof VisitsOutput>;

export const DisplayModeInput = z.object({ mode: z.enum(['ticket_only', 'ticket_first_name']) }).strict();
export type DisplayModeInput = z.infer<typeof DisplayModeInput>;
