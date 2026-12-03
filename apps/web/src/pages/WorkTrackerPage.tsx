import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, BadgeCheck, Briefcase, CalendarClock, CheckCircle2, Clock, Hourglass,
  RefreshCw, Search, TimerOff, X,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useUiStore } from '../lib/ui-store';

/* ------------------------------------------------------------------ types */

type Risk = 'overdue' | 'due_today' | 'at_risk' | 'due_soon' | 'on_track' | 'no_due_date';
type StatusGroup = 'not_started' | 'in_progress' | 'on_hold' | 'review';

interface Work {
  id: string; title: string; customerName: string | null; serviceName: string | null;
  category: string; status: string; statusGroup: StatusGroup; priority: string;
  assigneeId: string | null; assigneeName: string | null;
  dueDate: string | null; staffDueDate: string | null; daysToDue: number | null;
  staffDeadlineMissed: boolean; risk: Risk;
  lastActivityAt: string; daysSinceUpdate: number; stale: boolean; updatedToday: boolean;
}
interface Category {
  key: string; label: string; active: number; overdue: number; dueThisWeek: number; atRisk: number;
  stale: number; completedThisMonth: number; onTimeRate: number | null;
  pipeline: Record<StatusGroup, number>;
  nextDue: { id: string; title: string; customerName: string | null; dueDate: string | null; daysToDue: number | null } | null;
}
interface Overview {
  generatedAt: string; staleAfterDays: number;
  kpis: {
    active: number; overdue: number; dueToday: number; dueThisWeek: number; atRisk: number; stale: number;
    updatedToday: number; inReview: number; completedThisMonth: number; onTimeRateThisMonth: number | null;
  };
  categories: Category[];
  works: Work[];
  staff: { userId: string | null; name: string; active: number; overdue: number; dueThisWeek: number; stale: number }[];
  recentlyCompleted: { id: string; title: string; customerName: string | null; category: string; assigneeName: string | null; completedAt: string; dueDate: string | null; onTime: boolean | null }[];
}
interface StatusDef { code: string; label: string; isTerminal: boolean }

type RiskFilter = 'all' | 'overdue' | 'due_today' | 'at_risk' | 'due_soon' | 'stale';

/* ------------------------------------------------------------- constants */

const REFRESH_MS = 30_000;

const PIPELINE: { key: StatusGroup; label: string; color: string }[] = [
  { key: 'not_started', label: 'Not started', color: '#94a3b8' },
  { key: 'in_progress', label: 'In progress', color: '#f59e0b' },
  { key: 'on_hold', label: 'On hold', color: '#eab308' },
  { key: 'review', label: 'In review', color: '#06b6d4' },
];

const CATEGORY_COLORS: Record<string, string> = {
  statutory_audit: '#2563eb',
  internal_audit: '#7c3aed',
  project_report: '#0891b2',
  income_tax: '#059669',
  llp_incorporation: '#d97706',
  business_consulting: '#db2777',
  other: '#64748b',
};

const RISK_FILTERS: { key: RiskFilter; label: string }[] = [
  { key: 'all', label: 'All open' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'due_today', label: 'Due today' },
  { key: 'at_risk', label: 'At risk' },
  { key: 'due_soon', label: 'Due in 3 days' },
  { key: 'stale', label: 'Not updated' },
];

const FALLBACK_STATUSES: StatusDef[] = [
  { code: 'unassigned', label: 'Unassigned', isTerminal: false },
  { code: 'assigned', label: 'Assigned', isTerminal: false },
  { code: 'in_progress', label: 'In Progress', isTerminal: false },
  { code: 'on_hold', label: 'On Hold', isTerminal: false },
  { code: 'review', label: 'Review', isTerminal: false },
  { code: 'completed', label: 'Completed', isTerminal: true },
];

/* --------------------------------------------------------------- helpers */

const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });

function dueText(w: Pick<Work, 'daysToDue' | 'dueDate'>): { text: string; tone: string } {
  if (w.daysToDue === null || !w.dueDate) return { text: 'No due date', tone: 'text-muted-foreground' };
  if (w.daysToDue < 0) return { text: `${-w.daysToDue}d late`, tone: 'text-red-600 font-semibold' };
  if (w.daysToDue === 0) return { text: 'Due today', tone: 'text-amber-600 font-semibold' };
  if (w.daysToDue === 1) return { text: 'Tomorrow', tone: 'text-amber-600' };
  if (w.daysToDue <= 3) return { text: `In ${w.daysToDue} days`, tone: 'text-amber-600' };
  return { text: fmtDay(w.dueDate), tone: 'text-foreground' };
}

function updatedText(w: Work, staleAfter: number): { text: string; tone: string } {
  if (w.daysSinceUpdate === 0) return { text: 'Today', tone: 'text-emerald-600' };
  if (w.daysSinceUpdate === 1) return { text: 'Yesterday', tone: 'text-muted-foreground' };
  return {
    text: `${w.daysSinceUpdate}d ago`,
    tone: w.stale && w.daysSinceUpdate >= staleAfter ? 'text-violet-600 font-semibold' : 'text-muted-foreground',
  };
}

function agoText(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  return `${Math.floor(s / 60)}m ago`;
}

function matchesRisk(w: Work, f: RiskFilter) {
  if (f === 'all') return true;
  if (f === 'stale') return w.stale;
  return w.risk === f;
}

/* ------------------------------------------------------------------ page */

export default function WorkTrackerPage() {
  const { hasPermission } = useAuth();
  const openTask = useUiStore((s) => s.openTask);
  const canEditStatus = hasPermission('task.edit');
  const canComment = hasPermission('task.comment');

  const [data, setData] = useState<Overview | null>(null);
  const [statuses, setStatuses] = useState<StatusDef[]>(FALLBACK_STATUSES);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [lastLoaded, setLastLoaded] = useState<number | null>(null);
  const [tick, setTick] = useState(Date.now());

  const [category, setCategory] = useState<string | null>(null);
  const [risk, setRisk] = useState<RiskFilter>('all');
  const [assignee, setAssignee] = useState('');
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [flash, setFlash] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const tz = -new Date().getTimezoneOffset();
      const o = await api<Overview>(`/dashboards/work-overview?tzOffset=${tz}`);
      setData(o);
      setError('');
      setLastLoaded(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the work tracker');
    } finally {
      setLoading(false);
    }
  }, []);

  // Live: poll while the tab is visible, refresh immediately when it comes back into view.
  useEffect(() => {
    load();
    api<StatusDef[]>('/task-statuses').then((s) => { if (s?.length) setStatuses(s); }).catch(() => {});
    const poll = setInterval(() => { if (document.visibilityState === 'visible') load(); }, REFRESH_MS);
    const clock = setInterval(() => setTick(Date.now()), 5_000);
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(poll); clearInterval(clock); document.removeEventListener('visibilitychange', onVisible); };
  }, [load]);

  const statusLabel = useCallback((code: string) => statuses.find((s) => s.code === code)?.label ?? code.replace(/_/g, ' '), [statuses]);
  const categoryLabel = useCallback((key: string) => data?.categories.find((c) => c.key === key)?.label ?? key, [data]);

  const works = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.works ?? []).filter((w) =>
      (!category || w.category === category)
      && matchesRisk(w, risk)
      && (!assignee || (assignee === 'unassigned' ? !w.assigneeId : w.assigneeId === assignee))
      && (!q || [w.title, w.customerName, w.serviceName, w.assigneeName].some((v) => v?.toLowerCase().includes(q))));
  }, [data, category, risk, assignee, query]);

  const riskCounts = useMemo(() => {
    const base = (data?.works ?? []).filter((w) => !category || w.category === category);
    return Object.fromEntries(RISK_FILTERS.map((f) => [f.key, base.filter((w) => matchesRisk(w, f.key)).length])) as Record<RiskFilter, number>;
  }, [data, category]);

  // Show the six major lines of work always; "Other" only when it has something in it.
  const visibleCategories = (data?.categories ?? []).filter((c) => c.key !== 'other' || c.active > 0 || c.completedThisMonth > 0);

  const k = data?.kpis;
  const pickRisk = (f: RiskFilter) => { setRisk(f); setCategory(null); document.getElementById('delivery-tracker')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

  return (
    <section className="space-y-5 p-4 lg:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold tracking-tight">Work Tracker</h2>
          <p className="text-sm text-muted-foreground">Every open work across the office, what is late, and what needs attention today.</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-panel px-3 text-xs font-medium text-muted-foreground" data-testid="live-indicator">
            <span className="relative flex h-2 w-2">
              {!error && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />}
              <span className={`relative inline-flex h-2 w-2 rounded-full ${error ? 'bg-red-500' : 'bg-emerald-500'}`} />
            </span>
            {error ? 'Offline' : lastLoaded ? `Live · updated ${agoText(tick - lastLoaded)}` : 'Connecting…'}
          </span>
          <button type="button" onClick={load} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-panel px-3 text-xs font-medium hover:bg-accent" aria-label="Refresh now">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-900/20 dark:text-red-300">{error}</div>}
      {flash && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-900/20 dark:text-emerald-300" role="status">{flash}</div>}

      {/* KPI strip — each one filters the tracker below */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi icon={<Briefcase />} tone="blue" label="Open works" value={k?.active} sub={k ? `${k.inReview} in review` : ''} onClick={() => pickRisk('all')} />
        <Kpi icon={<AlertTriangle />} tone="red" label="Overdue" value={k?.overdue} sub="Past due date" alert={!!k?.overdue} onClick={() => pickRisk('overdue')} />
        <Kpi icon={<CalendarClock />} tone="amber" label="Due today" value={k?.dueToday} sub={k ? `${k.dueThisWeek} due in 7 days` : ''} onClick={() => pickRisk('due_today')} />
        <Kpi icon={<Hourglass />} tone="orange" label="At risk" value={k?.atRisk} sub="Staff deadline missed" onClick={() => pickRisk('at_risk')} />
        <Kpi icon={<TimerOff />} tone="violet" label="Not updated" value={k?.stale} sub={data ? `No update in ${data.staleAfterDays}+ days` : ''} onClick={() => pickRisk('stale')} />
        <Kpi icon={<BadgeCheck />} tone="emerald" label="Done this month" value={k?.completedThisMonth}
          sub={k ? (k.onTimeRateThisMonth === null ? 'On-time rate: —' : `${k.onTimeRateThisMonth}% on time`) : ''} />
      </div>

      {/* Lines of work */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold">By line of work</h3>
          {category && (
            <button type="button" onClick={() => setCategory(null)} className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
              <X className="h-3 w-3" /> Show all lines of work
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visibleCategories.map((c) => (
            <CategoryCard key={c.key} c={c} selected={category === c.key}
              onSelect={() => { setCategory(category === c.key ? null : c.key); setRisk('all'); }}
              onOpenTask={openTask} />
          ))}
          {!data && !error && Array.from({ length: 6 }).map((_, i) => <div key={i} className="panel h-44 animate-pulse" />)}
        </div>
      </div>

      {/* Delivery tracker — full width so the Update action is always in view */}
      <div className="panel scroll-mt-4" id="delivery-tracker">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="panel-title mb-0">
            Delivery tracker{category ? ` · ${categoryLabel(category)}` : ''}
            <span className="ml-2 text-xs font-normal text-muted-foreground">{works.length} shown · most urgent first</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search work, client, staff" aria-label="Search works"
                className="input-field h-8 min-h-0 !w-56 py-0 !pl-8 text-xs" />
            </label>
            <select value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="Filter by staff" className="input-field h-8 min-h-0 !w-auto py-0 text-xs">
              <option value="">All staff</option>
              {(data?.staff ?? []).map((s) => <option key={s.userId ?? 'unassigned'} value={s.userId ?? 'unassigned'}>{s.name}</option>)}
            </select>
          </div>
        </div>

        <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Filter by urgency">
          {RISK_FILTERS.map((f) => (
            <button key={f.key} type="button" role="tab" aria-selected={risk === f.key} onClick={() => setRisk(f.key)}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${risk === f.key ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:bg-accent'}`}>
              {f.label} <span className="tabular-nums opacity-75">{riskCounts[f.key] ?? 0}</span>
            </button>
          ))}
        </div>

        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-[13px]">
            <thead className="text-[10.5px] uppercase text-muted-foreground">
              <tr>
                <th className="py-1.5 font-medium">Work</th>
                <th className="font-medium">Line of work</th>
                <th className="font-medium">Assigned to</th>
                <th className="font-medium">Status</th>
                <th className="font-medium">Due</th>
                <th className="font-medium">Last update</th>
                <th className="sr-only">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {works.length === 0 && (
                <tr><td colSpan={7} className="py-10 text-center text-xs text-muted-foreground">
                  {data ? (risk === 'all' && !category && !query && !assignee ? 'No open works. Everything is delivered.' : 'Nothing matches these filters.') : 'Loading…'}
                </td></tr>
              )}
              {works.map((w) => {
                const due = dueText(w);
                const upd = updatedText(w, data?.staleAfterDays ?? 3);
                return (
                  <React.Fragment key={w.id}>
                    <tr className={`align-top ${w.risk === 'overdue' ? 'bg-red-50/40 dark:bg-red-900/10' : ''}`} data-testid="work-row">
                      <td className="py-2 pr-3">
                        <button type="button" onClick={() => openTask(w.id)} className="block max-w-[260px] text-left font-medium hover:text-primary hover:underline" title="Open work details" aria-label={`Open ${w.title} for ${w.customerName ?? 'client'}`}>
                          <PriorityDot p={w.priority} />{w.title}
                        </button>
                        <span className="block max-w-[260px] truncate text-[11.5px] text-muted-foreground">{w.customerName ?? '—'}</span>
                      </td>
                      <td className="pr-3 pt-2">
                        <span className="inline-flex items-center gap-1.5 text-[12px]">
                          <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: CATEGORY_COLORS[w.category] }} />
                          {categoryLabel(w.category)}
                        </span>
                        {w.serviceName && <span className="block text-[11px] text-muted-foreground">{w.serviceName}</span>}
                      </td>
                      <td className={`pr-3 pt-2 ${w.assigneeName ? '' : 'text-purple-600'}`}>{w.assigneeName ?? 'Unassigned'}</td>
                      <td className="pr-3 pt-2"><StatusPill group={w.statusGroup} label={statusLabel(w.status)} /></td>
                      <td className="pr-3 pt-2 whitespace-nowrap">
                        <span className={due.tone}>{due.text}</span>
                        {w.staffDeadlineMissed && w.risk !== 'overdue' && <span className="block text-[11px] text-orange-600">Staff deadline missed</span>}
                      </td>
                      <td className={`pr-3 pt-2 whitespace-nowrap ${upd.tone}`}>{upd.text}</td>
                      <td className="pt-1.5 text-right">
                        {(canEditStatus || canComment) && (
                          <button type="button" onClick={() => setEditingId(editingId === w.id ? null : w.id)}
                            className="rounded-md border border-border px-2 py-1 text-[11px] font-medium hover:bg-accent" aria-expanded={editingId === w.id}>
                            {editingId === w.id ? 'Close' : 'Update'}
                          </button>
                        )}
                      </td>
                    </tr>
                    {editingId === w.id && (
                      <tr><td colSpan={7} className="bg-accent/30 px-3 py-3">
                        <DailyUpdateForm work={w} statuses={statuses} canEditStatus={canEditStatus} canComment={canComment}
                          onCancel={() => setEditingId(null)}
                          onSaved={(msg) => { setEditingId(null); setFlash(msg); setTimeout(() => setFlash(''), 4000); load(); }} />
                      </td></tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="panel">
          <div className="panel-title">Staff workload</div>
          {(data?.staff.length ?? 0) === 0 ? <Empty text="No open works assigned" /> : (
            <table className="w-full text-left text-[13px]">
              <thead className="text-[10.5px] uppercase text-muted-foreground">
                <tr><th className="py-1 font-medium">Staff</th><th className="text-right font-medium">Open</th><th className="text-right font-medium">Overdue</th><th className="text-right font-medium">7 days</th><th className="text-right font-medium">Not upd.</th></tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data!.staff.map((s) => (
                  <tr key={s.userId ?? 'unassigned'}>
                    <td className="py-1.5">
                      <button type="button" className="max-w-[180px] truncate text-left hover:text-primary hover:underline" title={`Show ${s.name}'s works`}
                        onClick={() => { setAssignee(s.userId ?? 'unassigned'); setRisk('all'); setCategory(null); document.getElementById('delivery-tracker')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
                        {s.name}
                      </button>
                    </td>
                    <td className="text-right tabular-nums">{s.active}</td>
                    <td className={`text-right tabular-nums ${s.overdue ? 'font-semibold text-red-600' : 'text-muted-foreground'}`}>{s.overdue}</td>
                    <td className="text-right tabular-nums text-muted-foreground">{s.dueThisWeek}</td>
                    <td className={`text-right tabular-nums ${s.stale ? 'font-semibold text-violet-600' : 'text-muted-foreground'}`}>{s.stale}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="panel">
          <div className="panel-title">Delivered in the last 7 days</div>
          {(data?.recentlyCompleted.length ?? 0) === 0 ? <Empty text="Nothing delivered this week yet" /> : (
            <ul className="space-y-2.5">
              {data!.recentlyCompleted.map((r) => (
                <li key={r.id} className="flex items-start gap-2 text-[13px]">
                  <CheckCircle2 className={`mt-0.5 h-4 w-4 shrink-0 ${r.onTime === false ? 'text-red-500' : 'text-emerald-500'}`} />
                  <div className="min-w-0 flex-1">
                    <button type="button" onClick={() => openTask(r.id)} className="block max-w-full truncate text-left font-medium hover:underline">{r.title}</button>
                    <p className="text-[11px] text-muted-foreground">
                      {r.customerName ?? '—'} · {fmtDay(r.completedAt)}
                      {r.onTime === true && <span className="text-emerald-600"> · on time</span>}
                      {r.onTime === false && <span className="text-red-600"> · late (due {r.dueDate ? fmtDay(r.dueDate) : '—'})</span>}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ components */

function DailyUpdateForm({ work, statuses, canEditStatus, canComment, onCancel, onSaved }: {
  work: Work; statuses: StatusDef[]; canEditStatus: boolean; canComment: boolean;
  onCancel: () => void; onSaved: (message: string) => void;
}) {
  const [status, setStatus] = useState(work.status);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const changed = status !== work.status || note.trim().length > 0;

  const save = async () => {
    setSaving(true);
    setErr('');
    try {
      if (status !== work.status) {
        await api(`/tasks/${work.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      }
      if (note.trim()) {
        await api(`/tasks/${work.id}/comments`, { method: 'POST', body: JSON.stringify({ body: note.trim() }) });
      }
      onSaved(`Update saved for “${work.title}”.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save the update');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid gap-3 md:grid-cols-[200px_1fr_auto] md:items-end" data-testid="daily-update-form">
      <label className="text-xs font-medium">
        Status
        <select className="input-field mt-1 text-xs" value={status} onChange={(e) => setStatus(e.target.value)} disabled={!canEditStatus}>
          {statuses.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}
        </select>
      </label>
      <label className="text-xs font-medium">
        Today&apos;s progress note
        <textarea className="input-field mt-1 min-h-[38px] text-xs" rows={1} value={note} disabled={!canComment}
          onChange={(e) => setNote(e.target.value)} placeholder="e.g. Vouching done, awaiting bank confirmation from client" />
      </label>
      <div className="flex gap-2">
        <button type="button" className="secondary-button text-xs" onClick={onCancel}>Cancel</button>
        <button type="button" className="primary-button text-xs" onClick={save} disabled={!changed || saving}>{saving ? 'Saving…' : 'Save update'}</button>
      </div>
      {err && <p className="text-xs text-red-600 md:col-span-3">{err}</p>}
    </div>
  );
}

function CategoryCard({ c, selected, onSelect, onOpenTask }: { c: Category; selected: boolean; onSelect: () => void; onOpenTask: (id: string) => void }) {
  const color = CATEGORY_COLORS[c.key] ?? '#64748b';
  const total = Math.max(1, PIPELINE.reduce((s, p) => s + c.pipeline[p.key], 0));
  return (
    // The heading is the real toggle (keyboard / screen readers); clicking anywhere else on the card does the same.
    <div className={`panel relative min-w-0 cursor-pointer transition-shadow ${selected ? 'ring-2 ring-primary' : ''}`} onClick={onSelect} data-testid={`category-${c.key}`}>
      <div className="absolute inset-x-0 top-0 h-1 rounded-t-xl" style={{ background: color }} />
      <button type="button" className="flex w-full items-start justify-between gap-2 text-left" aria-pressed={selected}
        aria-label={`${selected ? 'Showing' : 'Show'} ${c.label} works in the tracker: ${c.active} open, ${c.overdue} overdue`}
        onClick={(e) => { e.stopPropagation(); onSelect(); }}>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{c.label}</span>
          <span className="block text-[11px] text-muted-foreground">{c.active === 1 ? '1 open work' : `${c.active} open works`}</span>
        </span>
        <span className="text-3xl font-bold tabular-nums leading-none" style={{ color }}>{c.active}</span>
      </button>

      <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
        <Badge tone={c.overdue ? 'red' : 'muted'}>{c.overdue} overdue</Badge>
        <Badge tone={c.dueThisWeek ? 'amber' : 'muted'}>{c.dueThisWeek} due in 7 days</Badge>
        {c.atRisk > 0 && <Badge tone="orange">{c.atRisk} at risk</Badge>}
        {c.stale > 0 && <Badge tone="violet">{c.stale} not updated</Badge>}
      </div>

      <div className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-accent/50" aria-hidden>
        {c.active > 0 && PIPELINE.map((p) => c.pipeline[p.key] > 0 && (
          <div key={p.key} style={{ width: `${(c.pipeline[p.key] / total) * 100}%`, background: p.color }} title={`${p.label}: ${c.pipeline[p.key]}`} />
        ))}
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10.5px] text-muted-foreground">
        {PIPELINE.map((p) => (
          <li key={p.key} className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full" style={{ background: p.color }} />{p.label} {c.pipeline[p.key]}</li>
        ))}
      </ul>

      <div className="mt-3 border-t border-border pt-2 text-[11.5px]">
        {c.nextDue ? (
          <button type="button" className="flex w-full items-center gap-1.5 text-left hover:underline" onClick={(e) => { e.stopPropagation(); onOpenTask(c.nextDue!.id); }}>
            <Clock className="h-3 w-3 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">Next: {c.nextDue.title}</span>
            <span className={`shrink-0 ${dueText(c.nextDue).tone}`}>{dueText(c.nextDue).text}</span>
          </button>
        ) : <span className="text-muted-foreground">No upcoming deadlines</span>}
        <p className="mt-1 text-muted-foreground">
          Done this month: <span className="font-medium text-foreground">{c.completedThisMonth}</span>
          {c.onTimeRate !== null && <> · <span className={c.onTimeRate >= 90 ? 'text-emerald-600' : c.onTimeRate >= 70 ? 'text-amber-600' : 'text-red-600'}>{c.onTimeRate}% on time</span></>}
        </p>
      </div>
    </div>
  );
}

const KPI_TONES: Record<string, { bg: string; icon: string }> = {
  blue: { bg: 'bg-blue-50 dark:bg-blue-900/20', icon: 'text-blue-600' },
  red: { bg: 'bg-red-100 dark:bg-red-900/30', icon: 'text-red-600' },
  amber: { bg: 'bg-amber-50 dark:bg-amber-900/20', icon: 'text-amber-600' },
  orange: { bg: 'bg-orange-50 dark:bg-orange-900/20', icon: 'text-orange-600' },
  violet: { bg: 'bg-violet-50 dark:bg-violet-900/20', icon: 'text-violet-600' },
  emerald: { bg: 'bg-emerald-50 dark:bg-emerald-900/20', icon: 'text-emerald-600' },
};

function Kpi({ icon, tone, label, value, sub, alert, onClick }: {
  icon: React.ReactNode; tone: string; label: string; value: number | undefined; sub?: string; alert?: boolean; onClick?: () => void;
}) {
  const t = KPI_TONES[tone];
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag type={onClick ? 'button' : undefined} onClick={onClick} data-testid={`kpi-${label.toLowerCase().replace(/\s+/g, '-')}`}
      className={`min-w-0 rounded-xl border bg-panel p-3.5 text-left shadow-sm ${onClick ? 'transition-colors hover:bg-accent/40' : ''} ${alert ? 'border-red-300 dark:border-red-900/50' : 'border-border'}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="truncate text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${t.bg}`}>
          {React.cloneElement(icon as React.ReactElement<{ className?: string }>, { className: `h-3.5 w-3.5 ${t.icon}` })}
        </span>
      </div>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${alert ? 'text-red-600' : ''}`}>{value ?? '—'}</p>
      <p className="truncate text-[10.5px] text-muted-foreground">{sub}</p>
    </Tag>
  );
}

const BADGE_TONES: Record<string, string> = {
  red: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300',
  amber: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  orange: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300',
  violet: 'bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300',
  muted: 'bg-accent/60 text-muted-foreground',
};

function Badge({ tone, children }: { tone: string; children: React.ReactNode }) {
  return <span className={`rounded px-1.5 py-0.5 font-medium tabular-nums ${BADGE_TONES[tone]}`}>{children}</span>;
}

function StatusPill({ group, label }: { group: StatusGroup; label: string }) {
  const color = PIPELINE.find((p) => p.key === group)?.color ?? '#94a3b8';
  return <span className="whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-semibold" style={{ background: `${color}22`, color }}>{label}</span>;
}

function PriorityDot({ p }: { p: string }) {
  const color = p === 'urgent' ? '#dc2626' : p === 'high' ? '#f97316' : null;
  if (!color) return null;
  return <span className="mr-1.5 inline-block h-1.5 w-1.5 -translate-y-0.5 rounded-full" style={{ background: color }} title={`${p} priority`} />;
}

function Empty({ text }: { text: string }) {
  return <p className="py-6 text-center text-xs text-muted-foreground">{text}</p>;
}
