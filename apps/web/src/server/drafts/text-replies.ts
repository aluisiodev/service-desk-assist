import { normalizeText } from '@sda/domain';

/**
 * Answers to a draft written as text. The whole sentence must be an approval: a yes ("yes,
 * please") or a request to go on ("perfect, go ahead"). Thanks, praise and goodbyes ("great,
 * thanks", "ok, that's all") are not, and neither is a question.
 */
const YES = '(?:yes|y|yep|yeah|sure|ok|okay|confirm|confirmed|correct)';
const PRAISE = '(?:great|perfect|right|exactly|(?:it |that )?looks good)';
const AGREE = '(?:(?:that s|that is|it s|it is|looks) (?:right|correct|good|perfect)|it is)';
const GO_ON =
  '(?:go ahead|do it|please do|(?:you can |please )*(?:open|create|send|submit|confirm)(?: (?:it|that|the ticket))?(?: for me)?)';
const POLITE = '(?: please| thanks| thank you)*';
const APPROVALS = [
  // "yes", "yes, that is correct", "ok, you can send it", "sure, thanks"
  new RegExp(`^${YES}(?: ${YES})*(?: ${PRAISE})?(?: ${AGREE})?(?: (?:and )?${GO_ON})*${POLITE}$`),
  // "go ahead", "please open it", "please do", "confirm it", "perfect, go ahead", "that is correct"
  new RegExp(
    `^(?:${PRAISE} ${GO_ON}|go ahead|please ${GO_ON}|please do|confirm (?:it|that|the ticket)|that (?:is|s) (?:right|correct))(?: (?:and )?${GO_ON})*${POLITE}$`,
  ),
];
/** "ok, thanks" and "ok, great" are how people say goodbye. */
const GOODBYE = /^(?:ok|okay)(?: (?:ok|okay))*(?: (?:great|perfect|right|exactly))?(?: (?:thanks|thank you).*)?$/;

export function isApproval(text: string): boolean {
  if (text.includes('?')) return false;
  const normalized = normalizeText(text);
  return (
    (/^(?:ok|okay)$/.test(normalized) || !GOODBYE.test(normalized)) &&
    APPROVALS.some((approval) => approval.test(normalized))
  );
}

const CANCELLATION =
  /^(?:cancel|nevermind|never|forget|discard|drop)(?: (?:cancel|nevermind|never|forget|discard|drop|it|the|draft|that|this|mind|about|please|ticket|thanks))*$/;
const MAX_CANCELLATION_WORDS = 6;

/**
 * "cancel", "never mind", "forget about it": short and made only of these words. The words are
 * counted outside the regular expression: counting inside it (`(?:\S+ ?){1,6}$`) tried every way
 * of splitting a long word and froze the server.
 */
export function isCancellation(text: string): boolean {
  const normalized = normalizeText(text);
  return normalized.split(' ').length <= MAX_CANCELLATION_WORDS && CANCELLATION.test(normalized);
}
