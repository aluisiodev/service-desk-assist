import { normalizeText } from '@sda/domain';

/**
 * Clear signs of a security incident, for the moments when no AI reads the message (or the AI
 * forgets): somebody fell for a fake message, a device was lost or stolen, an account or a
 * computer was broken into. It is not one to ask about security, to receive a suspicious email
 * without opening it, or to see a "strange message" in an app.
 */
const DEVICE = '(?:(?:work|company|corporate|cell|mobile) )*(?:laptop|notebook|computer|pc|phone|cellphone|tablet)';
/** What can come after the device: "I lost my laptop charger" and "the computer password" are something else. */
const DEVICE_END =
  '(?= (?:and|with|in|on|at|yesterday|today|last|this|while|during|when|so|it|is|was|has|had|i|what|from|but|somewhere|please|help)\\b|$)';
const SUSPICIOUS = '(?:phishing|suspicious|fake|scam|malicious|fraudulent)';
const ODD = `(?:${SUSPICIOUS}|strange|weird|unknown)`;
const DID =
  '(?<!\\b(?:not|never|nobody|t|without|before|if|should|have) )(?:clicked|opened|downloaded|answered|replied)';
const SMALL_WORDS =
  '(?: (?:on|to|in|from|inside|of|with|a|an|the|this|that|one|some|link|links|attachment|file|button|email|mail|and|it|was)){0,7}';

const SIGNS = [
  // "I clicked a link in a strange email", "opened a suspicious attachment"
  new RegExp(`\\b${DID}${SMALL_WORDS} ${ODD} (?:link|e ?mail|mail|attachment|sms)\\b`),
  new RegExp(`\\b${DID}${SMALL_WORDS} ${SUSPICIOUS} (?:file|page|site|website|message|form)\\b`),
  // "I typed my password into a fake page"
  new RegExp(
    `\\b(?:typed|entered|gave|put|sent|shared) (?:\\w+ ){0,4}(?:password|credentials|login|code) (?:\\w+ ){0,4}${ODD} (?:link|e ?mail|page|site|website|message|form|person|caller)\\b`,
  ),
  /\b(?:gave|shared|sent|told) (?:\w+ ){0,2}password to (?:someone|somebody|a stranger)\b/,
  /\bfell for (?:a|an|the|this|that) (?:\w+ )?(?:phishing|scam|fake|email|link)\b/,
  // "my laptop was stolen", "someone stole my phone", "I lost my work laptop"
  new RegExp(`\\b${DEVICE} (?:was|got|were|has been|is) (?:just )?(?:stolen|lost)\\b`),
  new RegExp(`\\b(?:stole|lost) (?:my|our|the) ${DEVICE}${DEVICE_END}`),
  new RegExp(
    `\\bleft (?:my|our|the) ${DEVICE} (?:in|on|at) (?:an?|the) (?:taxi|cab|uber|bus|train|plane|subway|airport|restaurant|bar)\\b`,
  ),
  // "my account was hacked", "our computers are infected"
  /\b(?:accounts?|passwords?|computers?|laptop|pc|e ?mail|servers?|network) (?:was|were|got|is|are|has been|have been|may have been|might have been|might be|may be) (?:hacked|compromised|leaked|infected|invaded)\b/,
  /\b(?:my password leaked|i (?:was|got|(?:have|ve) been) hacked)\b/,
  /\b(?:someone|somebody) (?:else )?(?:is using|logged into|logged in to|got into|broke into|accessed|has access to) (?:my|our) (?:account|e ?mail|computer|laptop|pc)\b/,
  new RegExp(`\\b${DEVICE} (?:has|got|caught|with) (?:a|some) virus\\b`),
  /\b(?:infected with|(?:got|caught|found|detected|there is) (?:a |some )?(?:malware|trojan|spyware|ransomware))\b/,
  /\b(?:files (?:are|were|got) (?:all )?encrypted|asking for (?:a )?ransom)\b/,
];

/** Normalizing removes the punctuation, so the sentence is split first. */
const clausesOf = (text: string): string[] => text.split(/[.,;:!?\n]+/).map(normalizeText);

export const isSecurityIncident = (text: string): boolean =>
  clausesOf(text).some((clause) => SIGNS.some((sign) => sign.test(clause)));

/** Written by people, not by the model: advice that is safe in all these cases. */
export const SECURITY_ADVICE =
  'This may be a security incident, so I called an analyst right away. Meanwhile, if you still have the device, disconnect it from the network and leave it on, and do not type your password anywhere until support tells you to.';
