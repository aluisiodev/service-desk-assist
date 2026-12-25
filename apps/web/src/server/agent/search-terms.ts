import { normalizeText } from '@sda/domain';

/**
 * The common words of an IT request, from Portuguese to English, for basic mode to search a help
 * center written in English. The AI does not need it: it writes the search in English by itself.
 */
// prettier-ignore
const TERMS: Readonly<Record<string, string>> = {
  acessar: 'access', acesso: 'access', permissao: 'permission', liberar: 'access',
  anexo: 'attachment', arquivo: 'file', pasta: 'folder', pastas: 'folder',
  atualizacao: 'update', atualizar: 'update', atualizou: 'update',
  bloqueada: 'locked', bloqueado: 'locked', bloqueou: 'locked', desbloquear: 'unlock',
  celular: 'phone', telefone: 'phone', computador: 'laptop', notebook: 'laptop', maquina: 'laptop',
  conectar: 'connection', conexao: 'connection', conecta: 'connection',
  correio: 'email', erro: 'error', impressora: 'printer', imprimir: 'print', imprime: 'print',
  instalar: 'install', instalacao: 'install', instalo: 'install', programa: 'program', aplicativo: 'software',
  horario: 'hours', horarios: 'hours', plantao: 'on-call', licenca: 'license',
  lento: 'slow', lenta: 'slow', lentidao: 'slowness', devagar: 'slow',
  rede: 'network', senha: 'password', senhas: 'password', visitante: 'guest', visitantes: 'guest',
  sincroniza: 'sync', sincronizar: 'sync', trocar: 'change', mudar: 'change', alterar: 'change', troco: 'change',
};
// prettier-ignore
const SMALL_WORDS = new Set([
  'a', 'o', 'as', 'os', 'um', 'uma', 'de', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'nos', 'nas', 'e', 'ou', 'que',
  'com', 'sem', 'por', 'para', 'pra', 'ao', 'meu', 'minha', 'meus', 'minhas', 'seu', 'sua', 'eu', 'voces', 'voce',
  'nao', 'sim', 'esta', 'estao', 'ta', 'foi', 'ficou', 'fica', 'muito', 'muita', 'mais', 'depois', 'desde', 'hoje', 'ontem',
  'como', 'qual', 'quais', 'quando', 'onde', 'faco', 'fazer', 'posso', 'consigo', 'preciso', 'quero', 'mostra',
  'aparece', 'dar', 'esse', 'essa', 'este', 'isso', 'atendimento', 'suporte', 'ti', 'novo', 'nova', 'corporativo',
]);

/** "Minha senha está bloqueada" → "password locked". Null if there is nothing to translate. */
export function englishTerms(text: string): string | null {
  const words = normalizeText(text).split(' ');
  if (!words.some((w) => Object.hasOwn(TERMS, w))) return null;
  return words
    .filter((w) => !SMALL_WORDS.has(w))
    .map((w) => (Object.hasOwn(TERMS, w) ? TERMS[w] : w))
    .join(' ');
}
