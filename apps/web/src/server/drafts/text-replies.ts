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
const YES_PT = '(?:sim|isso mesmo|claro|ok|okay|confirmo|confirmado|correto|pode ser|pode sim|pode)';
const PRAISE_PT = '(?:otimo|perfeito|certo|certinho|beleza|exato|exatamente)';
const AGREE_PT = '(?:esta (?:certo|correto|perfeito|bom|otimo|ok)|e isso(?: mesmo)?)';
const VERB_PT =
  '(?:abrir|abre|abra|criar|cria|crie|enviar|envia|envie|mandar|manda|mande|confirmar|confirma|confirme|registrar|registra|registre|seguir|prosseguir)(?: (?:isso|assim|o chamado|o rascunho))?(?: (?:para|pra) mim)?';
const POLITE_PT = '(?: por favor| obrigad[oa]| valeu)*';
const APPROVALS_PT = [
  // "sim", "sim, está certo", "ok, pode enviar", "claro, obrigado"
  new RegExp(
    `^${YES_PT}(?: ${YES_PT})?(?: ${PRAISE_PT})?(?: ${AGREE_PT})?(?: (?:e )?(?:(?:pode|por favor) )?${VERB_PT})?${POLITE_PT}$`,
  ),
  // "pode abrir", "por favor, envie", "perfeito, pode mandar", "confirma o rascunho", "está certo"
  new RegExp(
    `^(?:(?:${PRAISE_PT} )?(?:pode|por favor) ${VERB_PT}|${PRAISE_PT} ${VERB_PT}|(?:confirmar|confirma|confirme)(?: (?:isso|o chamado|o rascunho))?|${AGREE_PT}(?: (?:pode )?${VERB_PT})?)${POLITE_PT}$`,
  ),
];
/** "ok, thanks" and "ok, great" are how people say goodbye. */
const GOODBYE = /^(?:ok|okay)(?: (?:ok|okay))*(?: (?:great|perfect|right|exactly))?(?: (?:thanks|thank you).*)?$/;

const GOODBYE_PT =
  /^(?:ok|okay)(?: (?:ok|okay))*(?: (?:otimo|perfeito|certo|certinho|beleza))?(?: (?:muito )?(?:obrigad[oa]|valeu).*)?$/;

export function isApproval(text: string): boolean {
  if (text.includes('?')) return false;
  const normalized = normalizeText(text);
  return (
    (/^(?:ok|okay)$/.test(normalized) || !(GOODBYE.test(normalized) || GOODBYE_PT.test(normalized))) &&
    [...APPROVALS, ...APPROVALS_PT].some((approval) => approval.test(normalized))
  );
}

const CANCELLATION =
  /^(?:cancel|nevermind|never|forget|discard|drop)(?: (?:cancel|nevermind|never|forget|discard|drop|it|the|draft|that|this|mind|about|please|ticket|thanks))*$/;
/** "cancela", "pode cancelar o rascunho", "esquece isso", "deixa pra lá" */
const CANCELLATION_PT =
  /^(?:(?:pode|quero|por favor) )?(?:(?:cancela|cancelar|cancele|esquece|esqueca|descarta|descartar|descarte)(?: (?:isso|o|esse|este|rascunho|chamado|por|favor|obrigado|obrigada|valeu))*|deixa (?:pra|para) la(?: (?:obrigado|obrigada|valeu))?)$/;
const MAX_CANCELLATION_WORDS = 6;

/**
 * "cancel", "never mind", "forget about it": short and made only of these words. The words are
 * counted outside the regular expression: counting inside it (`(?:\S+ ?){1,6}$`) tried every way
 * of splitting a long word and froze the server.
 */
export function isCancellation(text: string): boolean {
  const normalized = normalizeText(text);
  return (
    normalized.split(' ').length <= MAX_CANCELLATION_WORDS &&
    (CANCELLATION.test(normalized) || CANCELLATION_PT.test(normalized))
  );
}
