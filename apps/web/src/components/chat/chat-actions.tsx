'use client';

import { createContext, useContext } from 'react';

/** Chat actions available to the cards (confirm draft, edit…). */
export interface ChatActions {
  readonly send: (text: string) => void;
  readonly draftAction: (draftId: string, action: 'confirm' | 'cancel') => void;
  readonly editDraft: (draftId: string) => void;
  /** An action is in progress (disables buttons). */
  readonly busy: boolean;
  /** Analyst view: the cards show the state, without the employee's buttons. */
  readonly readOnly?: boolean;
}

const noop = () => {};
export const ChatActionsContext = createContext<ChatActions>({
  send: noop,
  draftAction: noop,
  editDraft: noop,
  busy: false,
});

export const useChatActions = () => useContext(ChatActionsContext);
