import { z } from 'zod';

/**
 * Service desk vocabulary.
 * Internal values are stable identifiers; the labels people see live in the *_LABELS maps.
 */

// ─── Ticket type ─────────────────────────────────────────────────────────────
export const TICKET_TYPES = ['INC', 'REQ'] as const;
export const TicketTypeSchema = z.enum(TICKET_TYPES);
export type TicketType = z.infer<typeof TicketTypeSchema>;
export const TICKET_TYPE_LABELS: Record<TicketType, string> = {
  INC: 'Incident',
  REQ: 'Request',
};

// ─── Category ────────────────────────────────────────────────────────────────
export const CATEGORIES = ['access', 'network_vpn', 'hardware', 'software', 'email', 'other'] as const;
export const CategorySchema = z.enum(CATEGORIES);
export type Category = z.infer<typeof CategorySchema>;
export const CATEGORY_LABELS: Record<Category, string> = {
  access: 'Access',
  network_vpn: 'Network and VPN',
  hardware: 'Hardware',
  software: 'Software',
  email: 'Email',
  other: 'Other',
};

// ─── Priority ────────────────────────────────────────────────────────────────
export const PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;
export const PrioritySchema = z.enum(PRIORITIES);
export type Priority = z.infer<typeof PrioritySchema>;
export const PRIORITY_LABELS: Record<Priority, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

// ─── Who is affected (impact) ────────────────────────────────────────────────
export const IMPACTS = ['individual', 'team', 'company', 'unknown'] as const;
export const ImpactSchema = z.enum(IMPACTS);
export type Impact = z.infer<typeof ImpactSchema>;
export const IMPACT_LABELS: Record<Impact, string> = {
  individual: 'Only you',
  team: 'Your team',
  company: 'The whole company',
  unknown: 'Not provided',
};

// ─── Status ──────────────────────────────────────────────────────────────────
export const TICKET_STATUSES = [
  'awaiting_analyst',
  'in_progress',
  'awaiting_user',
  'approved',
  'resolved',
  'closed',
] as const;
export const TicketStatusSchema = z.enum(TICKET_STATUSES);
export type TicketStatus = z.infer<typeof TicketStatusSchema>;
export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  awaiting_analyst: 'Waiting for an analyst',
  in_progress: 'In progress',
  awaiting_user: 'Waiting for you',
  approved: 'Approved',
  resolved: 'Resolved',
  closed: 'Closed',
};

/** Statuses in which the ticket is still "open" (counts for duplicates). */
export const OPEN_STATUSES: readonly TicketStatus[] = ['awaiting_analyst', 'in_progress', 'awaiting_user', 'approved'];
export function isOpenStatus(status: TicketStatus): boolean {
  return OPEN_STATUSES.includes(status);
}

/** Statuses in which the clock is running against support. */
export const SLA_RUNNING_STATUSES: readonly TicketStatus[] = ['awaiting_analyst', 'in_progress', 'approved'];

// ─── Support groups and actors ───────────────────────────────────────────────
export const SUPPORT_GROUPS = ['N1', 'N2'] as const;
export const SupportGroupSchema = z.enum(SUPPORT_GROUPS);
export type SupportGroup = z.infer<typeof SupportGroupSchema>;

export const EMPLOYEE_ROLES = ['employee', 'analyst'] as const;
export const EmployeeRoleSchema = z.enum(EMPLOYEE_ROLES);
export type EmployeeRole = z.infer<typeof EmployeeRoleSchema>;

export const ACTOR_TYPES = ['employee', 'analyst', 'agent', 'system'] as const;
export const ActorTypeSchema = z.enum(ACTOR_TYPES);
export type ActorType = z.infer<typeof ActorTypeSchema>;

export const TICKET_SOURCES = ['agent', 'portal', 'analyst'] as const;
export const TicketSourceSchema = z.enum(TICKET_SOURCES);
export type TicketSource = z.infer<typeof TicketSourceSchema>;

export const TICKET_EVENT_KINDS = ['created', 'comment', 'status_changed', 'transferred', 'reopened'] as const;
export const TicketEventKindSchema = z.enum(TICKET_EVENT_KINDS);
export type TicketEventKind = z.infer<typeof TicketEventKindSchema>;

// ─── Entities ────────────────────────────────────────────────────────────────
const IsoDate = z.iso.datetime();

export const EmployeeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  email: z.email(),
  department: z.string().min(1),
  role: EmployeeRoleSchema,
  supportGroup: SupportGroupSchema.nullable(),
});
export type Employee = z.infer<typeof EmployeeSchema>;

/**
 * Service account for the Google Workspace integration: it has the analyst role only to READ
 * the ticket list (report). It is not a person, so it cannot sign in or open tickets.
 */
export const WORKSPACE_ACTOR_ID = 'svc-workspace';
export const isServiceAccount = (employee: Pick<Employee, 'id'>): boolean => employee.id.startsWith('svc-');

export const TicketSchema = z.object({
  /** The number of the connected ticket system: INC-20311, SD-42, 1234… */
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:#-]{0,63}$/),
  type: TicketTypeSchema,
  category: CategorySchema,
  title: z.string().min(1),
  description: z.string().min(1),
  priority: PrioritySchema,
  /** Why this priority was chosen (transparency). */
  priorityReason: z.string().nullable(),
  impact: ImpactSchema,
  status: TicketStatusSchema,
  requesterId: z.string().min(1),
  assignedGroup: SupportGroupSchema.nullable(),
  assigneeId: z.string().nullable(),
  source: TicketSourceSchema,
  createdAt: IsoDate,
  updatedAt: IsoDate,
  /** When the current deadline starts counting (opening, last support reply or reopening). */
  slaReferenceAt: IsoDate,
  resolvedAt: IsoDate.nullable(),
});
export type Ticket = z.infer<typeof TicketSchema>;

export const SlaInfoSchema = z.object({
  /** When the current deadline is due; null if the clock is paused or stopped. */
  dueAt: IsoDate.nullable(),
  overdue: z.boolean(),
  /** E.g. "4 business hours". */
  target: z.string(),
  /** The clock is not running (ticket waiting for the employee, resolved or closed). */
  paused: z.boolean(),
});
export type SlaInfo = z.infer<typeof SlaInfoSchema>;

/** Ticket as returned by the API, with the deadline and reopening already computed. */
export const TicketViewSchema = TicketSchema.extend({
  sla: SlaInfoSchema,
  canReopen: z.boolean(),
});
export type TicketView = z.infer<typeof TicketViewSchema>;

export const TicketEventSchema = z.object({
  id: z.number().int(),
  ticketId: z.string(),
  at: IsoDate,
  actorType: ActorTypeSchema,
  actorId: z.string().nullable(),
  kind: TicketEventKindSchema,
  body: z.string().nullable(),
});
export type TicketEvent = z.infer<typeof TicketEventSchema>;

export const ArticleSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  body: z.string().min(1),
  category: CategorySchema,
  tags: z.array(z.string()),
});
export type Article = z.infer<typeof ArticleSchema>;

export const ArticleHitSchema = ArticleSchema.extend({ score: z.number() });
export type ArticleHit = z.infer<typeof ArticleHitSchema>;

export const SIMILAR_REASONS = ['open_duplicate', 'reopenable'] as const;
export const SimilarTicketSchema = z.object({
  ticket: TicketViewSchema,
  score: z.number(),
  /** open_duplicate: update it instead of opening another; reopenable: resolved up to 7 days ago. */
  reason: z.enum(SIMILAR_REASONS),
});
export type SimilarTicket = z.infer<typeof SimilarTicketSchema>;

// ─── Operation inputs ────────────────────────────────────────────────────────
export const CreateTicketInputSchema = z.object({
  type: TicketTypeSchema,
  category: CategorySchema,
  title: z.string().trim().min(5).max(120),
  description: z.string().trim().min(10).max(4000),
  priority: PrioritySchema,
  priorityReason: z.string().trim().max(500).optional(),
  impact: ImpactSchema,
  /** Only analysts can open a ticket on someone else's behalf. */
  requesterId: z.string().min(1).optional(),
  source: TicketSourceSchema.default('agent'),
  /**
   * The service refuses (409) a ticket almost identical to another open one from the same employee.
   * Only send true after the employee confirms it is a different problem.
   */
  confirmedNotDuplicate: z.boolean().default(false),
});
export type CreateTicketInput = z.input<typeof CreateTicketInputSchema>;

export const AddCommentInputSchema = z.object({
  body: z.string().trim().min(1).max(4000),
});
export type AddCommentInput = z.infer<typeof AddCommentInputSchema>;

export const ReopenTicketInputSchema = z.object({
  reason: z.string().trim().min(3).max(2000),
});
export type ReopenTicketInput = z.infer<typeof ReopenTicketInputSchema>;

export const TransferTicketInputSchema = z.object({
  group: SupportGroupSchema,
  /** Case summary, so the analyst does not have to ask everything again. */
  summary: z.string().trim().min(10).max(2000),
});
export type TransferTicketInput = z.infer<typeof TransferTicketInputSchema>;

export const ResolveTicketInputSchema = z.object({
  /** How it was solved. It stays in the ticket history. */
  note: z.string().trim().max(2000).optional(),
});
export type ResolveTicketInput = z.infer<typeof ResolveTicketInputSchema>;

export const ChangeStatusInputSchema = z.object({
  status: TicketStatusSchema,
  note: z.string().trim().max(2000).optional(),
});
export type ChangeStatusInput = z.infer<typeof ChangeStatusInputSchema>;

export const TICKET_LIST_FILTERS = ['open', 'closed', 'all'] as const;
export const TicketListFilterSchema = z.enum(TICKET_LIST_FILTERS);
export type TicketListFilter = z.infer<typeof TicketListFilterSchema>;
/** Maximum tickets per listing (no pagination). Callers use it to know whether they got everything. */
export const TICKET_LIST_LIMIT = 100;
