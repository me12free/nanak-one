import { describe, expect, it } from 'vitest';
import {
  MAX_RECALLS,
  afterNotHere,
  ageInYears,
  bottleneck,
  canDo,
  endPosition,
  isUsualStep,
  positionAfter,
  priorityPosition,
  priorityProblem,
  quantile,
  stagePanel,
  timesOf,
  usualNext,
  type TicketAction,
  type TicketState,
} from '@/lib/flow/opd';

const line = (...p: [number, boolean?][]) => p.map(([pos, priority]) => ({ pos, priority: !!priority }));

describe('stage order', () => {
  it('follows the hospital OPD path', () => {
    expect(usualNext('registration')).toEqual(['triage']);
    expect(usualNext('triage')).toEqual(['consultation']);
    expect(usualNext('consultation')).toEqual(['lab', 'pharmacy', 'done']);
    expect(usualNext('lab')).toEqual(['consultation']);
    expect(usualNext('pharmacy')).toEqual(['done']);
  });

  it('flags any other step as out of order', () => {
    expect(isUsualStep('registration', 'consultation')).toBe(false);
    expect(isUsualStep('triage', 'pharmacy')).toBe(false);
    expect(isUsualStep('lab', 'pharmacy')).toBe(false);
    expect(isUsualStep('lab', 'consultation')).toBe(true);
  });
});

describe('ticket transitions', () => {
  const table: [TicketAction, TicketState[]][] = [
    ['call', ['waiting']],
    ['skip_call', ['waiting']],
    ['recall', ['called']],
    ['not_here', ['called']],
    ['return', ['missed']],
    ['arrived', ['called']],
    ['identity_failed', ['called', 'in_service']],
    ['advance', ['in_service']],
    ['transfer', ['waiting', 'called', 'in_service', 'missed']],
    ['left', ['waiting', 'called', 'missed']],
    ['cancel', ['waiting', 'called', 'in_service', 'missed']],
  ];
  const all: TicketState[] = ['waiting', 'called', 'in_service', 'served', 'no_show', 'missed', 'transferred', 'left', 'cancelled'];
  it.each(table)('%s is allowed only from %j', (action, from) => {
    for (const s of all) expect(canDo(action, s)).toBe(from.includes(s));
  });

  it('closed tickets accept no action', () => {
    for (const s of ['served', 'transferred', 'left', 'cancelled'] as TicketState[]) {
      for (const [a] of table) expect(canDo(a, s)).toBe(false);
    }
  });
});

describe('recall and missed', () => {
  it('goes back to waiting twice, then missed on the third "Not here"', () => {
    expect(afterNotHere(0)).toEqual({ status: 'waiting', recallCount: 1 });
    expect(afterNotHere(1)).toEqual({ status: 'waiting', recallCount: 2 });
    expect(afterNotHere(2)).toEqual({ status: 'missed', recallCount: MAX_RECALLS });
  });

  it('places a recalled ticket 3 places behind the head', () => {
    expect(positionAfter(line([1], [2], [3], [4], [5]), 3, 0)).toBe(3.5);
    expect(positionAfter(line([1], [2]), 3, 0)).toBe(3);
    expect(positionAfter([], 3, 7)).toBe(7);
  });
});

describe('priority', () => {
  it('goes behind earlier priority tickets and ahead of everyone else', () => {
    expect(priorityPosition(line([1, true], [2, true], [3], [4]), 9)).toBe(2.5);
    expect(priorityPosition(line([5], [6]), 9)).toBe(4);
    expect(priorityPosition(line([1, true]), 9)).toBe(2);
    expect(priorityPosition([], 9)).toBe(9);
  });

  it('new tickets go to the end', () => {
    expect(endPosition(line([1], [2.5]), 3)).toBe(3.5);
    expect(endPosition([], 4)).toBe(4);
  });

  it('checks age-based priorities against the record', () => {
    expect(priorityProblem('elderly', 40, 'female')).toMatch(/65/);
    expect(priorityProblem('elderly', 70, 'female')).toBeNull();
    expect(priorityProblem('child_under5', 7, 'male')).toMatch(/under 5/);
    expect(priorityProblem('child_under5', 3, 'male')).toBeNull();
    expect(priorityProblem('pregnant', 30, 'male')).toMatch(/sex/);
    expect(priorityProblem('emergency', null, 'unknown')).toBeNull();
  });

  it('computes age in whole years before and after the birthday', () => {
    const now = new Date('2026-11-29T08:00:00Z');
    expect(ageInYears('1961-11-29', 'day', now)).toBe(65);
    expect(ageInYears('1961-11-30', 'day', now)).toBe(64);
    expect(ageInYears(null, 'unknown', now)).toBeNull();
  });
});

describe('time tracking', () => {
  const t0 = new Date('2026-11-29T07:00:00Z');
  const at = (m: number) => new Date(t0.getTime() + m * 60000);

  it('splits wait, service and stage time', () => {
    expect(timesOf({ arrivedAt: t0, calledAt: at(12), startedAt: at(14), closedAt: at(24) }, at(60))).toEqual({ waitMin: 12, serviceMin: 10, stageMin: 24 });
    expect(timesOf({ arrivedAt: t0, calledAt: null, startedAt: null, closedAt: null }, at(35))).toEqual({ waitMin: 35, serviceMin: null, stageMin: 35 });
  });

  it('computes medians and the 90th percentile', () => {
    expect(quantile([], 0.5)).toBeNull();
    expect(quantile([10, 2, 6], 0.5)).toBe(6);
    expect(quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9.1);
  });

  it('builds the live panel and marks the longest wait over target', () => {
    const p = stagePanel(
      [
        { status: 'waiting', arrivedAt: t0, calledAt: null, startedAt: null, closedAt: null },
        { status: 'waiting', arrivedAt: at(30), calledAt: null, startedAt: null, closedAt: null },
        { status: 'served', arrivedAt: t0, calledAt: at(10), startedAt: at(11), closedAt: at(50) },
        { status: 'missed', arrivedAt: t0, calledAt: at(5), startedAt: null, closedAt: null },
      ],
      at(40),
      30,
    );
    expect(p.waiting).toBe(2);
    expect(p.longestWaitMin).toBe(40);
    expect(p.overTarget).toBe(true);
    expect(p.missed).toBe(1);
    expect(p.throughputPerHour).toBe(1);
  });

  it('names the stage with the highest median wait as the bottleneck', () => {
    expect(bottleneck([{ stage: 'triage', medianWaitMin: 5 }, { stage: 'lab', medianWaitMin: 25 }, { stage: 'pharmacy', medianWaitMin: null }])?.stage).toBe('lab');
    expect(bottleneck([{ stage: 'lab', medianWaitMin: null }])).toBeNull();
  });
});
