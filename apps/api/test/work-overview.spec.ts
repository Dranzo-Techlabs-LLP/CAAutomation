import { buildWorkOverview, statusGroup, WorkRow } from '../src/dashboards/work-overview';

// "Now" is 3 Dec 2026, 10:30 IST (05:00 UTC). Day boundaries use IST (+330 min).
const NOW = new Date('2026-12-03T05:00:00.000Z');
const IST = 330;
const opts = { now: NOW, tzOffsetMinutes: IST };

/** Midday IST on the given offset in days from 3 Dec 2026. */
function day(offset: number, hourIst = 12): Date {
  return new Date(Date.UTC(2026, 11, 3 + offset, hourIst, 0) - IST * 60_000);
}

let seq = 0;
function work(overrides: Partial<WorkRow> = {}): WorkRow {
  seq += 1;
  return {
    id: `w${seq}`,
    title: `Work ${seq}`,
    status: 'in_progress',
    priority: 'medium',
    customerName: 'Client',
    serviceName: 'Statutory Audit',
    category: 'statutory_audit',
    assigneeId: 'u1',
    assigneeName: 'Asha',
    dueDate: day(10),
    staffDueDate: null,
    completedAt: null,
    lastActivityAt: NOW,
    ...overrides,
  };
}

describe('work overview', () => {
  it('classifies delivery risk by due date and internal deadline', () => {
    const o = buildWorkOverview(
      [
        work({ id: 'late', dueDate: day(-2) }),
        work({ id: 'today', dueDate: day(0, 23) }),
        work({ id: 'staff-missed', dueDate: day(5), staffDueDate: day(-1) }),
        work({ id: 'soon', dueDate: day(2) }),
        work({ id: 'fine', dueDate: day(20) }),
        work({ id: 'nodate', dueDate: null }),
      ],
      opts,
    );
    const risk = Object.fromEntries(o.works.map((w) => [w.id, w.risk]));
    expect(risk).toEqual({
      late: 'overdue', today: 'due_today', 'staff-missed': 'at_risk', soon: 'due_soon', fine: 'on_track', nodate: 'no_due_date',
    });
    // Most urgent first.
    expect(o.works.map((w) => w.id)).toEqual(['late', 'today', 'staff-missed', 'soon', 'fine', 'nodate']);
    expect(o.works[0].daysToDue).toBe(-2);
    expect(o.kpis).toMatchObject({ active: 6, overdue: 1, dueToday: 1, atRisk: 1, dueThisWeek: 3 });
  });

  it('uses the firm timezone for "today", not UTC', () => {
    // 01:00 IST on 4 Dec is 19:30 UTC on 3 Dec: in India that's tomorrow, not today.
    const o = buildWorkOverview([work({ id: 'tomorrow-early', dueDate: day(1, 1) })], opts);
    expect(o.works[0].daysToDue).toBe(1);
    expect(o.works[0].risk).toBe('due_soon');
  });

  it('flags works with no activity for 3+ days, except ones on hold', () => {
    const o = buildWorkOverview(
      [
        work({ id: 'quiet', lastActivityAt: day(-4) }),
        work({ id: 'paused', status: 'on_hold', lastActivityAt: day(-10) }),
        work({ id: 'touched', lastActivityAt: day(0, 9) }),
      ],
      opts,
    );
    const byId = Object.fromEntries(o.works.map((w) => [w.id, w]));
    expect(byId.quiet.stale).toBe(true);
    expect(byId.quiet.daysSinceUpdate).toBe(4);
    expect(byId.paused.stale).toBe(false);
    expect(byId.touched.updatedToday).toBe(true);
    expect(o.kpis.stale).toBe(1);
  });

  it('measures on-time delivery for works completed this month', () => {
    const o = buildWorkOverview(
      [
        work({ status: 'completed', dueDate: day(-1), completedAt: day(-2) }), // early
        work({ status: 'completed', dueDate: day(-1), completedAt: day(-1, 20) }), // on the day
        work({ status: 'completed', dueDate: day(-2), completedAt: day(0, 9) }), // late
        work({ status: 'completed', dueDate: day(-40), completedAt: day(-35) }), // last month
        work({ status: 'cancelled', dueDate: day(-1) }), // ignored entirely
      ],
      opts,
    );
    expect(o.kpis.completedThisMonth).toBe(3);
    expect(o.kpis.onTimeRateThisMonth).toBe(67);
    expect(o.kpis.active).toBe(0);
    expect(o.recentlyCompleted.map((r) => r.onTime)).toEqual([false, true, true]);
  });

  it('groups by line of work, with uncategorised services under "other"', () => {
    const o = buildWorkOverview(
      [
        work({ category: 'income_tax', status: 'review' }),
        work({ category: 'income_tax', status: 'assigned', dueDate: day(-1) }),
        work({ category: null }),
        work({ category: 'not-a-category' }),
      ],
      opts,
    );
    const cat = Object.fromEntries(o.categories.map((c) => [c.key, c]));
    expect(o.categories.map((c) => c.key)).toEqual([
      'statutory_audit', 'internal_audit', 'project_report', 'income_tax', 'llp_incorporation', 'business_consulting', 'other',
    ]);
    expect(cat.income_tax).toMatchObject({ active: 2, overdue: 1, pipeline: { not_started: 1, in_progress: 0, on_hold: 0, review: 1 } });
    expect(cat.income_tax.nextDue?.daysToDue).toBe(-1);
    expect(cat.other.active).toBe(2);
    expect(cat.statutory_audit.active).toBe(0);
  });

  it('treats custom terminal statuses as done and unknown ones as in progress', () => {
    const terminal = new Set(['filed']);
    expect(statusGroup('filed', terminal)).toBe('done');
    expect(statusGroup('awaiting_docs', terminal)).toBe('in_progress');
    const o = buildWorkOverview([work({ status: 'filed', completedAt: day(-1) })], { ...opts, terminalStatuses: ['filed'] });
    expect(o.kpis.completedThisMonth).toBe(1);
  });

  it('summarises workload per staff member, most overdue first', () => {
    const o = buildWorkOverview(
      [
        work({ assigneeId: 'u1', assigneeName: 'Asha' }),
        work({ assigneeId: 'u2', assigneeName: 'Ravi', dueDate: day(-3) }),
        work({ assigneeId: null, assigneeName: null }),
      ],
      opts,
    );
    expect(o.staff.map((s) => [s.name, s.active, s.overdue])).toEqual([
      ['Ravi', 1, 1], ['Asha', 1, 0], ['Unassigned', 1, 0],
    ]);
  });
});
