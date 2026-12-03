import { WORK_CATEGORIES, WORK_CATEGORY_LABELS, WorkCategory } from '../services-catalog/work-category';

/**
 * Pure aggregation behind GET /dashboards/work-overview. Kept free of TypeORM so the
 * rules (what counts as overdue, at risk, not updated, on time) are unit-testable.
 */

/** Open works with no activity for this many days are flagged as "not updated". */
export const STALE_AFTER_DAYS = 3;
/** "Due soon" window, in days from today. */
export const DUE_SOON_DAYS = 3;
/** "Due this week" window: today plus the next six days. */
export const DUE_WEEK_DAYS = 6;

export type StatusGroup = 'not_started' | 'in_progress' | 'on_hold' | 'review' | 'done' | 'cancelled';
export type Risk = 'overdue' | 'due_today' | 'at_risk' | 'due_soon' | 'on_track' | 'no_due_date';

const RISK_RANK: Record<Risk, number> = {
  overdue: 0, due_today: 1, at_risk: 2, due_soon: 3, on_track: 4, no_due_date: 5,
};
const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

export interface WorkRow {
  id: string;
  title: string;
  status: string;
  priority: string;
  customerName: string | null;
  serviceName: string | null;
  category: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  dueDate: Date | null;
  staffDueDate: Date | null;
  completedAt: Date | null;
  lastActivityAt: Date;
}

export interface OverviewOptions {
  now: Date;
  /** Minutes east of UTC used for day boundaries (India = 330). */
  tzOffsetMinutes: number;
  /** Custom status codes the firm marked terminal (treated like "completed"). */
  terminalStatuses?: string[];
}

export function statusGroup(status: string, terminal: Set<string>): StatusGroup {
  switch (status) {
    case 'unassigned':
    case 'assigned':
      return 'not_started';
    case 'in_progress':
      return 'in_progress';
    case 'on_hold':
    case 'cancellation_requested':
      return 'on_hold';
    case 'review':
      return 'review';
    case 'completed':
      return 'done';
    case 'cancelled':
      return 'cancelled';
    default:
      return terminal.has(status) ? 'done' : 'in_progress';
  }
}

function normaliseCategory(c: string | null): WorkCategory {
  return c && (WORK_CATEGORIES as readonly string[]).includes(c) ? (c as WorkCategory) : 'other';
}

export function buildWorkOverview(rows: WorkRow[], opts: OverviewOptions) {
  const terminal = new Set(opts.terminalStatuses ?? []);
  const offsetMs = opts.tzOffsetMinutes * 60_000;
  const dayOf = (d: Date) => Math.floor((d.getTime() + offsetMs) / 86_400_000);
  const today = dayOf(opts.now);
  const local = new Date(opts.now.getTime() + offsetMs);
  const monthKey = local.getUTCFullYear() * 12 + local.getUTCMonth();
  const monthOf = (d: Date) => {
    const l = new Date(d.getTime() + offsetMs);
    return l.getUTCFullYear() * 12 + l.getUTCMonth();
  };

  const open: ReturnType<typeof toOpenWork>[] = [];
  const done: Array<{ row: WorkRow; category: WorkCategory; onTime: boolean | null }> = [];

  function toOpenWork(row: WorkRow, group: StatusGroup) {
    const category = normaliseCategory(row.category);
    const daysToDue = row.dueDate ? dayOf(row.dueDate) - today : null;
    const staffDeadlineMissed = !!row.staffDueDate && dayOf(row.staffDueDate) < today && group !== 'review';
    let risk: Risk;
    if (daysToDue === null) risk = 'no_due_date';
    else if (daysToDue < 0) risk = 'overdue';
    else if (daysToDue === 0) risk = 'due_today';
    else if (staffDeadlineMissed) risk = 'at_risk';
    else if (daysToDue <= DUE_SOON_DAYS) risk = 'due_soon';
    else risk = 'on_track';
    const daysSinceUpdate = Math.max(0, today - dayOf(row.lastActivityAt));
    return {
      id: row.id,
      title: row.title,
      customerName: row.customerName,
      serviceName: row.serviceName,
      category,
      status: row.status,
      statusGroup: group,
      priority: row.priority,
      assigneeId: row.assigneeId,
      assigneeName: row.assigneeName,
      dueDate: row.dueDate ? row.dueDate.toISOString() : null,
      staffDueDate: row.staffDueDate ? row.staffDueDate.toISOString() : null,
      daysToDue,
      staffDeadlineMissed,
      risk,
      lastActivityAt: row.lastActivityAt.toISOString(),
      daysSinceUpdate,
      stale: group !== 'on_hold' && daysSinceUpdate >= STALE_AFTER_DAYS,
      updatedToday: daysSinceUpdate === 0,
    };
  }

  for (const row of rows) {
    const group = statusGroup(row.status, terminal);
    if (group === 'cancelled') continue;
    if (group === 'done') {
      if (!row.completedAt) continue;
      const onTime = row.dueDate ? dayOf(row.completedAt) <= dayOf(row.dueDate) : null;
      done.push({ row, category: normaliseCategory(row.category), onTime });
    } else {
      open.push(toOpenWork(row, group));
    }
  }

  open.sort((a, b) =>
    RISK_RANK[a.risk] - RISK_RANK[b.risk]
    || (a.daysToDue ?? Infinity) - (b.daysToDue ?? Infinity)
    || (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9)
    || a.title.localeCompare(b.title));

  const doneThisMonth = done.filter((d) => monthOf(d.row.completedAt!) === monthKey);
  const onTimeRate = (items: typeof done) => {
    const rated = items.filter((d) => d.onTime !== null);
    return rated.length ? Math.round((rated.filter((d) => d.onTime).length / rated.length) * 100) : null;
  };
  const dueThisWeek = (w: (typeof open)[number]) => w.daysToDue !== null && w.daysToDue >= 0 && w.daysToDue <= DUE_WEEK_DAYS;

  const categories = WORK_CATEGORIES.map((key) => {
    const works = open.filter((w) => w.category === key);
    const completed = doneThisMonth.filter((d) => d.category === key);
    const nextDue = works.filter((w) => w.daysToDue !== null)
      .sort((a, b) => a.daysToDue! - b.daysToDue!)[0];
    return {
      key,
      label: WORK_CATEGORY_LABELS[key],
      active: works.length,
      overdue: works.filter((w) => w.risk === 'overdue').length,
      dueThisWeek: works.filter(dueThisWeek).length,
      atRisk: works.filter((w) => w.risk === 'at_risk').length,
      stale: works.filter((w) => w.stale).length,
      completedThisMonth: completed.length,
      onTimeRate: onTimeRate(completed),
      pipeline: {
        not_started: works.filter((w) => w.statusGroup === 'not_started').length,
        in_progress: works.filter((w) => w.statusGroup === 'in_progress').length,
        on_hold: works.filter((w) => w.statusGroup === 'on_hold').length,
        review: works.filter((w) => w.statusGroup === 'review').length,
      },
      nextDue: nextDue
        ? { id: nextDue.id, title: nextDue.title, customerName: nextDue.customerName, dueDate: nextDue.dueDate, daysToDue: nextDue.daysToDue }
        : null,
    };
  });

  const staffMap = new Map<string, { userId: string | null; name: string; active: number; overdue: number; dueThisWeek: number; stale: number }>();
  for (const w of open) {
    const key = w.assigneeId ?? 'unassigned';
    const s = staffMap.get(key) ?? { userId: w.assigneeId, name: w.assigneeName ?? 'Unassigned', active: 0, overdue: 0, dueThisWeek: 0, stale: 0 };
    s.active += 1;
    if (w.risk === 'overdue') s.overdue += 1;
    if (dueThisWeek(w)) s.dueThisWeek += 1;
    if (w.stale) s.stale += 1;
    staffMap.set(key, s);
  }
  const staff = [...staffMap.values()].sort((a, b) => b.overdue - a.overdue || b.active - a.active || a.name.localeCompare(b.name));

  const recentlyCompleted = done
    .filter((d) => today - dayOf(d.row.completedAt!) <= 6)
    .sort((a, b) => b.row.completedAt!.getTime() - a.row.completedAt!.getTime())
    .slice(0, 10)
    .map((d) => ({
      id: d.row.id,
      title: d.row.title,
      customerName: d.row.customerName,
      category: d.category,
      assigneeName: d.row.assigneeName,
      completedAt: d.row.completedAt!.toISOString(),
      dueDate: d.row.dueDate ? d.row.dueDate.toISOString() : null,
      onTime: d.onTime,
    }));

  return {
    generatedAt: opts.now.toISOString(),
    staleAfterDays: STALE_AFTER_DAYS,
    kpis: {
      active: open.length,
      overdue: open.filter((w) => w.risk === 'overdue').length,
      dueToday: open.filter((w) => w.risk === 'due_today').length,
      dueThisWeek: open.filter(dueThisWeek).length,
      atRisk: open.filter((w) => w.risk === 'at_risk').length,
      stale: open.filter((w) => w.stale).length,
      updatedToday: open.filter((w) => w.updatedToday).length,
      inReview: open.filter((w) => w.statusGroup === 'review').length,
      completedThisMonth: doneThisMonth.length,
      onTimeRateThisMonth: onTimeRate(doneThisMonth),
    },
    categories,
    works: open,
    staff,
    recentlyCompleted,
  };
}

export type WorkOverview = ReturnType<typeof buildWorkOverview>;
