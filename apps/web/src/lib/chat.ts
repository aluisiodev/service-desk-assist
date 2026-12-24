import {
  CategorySchema,
  ConversationStatusSchema,
  HandoffReasonSchema,
  ImpactSchema,
  PrioritySchema,
  TicketStatusSchema,
  TicketTypeSchema,
} from '@sda/domain';
import { z } from 'zod';

/**
 * Chat message contract, shared between server and browser.
 * "Blocks" are the rich elements of a message (ticket cards, selection, quick
 * replies); they are validated when leaving the database and when reaching the browser.
 */

export const MESSAGE_ROLES = ['employee', 'agent', 'analyst', 'system'] as const;
export const MessageRoleSchema = z.enum(MESSAGE_ROLES);
export type MessageRole = z.infer<typeof MessageRoleSchema>;

/** Ticket summary used in the cards (no data from other employees). */
export const TicketSummarySchema = z.object({
  id: z.string(),
  type: TicketTypeSchema,
  title: z.string(),
  description: z.string(),
  category: CategorySchema,
  priority: PrioritySchema,
  status: TicketStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  dueAt: z.string().nullable(),
  overdue: z.boolean(),
  slaTarget: z.string(),
});
export type TicketSummary = z.infer<typeof TicketSummarySchema>;

export const QuickReplySchema = z.object({
  label: z.string().min(1).max(80),
  /** Text sent on click; if absent, the label itself is sent. */
  value: z.string().max(500).optional(),
});
export type QuickReply = z.infer<typeof QuickReplySchema>;

export const DRAFT_KINDS = ['create', 'comment', 'reopen'] as const;
export const DraftKindSchema = z.enum(DRAFT_KINDS);
export type DraftKind = z.infer<typeof DraftKindSchema>;

export const DRAFT_STATUSES = ['pending', 'confirmed', 'cancelled', 'superseded'] as const;
export const DraftStatusSchema = z.enum(DRAFT_STATUSES);
export type DraftStatus = z.infer<typeof DraftStatusSchema>;

/** Data of a new ticket, already classified by the code (priority and deadline). */
export const NewTicketDraftSchema = z.object({
  type: TicketTypeSchema,
  category: CategorySchema,
  title: z.string(),
  description: z.string(),
  priority: PrioritySchema,
  priorityReason: z.string(),
  impact: ImpactSchema,
  /** Deadline for the first reply if the ticket is created now. */
  dueAt: z.string(),
  slaTarget: z.string(),
  /** The employee saw the similar open ticket and said that this problem is a different one. */
  notDuplicate: z.boolean().optional(),
});
export type NewTicketDraft = z.infer<typeof NewTicketDraftSchema>;

/** Update (added information or reopening) of an existing ticket. */
export const TicketUpdateDraftSchema = z.object({
  ticketId: z.string(),
  ticketTitle: z.string(),
  text: z.string(),
});
export type TicketUpdateDraft = z.infer<typeof TicketUpdateDraftSchema>;

/**
 * Draft shown for confirmation. Nothing is saved to the service desk before the employee
 * confirms (rule: only creates or updates after confirmation).
 */
export const DraftViewSchema = z.discriminatedUnion('kind', [
  z.object({
    id: z.string(),
    kind: z.literal('create'),
    status: DraftStatusSchema,
    ticketId: z.string().nullable(),
    data: NewTicketDraftSchema,
  }),
  z.object({
    id: z.string(),
    kind: z.enum(['comment', 'reopen']),
    status: DraftStatusSchema,
    ticketId: z.string().nullable(),
    data: TicketUpdateDraftSchema,
  }),
]);
export type DraftView = z.infer<typeof DraftViewSchema>;

export const MessageBlockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ticket_list'), tickets: z.array(TicketSummarySchema), selectable: z.boolean() }),
  z.object({ type: z.literal('ticket_card'), ticket: TicketSummarySchema }),
  z.object({
    type: z.literal('quick_replies'),
    question: z.string().optional(),
    options: z.array(QuickReplySchema).min(1).max(6),
  }),
  z.object({ type: z.literal('article'), id: z.string(), title: z.string(), body: z.string() }),
  z.object({ type: z.literal('ticket_draft'), draft: DraftViewSchema }),
]);
export type MessageBlock = z.infer<typeof MessageBlockSchema>;

/** A visible agent action ("checked your tickets"), with an optional detail. */
export const AgentStepSchema = z.object({
  label: z.string(),
  detail: z.string().optional(),
  status: z.enum(['ok', 'error']).optional(),
});
export type AgentStep = z.infer<typeof AgentStepSchema>;

/**
 * Record of the agent's decision for one reply: what it understood, what it did, how
 * confident it was and why. This makes every decision visible.
 */
export const AgentTraceSchema = z.object({
  /** Who replied: the AI model or basic mode (no AI). */
  engine: z.string(),
  intent: z.string().optional(),
  understood: z.string().optional(),
  confidence: z.number().min(0).max(1).optional(),
  reasoning: z.string().optional(),
  steps: z.array(AgentStepSchema),
  /** What the AI wrote and the app sent back or cut, because nothing the system did supports it. */
  refusedClaims: z
    .array(z.object({ kind: z.enum(['false_action', 'invented_number', 'invented_deadline']), excerpt: z.string() }))
    .optional(),
  /** Tools the AI called, in order (e.g. search_help_center → reply). */
  tools: z.array(z.string()).optional(),
  durationMs: z.number().optional(),
  /** Tokens spent on the reply (cost per conversation). */
  tokens: z.number().optional(),
});
export type AgentTrace = z.infer<typeof AgentTraceSchema>;

export const ChatMessageSchema = z.object({
  id: z.string(),
  seq: z.number().int(),
  role: MessageRoleSchema,
  authorName: z.string().nullable(),
  text: z.string(),
  blocks: z.array(MessageBlockSchema),
  trace: AgentTraceSchema.nullable(),
  createdAt: z.string(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

export const ConversationViewSchema = z.object({
  id: z.string(),
  status: ConversationStatusSchema,
  employeeMessageCount: z.number().int(),
  messageLimit: z.number().int(),
  assignedAnalystName: z.string().nullable(),
  handoffReason: HandoffReasonSchema.nullable(),
  createdAt: z.string(),
});
export type ConversationView = z.infer<typeof ConversationViewSchema>;

export const ChatSnapshotSchema = z.object({
  conversation: ConversationViewSchema,
  messages: z.array(ChatMessageSchema),
});
export type ChatSnapshot = z.infer<typeof ChatSnapshotSchema>;

export const SendMessageInputSchema = z.object({
  text: z.string().trim().min(1, 'Write a message.').max(2000, 'Message too long (max. 2000 characters).'),
});

/** Events sent to the browser while the reply is generated (NDJSON). */
export const ChatStreamEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('message'), message: ChatMessageSchema }),
  z.object({ type: z.literal('step'), step: AgentStepSchema }),
  z.object({ type: z.literal('text'), delta: z.string() }),
  z.object({ type: z.literal('done'), conversation: ConversationViewSchema, messages: z.array(ChatMessageSchema) }),
  z.object({ type: z.literal('error'), error: z.object({ code: z.string(), message: z.string() }) }),
]);
export type ChatStreamEvent = z.infer<typeof ChatStreamEventSchema>;

export const ChatActionResultSchema = z.object({
  conversation: ConversationViewSchema,
  messages: z.array(ChatMessageSchema),
});
export type ChatActionResult = z.infer<typeof ChatActionResultSchema>;
