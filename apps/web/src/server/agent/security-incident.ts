import { normalizeText } from '@sda/domain';

/**
 * Clear signs of a security incident, for the moments when no AI reads the message (or the AI
 * forgets): somebody fell for a fake message, a device was lost or stolen, an account or a
 * computer was broken into. In English and Portuguese.
 *
 * It is not one to ask about security ("how do I know if my account was hacked?"), to receive a
 * suspicious email without opening it, or to see a "strange message" in an app.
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
const BROKEN_INTO =
  '(?:was|were|got|is|are|has been|have been|may have been|might have been|might be|may be) (?:hacked|compromised|leaked|infected|invaded)';
const GOT_INTO = '(?:is using|logged into|logged in to|got into|broke into|accessed|has access to)';

// Portuguese, without accents: normalizing removes them.
const PT_DEVICE =
  '(?:notebook|laptop|computador|pc|celular|telefone|smartphone|tablet)(?: (?:da empresa|do trabalho|de trabalho|corporativo))?';
const PT_DEVICE_END =
  '(?= (?:e|com|no|na|num|numa|em|ontem|hoje|ao|quando|enquanto|durante|que|mas|preciso|ajuda|socorro|por favor|essa|esta|semana)\\b|$)';
const PT_MY = '(?:(?:o|a|os|as) )?(?:meu|minha|nosso|nossa|meus|nossos)';
const PT_SUSPICIOUS = '(?:suspeit[oa]|fals[oa]|malicios[oa]|fraudulent[oa]|de phishing|phishing|de golpe)';
const PT_ODD = `(?:${PT_SUSPICIOUS}|estranh[oa]|desconhecid[oa])`;
const PT_DID = '(?<!\\b(?:nao|nunca|nem|quase|sem|antes|se) )(?:cliquei|abri|baixei|respondi|acessei)';
const PT_SMALL_WORDS =
  '(?: (?:em|no|na|num|numa|nesse|neste|naquele|um|uma|o|a|esse|este|aquele|de|do|da|que|veio|recebi|por|dentro|link|anexo|botao|arquivo|email|e|mail)){0,8}';
const PT_BROKEN_INTO =
  '(?:foi|foram|esta|estao|pode ter sido) (?:hackead|invadid|vazad|comprometid|infectad|clonad|sequestrad)[oa]s?';
const PT_GOT_INTO = '(?:entrou|acessou|logou|invadiu|esta usando|esta acessando|tem acesso)(?: (?:em|n[oa]|[oa]))?';

/** Who tricks people out of a password. */
const CROOK = '(?:scammer|hacker|criminal|fraudster|con artist|con man|thief|impostor|crook)s?';
const PT_CROOK = '(?:golpista|estelionatario|hacker|criminoso|bandido|ladrao|fraudador|impostor|falsario)s?';
const SECRET = '(?:passwords?|credentials|login|access code|security code|verification code)';
const PT_SECRET = '(?:senhas?|credenciais|login|codigo)';

const any = (...sources: string[]): readonly RegExp[] => sources.map((s) => new RegExp(`\\b(?:${s})\\b`, 'g'));

/** What the incident is about, which decides the advice. */
type Subject = 'missing_device' | 'device' | 'account';

const SIGNS: Readonly<Record<Subject, readonly RegExp[]>> = {
  missing_device: any(
    // "my laptop was stolen", "someone stole my phone", "I lost my work laptop"
    `${DEVICE} (?:was|got|were|has been|is) (?:just )?(?:stolen|lost)`,
    `(?:stole|lost) (?:my|our|the) ${DEVICE}${DEVICE_END}`,
    `left (?:my|our|the) ${DEVICE} (?:in|on|at) (?:an?|the) (?:taxi|cab|uber|bus|train|plane|subway|airport|restaurant|bar)`,
    // "roubaram meu notebook", "meu celular foi furtado", "perdi o notebook da empresa"
    `(?:roubaram|furtaram|perdi) (?:${PT_MY}|o) ${PT_DEVICE}${PT_DEVICE_END}`,
    `${PT_DEVICE} (?:foi|acabou de ser) (?:roubado|furtado|perdido)`,
    `assalt\\w+ (?:\\w+ ){0,6}levaram (?:${PT_MY}|o) ${PT_DEVICE}`,
    `(?:esqueci|deixei) (?:${PT_MY}|o) ${PT_DEVICE} (?:no|na|num|numa|em um|em uma) (?:taxi|uber|onibus|trem|metro|aviao|aeroporto|restaurante|bar)`,
  ),
  device: any(
    // "I clicked a link in a strange email", "opened a suspicious attachment"
    `${DID}${SMALL_WORDS} ${ODD} (?:link|e ?mail|mail|attachment|sms)`,
    `${DID}${SMALL_WORDS} ${SUSPICIOUS} (?:file|page|site|website|message|form)`,
    'fell for (?:a|an|the|this|that) (?:\\w+ )?(?:phishing|scam|fake|email|link)',
    `(?:computers?|laptop|pc|servers?|network) ${BROKEN_INTO}`,
    `(?:someone|somebody) (?:else )?${GOT_INTO} (?:my|our) (?:computer|laptop|pc)`,
    `${DEVICE} (?:has|got|caught|with) (?:a|some) virus`,
    'infected with|(?:got|caught|found|detected|there is) (?:a |some )?(?:malware|trojan|spyware|ransomware)',
    'files (?:are|were|got) (?:all )?encrypted|asking for (?:a )?ransom',
    // "cliquei num link suspeito", "abri o anexo de um email estranho", "caí num golpe"
    `${PT_DID}${PT_SMALL_WORDS} (?:link|e ?mail|anexo|sms) ${PT_ODD}`,
    `${PT_DID}${PT_SMALL_WORDS} (?:arquivo|pagina|site|mensagem|formulario) ${PT_SUSPICIOUS}`,
    'cai (?:em|n[oa]|num|numa)(?: uma?)? (?:golpe|phishing|fraude)',
    `(?:computador(?:es)?|notebook|laptop|pc|celular|servidor(?:es)?|rede) ${PT_BROKEN_INTO}`,
    `(?:hackearam|invadiram|clonaram) (?:${PT_MY}|o) (?:${PT_DEVICE}|servidor)`,
    `alguem ${PT_GOT_INTO} (?:meu|nosso) (?:computador|notebook|laptop|pc)`,
    `${PT_DEVICE} (?:esta com|pegou|tem|com) (?:um )?virus`,
    '(?:peguei|encontrei|achei|encontramos|detectou|encontrou) (?:um )?(?:malware|trojan|spyware|ransomware)',
    'arquivos (?:foram|estao|ficaram) (?:todos )?(?:criptografados|sequestrados)|pedindo (?:um )?resgate',
  ),
  account: any(
    // "I typed my password into a fake page"
    `(?:typed|entered|gave|put|sent|shared) (?:\\w+ ){0,4}(?:password|credentials|login|code) (?:\\w+ ){0,4}${ODD} (?:link|e ?mail|page|site|website|message|form|person|caller)`,
    '(?:gave|shared|sent|told) (?:\\w+ ){0,2}password to (?:someone|somebody|a stranger)',
    // "I gave my password to a scammer", "I told a scammer my password", "a scammer got my password"
    `(?:gave|given|shared|sent|told|passed|handed|read|disclosed) (?:\\w+ ){0,4}${SECRET} (?:\\w+ ){0,5}?(?:to|with) (?:\\w+ ){0,2}?${CROOK}`,
    `(?:gave|given|sent|told) (?:(?:a|an|the|some) )?${CROOK} (?:\\w+ ){0,3}${SECRET}`,
    `${CROOK} (?:now )?(?:has|have|got|stole|took|knows|know) (?:my|our) (?:\\w+ )?${SECRET}`,
    `(?:someone|somebody) (?:\\w+ ){0,6}?(?:got|stole) my (?:\\w+ )?${SECRET}`,
    // "my account was hacked"
    `(?:accounts?|passwords?|e ?mail) ${BROKEN_INTO}`,
    'my password leaked|i (?:was|got|(?:have|ve) been) hacked',
    `(?:someone|somebody) (?:else )?${GOT_INTO} (?:my|our) (?:account|e ?mail)`,
    // "digitei minha senha num site falso", "minha conta foi hackeada", "minha senha vazou"
    `(?:digitei|coloquei|informei|passei|enviei|mandei|inseri) (?:\\w+ ){0,3}(?:senha|login|credenciais|codigo) (?:\\w+ ){0,4}(?:link|e ?mail|pagina|site|mensagem|formulario|pessoa) ${PT_ODD}`,
    '(?:passei|dei|informei|falei|mandei|enviei) (?:a )?(?:minha )?senha (?:\\w+ ){0,2}(?:para|pra) (?:alguem|um estranho|um desconhecido)',
    // "passei minha senha para um golpista", "dei a um golpista a minha senha", "um golpista pegou minha senha"
    `(?:passei|dei|informei|falei|contei|mandei|enviei|entreguei|forneci|compartilhei|revelei) (?:\\w+ ){0,3}${PT_SECRET} (?:\\w+ ){0,5}?(?:para|pra|pro|pros|a|ao|aos|com) (?:\\w+ ){0,2}?${PT_CROOK}`,
    `(?:passei|dei|informei|falei|contei|mandei|enviei|entreguei|forneci|revelei) (?:para|pra|pro|a|ao) (?:\\w+ )?${PT_CROOK} (?:\\w+ ){0,3}${PT_SECRET}`,
    `${PT_CROOK} (?:ja )?(?:tem|pegou|pegaram|conseguiu|conseguiram|descobriu|roubou|roubaram|sabe) (?:a )?(?:minha|nossa) ${PT_SECRET}`,
    `alguem (?:\\w+ ){0,6}?(?:pegou|roubou|descobriu) (?:a )?minha ${PT_SECRET}`,
    `(?:contas?|senhas?|e ?mail) ${PT_BROKEN_INTO}`,
    '(?:minha|nossa) senha vazou|vazaram (?:a )?minha senha|fui hackead[oa]',
    `(?:hackearam|invadiram|clonaram) ${PT_MY} (?:conta|e ?mail)`,
    `alguem ${PT_GOT_INTO} (?:minha|meu|nossa) (?:conta|e ?mail)`,
  ),
};
const SUBJECTS = Object.keys(SIGNS) as Subject[];

/** Words that can stand between "if" and the sign: "if someone in my team clicked…". */
const SUBJECT_WORDS =
  '(?: +(?:i|we|you|he|she|they|someone|somebody|anyone|a|an|the|my|our|your|in|on|of|from|or|and|ever|already|accidentally|colleague|coworker|employee|user|team|eu|alguem|o|um|uma|meu|minha|nosso|nossa|da|do|de|ou|e|colega|funcionario|usuario|equipe))*';
/**
 * "How do I know if…", "what should I do when…": asks about it. "It looks as if…" and "I don't
 * know if…" are the way a person tells a suspicion, and count as a report.
 */
const HYPOTHETICAL = new RegExp(
  `\\b(?:${[
    '(?<!\\b(?:as|t know|not know|not sure|unsure) )if',
    'whether|in case|suppose|supposing|imagine',
    'how (?:do|can|could|would|should|to)(?: (?:i|we|you))? (?:know|tell|check|see|verify|find out)(?: that)?',
    'what (?:should|do|can|must|would|to)(?: (?:i|we|you))? do when',
    '(?<!\\b(?:como|nao sei) )se',
    'caso|imagine que|suponha que',
    'como (?:(?:eu|a gente) )?(?:sei|saber|saberia|descubro|descobrir|verifico|verificar|vejo|posso saber)(?: que)?',
    'o que (?:(?:eu|a gente) )?(?:faco|fazer|devo fazer|fazemos) quando',
  ].join('|')})${SUBJECT_WORDS} *$`,
);
/** "Nobody stole my laptop", "não digitei minha senha…". */
const DENIED =
  /\b(?:not|never|almost|nearly|nobody|no one|without|(?:didn|haven|hasn|wasn|don) t|nao|nunca|quase|ninguem|nem|sem)(?: ever)? ?$/;

/** Normalizing removes the punctuation, so the sentence is split first. */
const clausesOf = (text: string): string[] => text.split(/[.,;:!?\n]+/).map(normalizeText);

interface Signs {
  readonly reported: ReadonlySet<Subject>;
  readonly asked: boolean;
}

function signsIn(text: string): Signs {
  const reported = new Set<Subject>();
  let asked = false;
  for (const clause of clausesOf(text)) {
    let rest = clause;
    for (const subject of SUBJECTS) {
      for (const sign of SIGNS[subject]) {
        // What was asked is taken out, so that "if my phone is lost or my account was hacked" is one question.
        rest = rest.replace(sign, (found: string, ...args: unknown[]) => {
          const before = rest.slice(
            0,
            args.find((a) => typeof a === 'number'),
          );
          if (DENIED.test(before)) return found;
          if (HYPOTHETICAL.test(before)) {
            asked = true;
            return '';
          }
          reported.add(subject);
          return found;
        });
      }
    }
  }
  return { reported, asked };
}

export const isSecurityIncident = (text: string): boolean => signsIn(text).reported.size > 0;

/** Asks about an incident without saying that it happened. It may be a shy report, so an analyst is offered. */
export function asksAboutIncident(text: string): boolean {
  const { reported, asked } = signsIn(text);
  return asked && reported.size === 0;
}

const NO_PASSWORD = 'do not type your password anywhere until support tells you to.';
const MEANWHILE: Readonly<Record<Subject, string>> = {
  missing_device: `do not try to get the device back by yourself, and ${NO_PASSWORD}`,
  device: `disconnect the device from the network and leave it on, and ${NO_PASSWORD}`,
  account: NO_PASSWORD,
};

/** Written by people, not by the model: advice that is safe, about what the person reported. */
export function securityAdvice(text: string): string {
  const { reported } = signsIn(text);
  const subject = SUBJECTS.find((s) => reported.has(s)) ?? 'account';
  return `This may be a security incident, so I called an analyst right away. Meanwhile, ${MEANWHILE[subject]}`;
}
