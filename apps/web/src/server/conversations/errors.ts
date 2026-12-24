import type { TransitionErrorCode } from '@sda/domain';

export type ConversationErrorCode =
  | 'not_found'
  | 'forbidden'
  | 'closed'
  | 'conflict'
  | 'draft_not_pending'
  | 'service_desk_unavailable'
  | TransitionErrorCode;

/** Conversation rule error, with an HTTP status for the routes. */
export class ConversationError extends Error {
  constructor(
    readonly code: ConversationErrorCode,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ConversationError';
  }
}
