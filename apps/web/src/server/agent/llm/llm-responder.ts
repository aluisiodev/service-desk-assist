import { Agent } from '@mastra/core/agent';
import { noopLogger } from '@mastra/core/logger';
import { RequestContext } from '@mastra/core/request-context';
import type { AgentStep, AgentTrace, MessageBlock, QuickReply } from '../../../lib/chat';
import { logger } from '../../log';
import { toTicketSummary } from '../ticket-summary';
import {
  ResponderUnavailableError,
  type AgentContext,
  type AgentEmitter,
  type AgentReply,
  type AgentResponder,
  type HandoffRequest,
} from '../types';
import { asksAboutIncident, isSecurityIncident, securityAdvice } from '../security-incident';
import { falseClaims, withoutFalseClaims, type FalseClaim } from './claims';
import { factsOf } from './facts';
import { toModelMessages } from './history';
import { buildInstructions } from './instructions';
import { AGENT_TOOLS, answerText, ReplyInputSchema, toFinalAnswer, TURN_KEY } from './tools';
import { TurnState, type TurnDeps } from './turn';

const log = logger('agent');

type AgentModel = ConstructorParameters<typeof Agent>[0]['model'];

export interface LlmResponderOptions {
  /** Name shown in "Answered by", e.g. "Gemini (gemini-flash-lite-latest)". */
  readonly name: string;
  /** Mastra router string ("google/…", "groq/…") or a model (tests). */
  readonly model: AgentModel;
  readonly deps: TurnDeps;
  readonly maxSteps?: number;
  readonly timeoutMs?: number;
  /**
   * 'required' forces the model to always use a tool (guarantees the decision is
   * recorded). Not every provider handles it well: on Groq, use 'auto'.
   */
  readonly toolChoice?: 'required' | 'auto';
  /** Provider-specific options (e.g. reasoning effort on Groq). */
  readonly providerOptions?: Record<string, Record<string, string>>;
}

/** Below this, with no other action, the agent asks an analyst for help. */
export const LOW_CONFIDENCE = 0.35;

/**
 * AI agent (Mastra). The model decides which tools to use; the code decides what is a
 * rule: cards built from real data, offering an analyst for an overdue ticket and
 * handing off when confidence is low.
 */
export class LlmResponder implements AgentResponder {
  readonly name: string;
  private readonly agent: Agent;
  private readonly deps: TurnDeps;
  private readonly maxSteps: number;
  private readonly timeoutMs: number;
  private readonly toolChoice: 'required' | 'auto';
  private readonly providerOptions: Record<string, Record<string, string>> | undefined;

  constructor(opts: LlmResponderOptions) {
    this.name = opts.name;
    this.deps = opts.deps;
    this.maxSteps = opts.maxSteps ?? 8;
    this.timeoutMs = opts.timeoutMs ?? 45_000;
    this.toolChoice = opts.toolChoice ?? 'required';
    this.providerOptions = opts.providerOptions;
    this.agent = new Agent({
      id: 'service-desk-assist',
      name: 'Service-desk assist',
      instructions: ({ requestContext }) => buildInstructions(requestContext.get(TURN_KEY as never) as TurnState),
      model: opts.model,
      tools: AGENT_TOOLS,
    });
    // Mastra would log the errors of the provider in full, with parts of the conversation.
    this.agent.__setLogger(noopLogger);
  }

  /**
   * Generates the reply. If the model gets the FORMAT wrong (invalid tool call or a reply
   * with no decision), it tries once more: it is a matter of luck, and the second usually works.
   * A provider failure (quota, down, timeout) goes straight to the next one in the chain.
   */
  async respond(ctx: AgentContext, emit?: AgentEmitter): Promise<AgentReply> {
    const started = Date.now();
    const refusedClaims: FalseClaim[] = [];
    let previous: string | null = null;
    for (let attempt = 1; ; attempt++) {
      const turn = new TurnState(ctx, this.deps, emit, refusedClaims);
      if (previous) {
        turn.step({ label: 'the model got the format wrong, tried again', detail: previous, status: 'error' });
      }
      try {
        return await this.attempt(ctx, turn, started);
      } catch (err) {
        if (err instanceof MalformedOutputError && attempt < MAX_ATTEMPTS) {
          previous = err.message;
          continue;
        }
        throw err;
      }
    }
  }

  private async attempt(ctx: AgentContext, turn: TurnState, started: number): Promise<AgentReply> {
    const requestContext = new RequestContext();
    requestContext.set(TURN_KEY as never, turn as never);

    let text = '';
    let tokens: number | undefined;
    const tools: string[] = [];
    const timeoutMs = Math.min(this.timeoutMs, (ctx.aiDeadline ?? Infinity) - Date.now());
    if (timeoutMs < Math.min(this.timeoutMs, MIN_ATTEMPT_MS)) {
      throw new ResponderUnavailableError(this.name, 'no time left for another AI attempt');
    }
    try {
      const output = await this.agent.stream(toModelMessages(ctx.history), {
        requestContext,
        maxSteps: this.maxSteps,
        // Stops as soon as the final answer is delivered (no extra text step).
        stopWhen: [() => turn.final !== null],
        toolChoice: this.toolChoice,
        ...(this.providerOptions ? { providerOptions: this.providerOptions } : {}),
        modelSettings: {
          temperature: 0.2,
          maxOutputTokens: 1200,
          maxRetries: 1,
          timeout: { totalMs: timeoutMs, stepMs: Math.min(timeoutMs, 25_000) },
        },
      });
      for await (const chunk of output.fullStream) {
        if (chunk.type === 'error') throw (chunk.payload as { error?: unknown }).error ?? new Error('model error');
        if (chunk.type === 'tool-call') tools.push((chunk.payload as { toolName: string }).toolName);
      }
      text = (await output.text) ?? '';
      const usage = (await output.usage) as { totalTokens?: number } | undefined;
      tokens = usage?.totalTokens;
    } catch (err) {
      await this.discard(turn);
      const Kind = isMalformedOutput(err) ? MalformedOutputError : ResponderUnavailableError;
      throw new Kind(this.name, describeError(err), { cause: err });
    }

    // Some models (e.g. gpt-oss on Groq) write the final answer in the text instead of
    // calling the tool. We read the decision from there so it is not lost.
    if (!turn.final && text.trim()) {
      const salvaged = salvageFinalAnswer(text);
      if (salvaged) {
        turn.final = salvaged;
        turn.steps.push({
          label: 'read the decision written in the text',
          detail: 'The model wrote the answer in the text instead of calling the "reply" tool.',
        });
      }
    }

    // With no recorded decision, the reply does not go to the employee: there is no "why?"
    // to show and the text may claim something no tool did. The turn is undone and the
    // fallback chain tries the next one (another AI or basic mode).
    // A reply sent back that the model did not correct still counts, without its false sentences.
    const final = turn.final ?? turn.refused;
    if (!final) {
      await this.discard(turn);
      throw new MalformedOutputError(
        this.name,
        text.trim()
          ? 'the model replied without recording the decision; the reply was discarded'
          : 'the model finished without a reply',
      );
    }

    // Rule: the employee does not read about something that did not happen. If the model insists (or
    // wrote the answer as text, with no chance to correct it), those sentences are cut.
    const facts = factsOf(turn);
    const claims = falseClaims(answerText(final), facts);
    if (claims.length > 0) turn.recordClaims(claims, 'cut from the reply what did not happen');
    const question = withoutFalseClaims(final.question ?? '', facts);
    const message = withoutFalseClaims(final.message, facts) || question || neutralText(turn);
    if (!message) {
      await this.discard(turn);
      throw new MalformedOutputError(this.name, 'the reply only said things that did not happen');
    }

    const blocks: MessageBlock[] = [];
    const steps: AgentStep[] = turn.steps;

    // Cards: only for tickets the tools returned in this turn (or fetched now, with
    // privacy enforced by the service desk).
    const shown = [];
    for (const id of final.showTickets) {
      const key = this.deps.serviceDesk.numbers.normalize(id);
      if (!key) continue;
      const ticket = turn.tickets.get(key) ?? (await turn.sd.getTicket(key).catch(() => null));
      if (ticket) shown.push(ticket);
    }
    if (shown.length === 1) blocks.push({ type: 'ticket_card', ticket: toTicketSummary(shown[0]!) });
    if (shown.length > 1) blocks.push({ type: 'ticket_list', tickets: shown.map(toTicketSummary), selectable: true });

    const article = final.showArticle ? turn.articles.get(final.showArticle) : undefined;
    if (article) blocks.push({ type: 'article', id: article.id, title: article.title, body: article.body });

    if (turn.draft) blocks.push({ type: 'ticket_draft', draft: turn.draft });

    const options: QuickReply[] = final.options.map((label) => ({ label }));
    // Rule: overdue ticket, or a question about a security incident → offer an analyst, even if the model forgets.
    const why = shown.some((t) => t.sla.overdue)
      ? 'overdue ticket'
      : asksAboutIncident(ctx.text)
        ? 'question about a security incident'
        : null;
    if (why && !turn.handoff && !options.some((o) => /anal(?:yst|ista)/i.test(o.label))) {
      options.splice(3, options.length, { label: 'Talk to an analyst' }); // Only four are shown.
      steps.push({ label: 'offered an analyst', detail: `Rule: ${why}.` });
    }
    // The question goes above the buttons; without buttons, it goes in the text.
    const unasked = message.includes(question) ? '' : question;
    const withButtons = !turn.draft && options.length > 0;
    if (withButtons) {
      blocks.push({
        type: 'quick_replies',
        ...(unasked ? { question: unasked } : {}),
        options: options.slice(0, 4),
      });
    }

    // Rule: not confident and no other action → asks an analyst for help.
    let handoff: HandoffRequest | undefined = turn.handoff ?? undefined;
    let reply = unasked && !withButtons ? `${message}\n\n${unasked}` : message;
    if (!handoff && !turn.draft && isSecurityIncident(ctx.text)) {
      // Rule: a possible security incident does not wait, even if the model forgets.
      handoff = {
        reason: 'security',
        group: 'N2',
        summary: `Possible security incident. The agent understood: ${final.understood}. Last message: "${ctx.text}"`,
      };
      steps.push({ label: 'called an analyst', detail: 'Rule: possible security incident.' });
      reply = `${reply}\n\n${securityAdvice(ctx.text)}`;
    } else if (!handoff && !turn.draft && final.confidence < LOW_CONFIDENCE) {
      handoff = {
        reason: 'low_confidence',
        group: 'N1',
        confidence: final.confidence,
        summary: `The agent was not confident enough to decide (confidence ${Math.round(final.confidence * 100)}%). It understood: ${final.understood}. Last message: "${ctx.text}"`,
      };
      steps.push({
        label: 'asked an analyst for help',
        detail: `Confidence ${Math.round(final.confidence * 100)}%, below ${LOW_CONFIDENCE * 100}%.`,
      });
      reply = `${reply}\n\nI am not confident enough to solve this on my own, so I called an analyst to help.`;
    }

    const trace: AgentTrace = {
      engine: this.name,
      intent: final.intent,
      understood: final.understood,
      confidence: final.confidence,
      reasoning: final.reasoning,
      steps,
      ...(turn.refusedClaims.length > 0 ? { refusedClaims: turn.refusedClaims } : {}),
      tools,
      durationMs: Date.now() - started,
      ...(tokens !== undefined ? { tokens } : {}),
    };

    return { messages: [{ text: reply, blocks, trace }], ...(handoff ? { handoff } : {}) };
  }

  /**
   * Undoes what the turn saved before failing: the draft never reached the employee, so it
   * cannot stay pending (a later "yes" would confirm something they have not seen). The
   * draft that was pending before the turn is valid again.
   */
  private async discard(turn: TurnState): Promise<void> {
    if (!turn.draft) return;
    await this.deps.drafts
      .discard(turn.draft.id, turn.ctx.pendingDraft ?? null, turn.ctx.now)
      .catch((err: unknown) => log.warn('could not undo the draft', { draft: turn.draft?.id }, err));
  }
}

/** For when nothing the model wrote could be kept, but what the tools did is worth showing. */
function neutralText(turn: TurnState): string {
  if (turn.draft) return 'I prepared this draft. Please review it: nothing is sent until you confirm.';
  if (turn.handoff) return 'I called an analyst to help you. They will reply here.';
  return '';
}

/** Attempts per reply when the model gets the format wrong (not when the provider fails). */
const MAX_ATTEMPTS = 2;
/** With less time than this, a model rarely finishes: better to answer in basic mode right away. */
const MIN_ATTEMPT_MS = 3_000;

/** The model replied, but in the wrong format: worth another try before switching providers. */
class MalformedOutputError extends ResponderUnavailableError {}

/**
 * Malformed tool call, refused by the provider (e.g. Groq: "Parsing failed",
 * "attempted to call tool 'json' which was not in request.tools").
 */
export function isMalformedOutput(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { statusCode?: number; status?: number; message?: string };
  const status = e.statusCode ?? e.status;
  return (
    (status === undefined || status === 400) &&
    /tool call validation|parsing failed|failed_generation|not in request\.tools/i.test(e.message ?? '')
  );
}

/** Short message with no sensitive data, for the decision record. */
function describeError(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { statusCode?: number; status?: number; name?: string; message?: string; lastError?: unknown };
    // After its own retries, the AI SDK wraps the provider's error ("Failed after 2 attempts…").
    if (e.lastError) return describeError(e.lastError);
    const status = e.statusCode ?? e.status;
    if (status === 429 || /rate limit|tokens per day|requests per day/i.test(e.message ?? '')) {
      return 'provider usage limit reached (429)';
    }
    if (status === 401 || status === 403) return `provider key refused (${status})`;
    if (status && status >= 500) return `provider down (${status})`;
    if (e.name?.includes('Timeout')) return 'response timed out';
    if (e.message?.match(/api key/i)) return 'provider key missing or invalid';
    if (e.message) return e.message.slice(0, 160);
  }
  return 'unknown provider failure';
}

/**
 * Reads the decision the model wrote in the text instead of calling `reply`. Accepts the
 * two formats seen in gpt-oss: a JSON object and a "key: value" list. It only accepts the
 * result if every required field passes the schema.
 */
export function salvageFinalAnswer(text: string): ReturnType<typeof toFinalAnswer> | null {
  for (const raw of [jsonFields(text), keyValueFields(text)]) {
    if (!raw) continue;
    // null → absent (the schema uses optional fields); lowercase keys, as in the schema.
    const cleaned = Object.fromEntries(
      Object.entries(raw)
        .filter(([, v]) => v !== null)
        .map(([k, v]) => [k.toLowerCase().trim(), v]),
    );
    const parsed = ReplyInputSchema.safeParse(cleaned);
    if (parsed.success) return toFinalAnswer(parsed.data);
  }
  return null;
}

function jsonFields(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const raw: unknown = JSON.parse(text.slice(start, end + 1));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Keys of the `reply` tool. */
const KEY_PATTERN =
  /(?<![\p{L}_])["']?(message|intent|understanding|confidence|reason|show_tickets|show_article|question|options)["']?\s*:/giu;

/** `confidence: 0.98 understanding: "..." options: ["a", "b"]` → object. */
function keyValueFields(text: string): Record<string, unknown> | null {
  const matches = [...text.matchAll(KEY_PATTERN)];
  if (matches.length < 2) return null;
  const out: Record<string, unknown> = {};
  matches.forEach((m, i) => {
    const from = m.index + m[0].length;
    const to = matches[i + 1]?.index ?? text.length;
    out[m[1]!] = parseValue(text.slice(from, to));
  });
  return out;
}

function parseValue(raw: string): unknown {
  const value = raw
    .trim()
    .replace(/[,;}]+$/, '')
    .trim();
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value.replace(/^["“']|["”']$/g, '').trim();
  }
}
