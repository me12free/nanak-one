export const STAGES = ['registration', 'triage', 'consultation', 'lab', 'pharmacy'] as const;
export type Stage = (typeof STAGES)[number];
export type StageTarget = Stage | 'done';

export const STAGE_LABEL: Record<Stage, string> = {
  registration: 'Registration',
  triage: 'Triage',
  consultation: 'Consultation',
  lab: 'Laboratory',
  pharmacy: 'Pharmacy',
};

export const STAGE_LABEL_SW: Record<Stage, string> = {
  registration: 'Usajili',
  triage: 'Vipimo vya awali',
  consultation: 'Kuonana na daktari',
  lab: 'Maabara',
  pharmacy: 'Duka la dawa',
};

export const PRIORITIES = ['emergency', 'pregnant', 'elderly', 'disability', 'child_under5'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const PRIORITY_LABEL: Record<Priority, string> = {
  emergency: 'Emergency',
  pregnant: 'Pregnant',
  elderly: 'Elderly 65+',
  disability: 'Disability',
  child_under5: 'Child under 5',
};

/** A patient called this many times without coming forward is marked missed. */
export const MAX_RECALLS = 3;
/** "Not here" and "Return to queue" put the ticket back this many places behind the head of the line. */
export const RECALL_PLACES = 3;
export const DEFAULT_WAIT_TARGET_MIN = 30;

/** The hospital's usual OPD path. Anything else is allowed only with a recorded reason. */
const USUAL_NEXT: Record<Stage, StageTarget[]> = {
  registration: ['triage'],
  triage: ['consultation'],
  consultation: ['lab', 'pharmacy', 'done'],
  lab: ['consultation'],
  pharmacy: ['done'],
};

export function usualNext(from: Stage): StageTarget[] {
  return USUAL_NEXT[from];
}

export function isUsualStep(from: Stage, to: StageTarget): boolean {
  return USUAL_NEXT[from].includes(to);
}

export type TicketState = 'waiting' | 'called' | 'in_service' | 'served' | 'no_show' | 'missed' | 'transferred' | 'left' | 'cancelled';

export const OPEN_STATES: readonly TicketState[] = ['waiting', 'called', 'in_service', 'missed'];

export type TicketAction =
  | 'call'
  | 'skip_call'
  | 'recall'
  | 'not_here'
  | 'return'
  | 'arrived'
  | 'identity_failed'
  | 'advance'
  | 'transfer'
  | 'left'
  | 'cancel'
  | 'priority';

const FROM: Record<TicketAction, readonly TicketState[]> = {
  call: ['waiting'],
  skip_call: ['waiting'],
  recall: ['called'],
  not_here: ['called'],
  return: ['missed'],
  arrived: ['called'],
  identity_failed: ['called', 'in_service'],
  advance: ['in_service'],
  transfer: ['waiting', 'called', 'in_service', 'missed'],
  left: ['waiting', 'called', 'missed'],
  cancel: ['waiting', 'called', 'in_service', 'missed'],
  priority: ['waiting', 'called', 'in_service', 'missed'],
};

export function canDo(action: TicketAction, state: TicketState): boolean {
  return FROM[action].includes(state);
}

const STATE_WORD: Record<TicketState, string> = {
  waiting: 'waiting',
  called: 'called',
  in_service: 'being seen',
  served: 'already done',
  no_show: 'closed as no show',
  missed: 'missed',
  transferred: 'transferred',
  left: 'closed: left without being seen',
  cancelled: 'cancelled',
};

export function stateWord(s: TicketState): string {
  return STATE_WORD[s];
}

/** After "Not here": back to waiting a few places down, or missed once the recall limit is reached. */
export function afterNotHere(recallCount: number): { status: 'waiting' | 'missed'; recallCount: number } {
  const next = recallCount + 1;
  return { status: next >= MAX_RECALLS ? 'missed' : 'waiting', recallCount: next };
}

export interface Placed {
  pos: number;
  priority: boolean;
}

/**
 * Sort key that puts a ticket `places` behind the head of `line` (the other waiting tickets, in order).
 * With a shorter line the ticket goes last; with an empty line it keeps `fallback`.
 */
export function positionAfter(line: Placed[], places: number, fallback: number): number {
  if (line.length === 0) return fallback;
  if (line.length <= places) return line[line.length - 1].pos + 1;
  return (line[places - 1].pos + line[places].pos) / 2;
}

/** Priority tickets go behind earlier priority tickets and ahead of everyone else. */
export function priorityPosition(line: Placed[], fallback: number): number {
  const firstNormal = line.findIndex((t) => !t.priority);
  if (firstNormal < 0) return line.length ? line[line.length - 1].pos + 1 : fallback;
  if (firstNormal === 0) return line[0].pos - 1;
  return (line[firstNormal - 1].pos + line[firstNormal].pos) / 2;
}

export function endPosition(line: Placed[], fallback: number): number {
  return line.length ? Math.max(fallback, line[line.length - 1].pos + 1) : fallback;
}

/** Age-based priorities must agree with the date of birth on file when there is one. */
export function priorityProblem(p: Priority, ageYears: number | null, sex: string): string | null {
  if (p === 'elderly' && ageYears !== null && ageYears < 65) return 'Elderly priority is for patients aged 65 or over.';
  if (p === 'child_under5' && ageYears !== null && ageYears >= 5) return 'Child priority is for children under 5.';
  if (p === 'pregnant' && sex === 'male') return 'Pregnancy priority does not fit the sex on file.';
  return null;
}

export function ageInYears(dob: string | null, precision: string, now: Date): number | null {
  if (!dob || precision === 'unknown') return null;
  const [y, m, d] = dob.slice(0, 10).split('-').map(Number);
  let age = now.getUTCFullYear() - y;
  const md = (now.getUTCMonth() + 1) * 100 + now.getUTCDate();
  if (md < m * 100 + d) age -= 1;
  return Math.max(0, age);
}

export function minutesBetween(a: Date | null, b: Date | null): number | null {
  if (!a || !b) return null;
  return Math.max(0, Math.round(((b.getTime() - a.getTime()) / 60000) * 10) / 10);
}

export interface TicketTimes {
  arrivedAt: Date;
  calledAt: Date | null;
  startedAt: Date | null;
  closedAt: Date | null;
}

/** Wait is arrival to first call; service is identity confirmed (or call) to done; stage time is arrival to done. */
export function timesOf(t: TicketTimes, now: Date): { waitMin: number; serviceMin: number | null; stageMin: number } {
  return {
    waitMin: minutesBetween(t.arrivedAt, t.calledAt ?? now) ?? 0,
    serviceMin: t.closedAt ? minutesBetween(t.startedAt ?? t.calledAt, t.closedAt) : null,
    stageMin: minutesBetween(t.arrivedAt, t.closedAt ?? now) ?? 0,
  };
}

export function quantile(values: number[], q: number): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const i = (s.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  const v = s[lo] + (s[hi] - s[lo]) * (i - lo);
  return Math.round(v * 10) / 10;
}

export interface StageTicket extends TicketTimes {
  status: TicketState;
}

export interface StagePanel {
  waiting: number;
  medianWaitMin: number | null;
  longestWaitMin: number | null;
  overTarget: boolean;
  throughputPerHour: number;
  missed: number;
  served: number;
  targetMin: number;
}

/** Live figures for one stage or room today. */
export function stagePanel(tickets: StageTicket[], now: Date, targetMin: number): StagePanel {
  const waiting = tickets.filter((t) => t.status === 'waiting');
  const waits = tickets.filter((t) => t.calledAt).map((t) => minutesBetween(t.arrivedAt, t.calledAt) ?? 0);
  const current = waiting.map((t) => minutesBetween(t.arrivedAt, now) ?? 0);
  const longest = current.length ? Math.max(...current) : null;
  const hourAgo = now.getTime() - 3_600_000;
  const served = tickets.filter((t) => t.status === 'served');
  return {
    waiting: waiting.length,
    medianWaitMin: quantile([...waits, ...current], 0.5),
    longestWaitMin: longest === null ? null : Math.round(longest),
    overTarget: longest !== null && longest > targetMin,
    throughputPerHour: served.filter((t) => t.closedAt && t.closedAt.getTime() >= hourAgo).length,
    missed: tickets.filter((t) => t.status === 'missed').length,
    served: served.length,
    targetMin,
  };
}

/** Bottleneck: the stage with the highest median wait, if any stage has data. */
export function bottleneck<T extends { stage: Stage; medianWaitMin: number | null }>(rows: T[]): T | null {
  return rows.filter((r) => r.medianWaitMin !== null).sort((a, b) => (b.medianWaitMin ?? 0) - (a.medianWaitMin ?? 0))[0] ?? null;
}

export function nextActionFor(stage: Stage, returningFromLab: boolean): string {
  switch (stage) {
    case 'registration':
      return 'Confirm biodata and the file, then send to triage';
    case 'triage':
      return 'Take vital signs, then send to a consultation room';
    case 'consultation':
      return returningFromLab ? 'Back from the lab: review the results' : 'See the doctor; order tests or prescribe';
    case 'lab':
      return 'Collect the sample after the identity check';
    case 'pharmacy':
      return 'Dispense and counsel after the identity check';
  }
}

export const DISPLAY_MODES = ['ticket_only', 'ticket_first_name'] as const;
export type DisplayMode = (typeof DISPLAY_MODES)[number];

/** Public display text: ticket only, or ticket plus first name and surname initial. Never a full surname. */
export function publicTicketText(label: string, given: string, family: string, mode: DisplayMode, namesHidden: boolean): string {
  if (mode !== 'ticket_first_name' || namesHidden) return label;
  const first = given.trim().split(/\s+/)[0] ?? '';
  const initial = family.trim()[0]?.toUpperCase() ?? '';
  if (!first) return label;
  return `${label}: ${first[0].toUpperCase()}${first.slice(1).toLowerCase()}${initial ? ` ${initial}.` : ''}`;
}
