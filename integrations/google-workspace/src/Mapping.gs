/**
 * Funções PURAS: recebem dados e devolvem dados, sem chamar nenhum serviço do Google.
 * Por isso rodam também no Node, e os testes (test/mapping.test.ts) não precisam de conta Google.
 */

/** Títulos das perguntas do Forms. Eles viram o cabeçalho das colunas na planilha. */
const QUESTIONS = {
  type: 'O que você precisa?',
  category: 'Categoria',
  title: 'Título',
  description: 'Descreva o problema ou o pedido',
  impact: 'Quem é afetado?',
  blocksWork: 'Isso impede você de trabalhar?',
  hasWorkaround: 'Existe uma alternativa enquanto isso?',
  sameDayCommitment: 'Há um compromisso hoje que depende disso?',
};

const YES_NO = { Sim: true, Não: false };

/** Texto que a pessoa vê no Forms → valor que a API espera. As opções do Forms têm de ser estas. */
const OPTIONS = {
  type: { 'Relatar um problema': 'INC', 'Fazer um pedido': 'REQ' },
  category: {
    Acesso: 'acesso',
    'Rede e VPN': 'rede_vpn',
    Hardware: 'hardware',
    Software: 'software',
    'E-mail': 'email',
    Outros: 'outros',
  },
  impact: {
    'Somente eu': 'individual',
    'Minha equipe': 'equipe',
    'Toda a empresa': 'empresa',
    'Não sei': 'desconhecido',
  },
  blocksWork: YES_NO,
  hasWorkaround: YES_NO,
  sameDayCommitment: YES_NO,
};

/** O que aparece na coluna "Status da integração". */
const STATUS = {
  OPENED: 'Aberto',
  DUPLICATE: 'Possível duplicata',
  /** A API recusou os dados: repetir não adianta, alguém precisa olhar. */
  REJECTED: 'Recusado',
  /** Falha passageira ou de configuração: dá para tentar de novo com a mesma chave. */
  PENDING: 'Pendente',
};

const PRIORITY_NAMES = { critica: 'Crítica', alta: 'Alta', media: 'Média', baixa: 'Baixa' };

const TITLE_MAX = 120;
const DESCRIPTION_MAX = 4000;
const MAX_ATTEMPTS = 3;

/** O Forms cria a coluna de e-mail no idioma da conta ("Endereço de e-mail", "Email Address"…). */
function readEmail(answers) {
  const header = Object.keys(answers).find((h) => /^(endereço de e-?mail|e-?mail address|e-?mail)$/i.test(h.trim()));
  return header ? String(answers[header]).trim().toLowerCase() : '';
}

/** Idem para a data da resposta, que é sempre a primeira coluna. */
function readTimestamp(answers) {
  const value = answers[Object.keys(answers)[0]];
  // Não usa "instanceof Date": a planilha pode devolver datas criadas em outro contexto.
  return value && typeof value.toISOString === 'function' ? value.toISOString() : String(value || '');
}

function readOption(answers, field) {
  const answer = String(answers[QUESTIONS[field]] === undefined ? '' : answers[QUESTIONS[field]]).trim();
  if (!Object.prototype.hasOwnProperty.call(OPTIONS[field], answer)) {
    throw new Error(`Resposta fora das opções em "${QUESTIONS[field]}": "${answer}".`);
  }
  return OPTIONS[field][answer];
}

/** Resposta do Forms ({ cabeçalho: valor }) → corpo do POST /api/integrations/workspace/tickets. */
function toTicketPayload(answers, emailAliases) {
  const email = readEmail(answers);
  if (!email) throw new Error('A resposta veio sem e-mail. Ative a coleta de e-mails no Forms.');
  const text = (field, max) =>
    String(answers[QUESTIONS[field]] || '')
      .trim()
      .slice(0, max);
  return {
    email: (emailAliases || {})[email] || email,
    type: readOption(answers, 'type'),
    category: readOption(answers, 'category'),
    title: text('title', TITLE_MAX),
    description: text('description', DESCRIPTION_MAX),
    impact: readOption(answers, 'impact'),
    blocksWork: readOption(answers, 'blocksWork'),
    hasWorkaround: readOption(answers, 'hasWorkaround'),
    sameDayCommitment: readOption(answers, 'sameDayCommitment'),
  };
}

/**
 * O que identifica UMA resposta. O gatilho da planilha não informa o id da resposta do Forms, então
 * usamos o que não muda: planilha + data e hora do envio + e-mail. O hash disso vira a Idempotency-Key.
 */
function responseFingerprint(spreadsheetId, answers) {
  return [spreadsheetId, readTimestamp(answers), readEmail(answers)].join('|');
}

/** Resposta da API → o que vai para a planilha e para o e-mail. */
function interpretApiResponse(http, bodyText) {
  let body = {};
  try {
    body = JSON.parse(bodyText) || {};
  } catch (err) {
    // Página de erro em HTML (app reiniciando, por exemplo): cai no caso "Pendente".
  }
  const error = body.error || {};

  if (http === 201 && body.ticketId) {
    return {
      status: STATUS.OPENED,
      ticketId: body.ticketId,
      priority: PRIORITY_NAMES[body.priority] || body.priority,
      reason: body.reason,
      slaDue: body.slaDue || null,
      kbArticle: body.kbArticle || null,
    };
  }
  if (http === 409 && error.code === 'possible_duplicate') {
    return { status: STATUS.DUPLICATE, ticketId: error.ticketId || '', reason: error.message };
  }
  if (http === 400 || (http === 404 && error.code === 'employee_not_found')) {
    return { status: STATUS.REJECTED, reason: error.message || `A API recusou os dados (HTTP ${http}).` };
  }
  const detail = http === 0 ? 'sem resposta do app' : `HTTP ${http}`;
  return { status: STATUS.PENDING, reason: `${error.message || 'Falha ao chamar o app.'} (${detail})` };
}

/** Vale repetir? Só falha passageira: sem resposta (0), excesso de pedidos ou erro do servidor. */
function shouldRetry(http) {
  return http === 0 || http === 429 || http >= 500;
}

/** Espera antes da próxima tentativa: 2 s, 4 s… ou o que o servidor pedir em Retry-After (até 30 s). */
function retryDelayMs(attempt, retryAfter) {
  const asked = Number(retryAfter) * 1000;
  return Math.min(30000, Math.max(2000 * Math.pow(2, attempt - 1), asked > 0 ? asked : 0));
}

function parseEmailAliases(json) {
  if (!json || !json.trim()) return {};
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new Error('EMAIL_ALIASES precisa ser um JSON, ex.: {"seu@gmail.com":"ana.souza@example.com"}.');
  }
  const aliases = {};
  Object.keys(parsed).forEach((from) => {
    aliases[from.trim().toLowerCase()] = String(parsed[from]).trim().toLowerCase();
  });
  return aliases;
}

/** Um texto que começa com = + - @ viraria fórmula na célula; o apóstrofo mantém como texto. */
function asPlainText(value) {
  const text = String(value === null || value === undefined ? '' : value);
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

/** E-mail de confirmação: só número, prioridade e prazo. O relato da pessoa não vai no e-mail. */
function buildConfirmationEmail(result, deadline) {
  const lines = [
    'Olá!',
    '',
    `Recebemos o seu pedido e abrimos o chamado ${result.ticketId}.`,
    '',
    `Prioridade: ${result.priority}. ${result.reason}`,
  ];
  if (deadline) lines.push(`Um analista responde até ${deadline}.`);
  if (result.kbArticle) {
    lines.push('', `Enquanto isso, este artigo pode ajudar: ${result.kbArticle.title}`, result.kbArticle.body);
  }
  lines.push('', 'Service-desk assist', 'Mensagem automática.');
  return { subject: `Chamado ${result.ticketId} aberto`, body: lines.join('\n') };
}
