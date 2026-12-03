import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, MoreThanOrEqual, Repository } from 'typeorm';
import { Invoice, InvoiceStatus } from '../billing/invoice.entity';
import { TaskRecurrence } from '../recurrences/task-recurrence.entity';
import { Task, TaskStatus } from '../tasks/task.entity';
import { TimeLog } from '../time-logs/time-log.entity';
import { buildWorkOverview, WorkRow } from './work-overview';

@Injectable()
export class DashboardsService {
  constructor(
    @InjectRepository(Task)
    private readonly taskRepository: Repository<Task>,
    @InjectRepository(Invoice)
    private readonly invoiceRepository: Repository<Invoice>,
    @InjectRepository(TimeLog)
    private readonly timeLogRepository: Repository<TimeLog>,
    @InjectRepository(TaskRecurrence)
    private readonly recurrenceRepository: Repository<TaskRecurrence>,
  ) {}

  async partner(firmId: string) {
    const invoices = await this.invoiceRepository.find({ where: { firmId } });
    const revenue = invoices
      .filter((invoice) => invoice.status === InvoiceStatus.Paid)
      .reduce((sum, invoice) => sum + Number(invoice.total), 0);
    const wip = await this.taskRepository.count({
      where: { firmId, status: TaskStatus.InProgress },
    });
    const overdueTasks = await this.taskRepository.count({
      where: { firmId, dueDate: LessThan(new Date()), status: TaskStatus.InProgress },
    });
    return { revenue, wip, overdueTasks, invoiceCount: invoices.length };
  }

  async manager(firmId: string) {
    const openTasks = await this.taskRepository.count({
      where: { firmId, status: TaskStatus.InProgress },
    });
    const pendingReviews = await this.taskRepository.count({
      where: { firmId, status: TaskStatus.Review },
    });
    const upcomingRecurrences = await this.recurrenceRepository.count({
      where: { firmId, isActive: true, nextRunAt: MoreThanOrEqual(new Date()) },
    });
    return { openTasks, pendingReviews, upcomingRecurrences };
  }

  async associate(firmId: string, userId: string) {
    const myOpenTasks = await this.taskRepository.count({
      where: { firmId, assignedToUserId: userId, status: TaskStatus.InProgress },
    });
    const myOverdueTasks = await this.taskRepository.count({
      where: { firmId, assignedToUserId: userId, dueDate: LessThan(new Date()) },
    });
    const logs = await this.timeLogRepository.find({ where: { firmId, userId } });
    const minutes = logs.reduce((sum, log) => sum + (log.durationMinutes ?? 0), 0);
    return { myOpenTasks, myOverdueTasks, myHours: Math.round((minutes / 60) * 100) / 100 };
  }

  /**
   * Live overview of the firm's works (top-level tasks), grouped by line of work.
   * Open works are all included; completed ones only from the last 40 days, which covers
   * "completed this month" and "completed in the last 7 days".
   */
  async workOverview(firmId: string, opts: { restrictToUserId?: string | null; tzOffsetMinutes: number }) {
    const qb = this.taskRepository.manager
      .createQueryBuilder()
      .select([
        't.id AS id',
        't.title AS title',
        't.status AS status',
        't.priority AS priority',
        't.due_date AS dueDate',
        't.staff_due_date AS staffDueDate',
        't.completed_at AS completedAt',
        't.assigned_to_user_id AS assigneeId',
        'c.name AS customerName',
        's.name AS serviceName',
        's.work_category AS category',
        'u.name AS assigneeName',
        // Any sign of work counts as an update: the task itself, a comment, a time log, or a subtask.
        `GREATEST(
           t.updated_at,
           COALESCE((SELECT MAX(tc.created_at) FROM task_comments tc WHERE tc.task_id = t.id), t.updated_at),
           COALESCE((SELECT MAX(tl.created_at) FROM time_logs tl WHERE tl.task_id = t.id), t.updated_at),
           COALESCE((SELECT MAX(st.updated_at) FROM tasks st WHERE st.parent_task_id = t.id AND st.deleted_at IS NULL), t.updated_at)
         ) AS lastActivityAt`,
      ])
      .from('tasks', 't')
      .leftJoin('customers', 'c', 'c.id = t.customer_id')
      .leftJoin('services_catalog', 's', 's.id = t.service_id')
      .leftJoin('users', 'u', 'u.id = t.assigned_to_user_id')
      .where('t.firm_id = :firmId', { firmId })
      .andWhere('t.deleted_at IS NULL')
      .andWhere('t.parent_task_id IS NULL')
      .andWhere("(t.status <> 'completed' OR t.completed_at >= :since)", { since: new Date(Date.now() - 40 * 86_400_000) });
    if (opts.restrictToUserId) {
      qb.andWhere('t.assigned_to_user_id = :uid', { uid: opts.restrictToUserId });
    }

    const raw: Array<Record<string, unknown>> = await qb.getRawMany();
    const terminal: Array<{ code: string }> = await this.taskRepository.manager.query(
      "SELECT code FROM task_statuses WHERE firm_id = ? AND is_terminal = 1 AND deleted_at IS NULL AND code <> 'cancelled'",
      [firmId],
    );

    const toDate = (v: unknown) => (v ? new Date(v as string | Date) : null);
    const rows: WorkRow[] = raw.map((r) => ({
      id: r.id as string,
      title: r.title as string,
      status: r.status as string,
      priority: r.priority as string,
      customerName: (r.customerName as string) ?? null,
      serviceName: (r.serviceName as string) ?? null,
      category: (r.category as string) ?? null,
      assigneeId: (r.assigneeId as string) ?? null,
      assigneeName: (r.assigneeName as string) ?? null,
      dueDate: toDate(r.dueDate),
      staffDueDate: toDate(r.staffDueDate),
      completedAt: toDate(r.completedAt),
      lastActivityAt: toDate(r.lastActivityAt) ?? new Date(),
    }));

    return buildWorkOverview(rows, {
      now: new Date(),
      tzOffsetMinutes: opts.tzOffsetMinutes,
      terminalStatuses: terminal.map((t) => t.code),
    });
  }

  async complianceCalendar(firmId: string, opts: { restrictToUserId?: string | null } = {}) {
    const where: Record<string, unknown> = { firmId, generatedBy: 'recurrence' as Task['generatedBy'] };
    if (opts.restrictToUserId) {
      where.assignedToUserId = opts.restrictToUserId;
    }
    const tasks = await this.taskRepository.find({
      where,
      order: { dueDate: 'ASC' },
      take: 500,
    });
    return tasks.map((task) => ({
      id: task.id,
      title: task.title,
      customerId: task.customerId,
      serviceId: task.serviceId,
      status: task.status,
      assignedToUserId: task.assignedToUserId,
      dueDate: task.dueDate,
    }));
  }
}
