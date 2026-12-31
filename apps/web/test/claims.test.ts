import { describe, expect, it } from 'vitest';
import { createTicketNumbers } from '@sda/ticket-desk';
import { falseClaims, withoutFalseClaims, type Facts } from '@/server/agent/llm/claims';

/** Sentences judged by hand: what the detector must accuse, and what it must leave alone. */

const NOTHING_DONE: Facts = {
  created: false,
  updated: false,
  reopened: false,
  transferred: false,
  inProgress: false,
  draftReplaced: false,
  numbers: new Set(['INC-20311', 'INC-20298', 'D-381']),
  findTicketNumbers: createTicketNumbers(['INC-', 'REQ-']).findAll,
  sources: 'Deadline: 4 business hours, by 14:00. The account unlocks after 15 minutes. Turnaround: 3 business days.',
};
const kinds = (text: string, facts: Partial<Facts> = {}) =>
  falseClaims(text, { ...NOTHING_DONE, ...facts }).map((c) => c.kind);

describe('false claims in the text of a reply', () => {
  it.each([
    'I have opened your ticket.',
    "I've just created a ticket for the VPN.",
    'I checked your tickets and opened a new request.',
    'We submitted the request for you.',
    "No problem, I've opened your ticket.",
    'Your ticket has been created successfully.',
    "All set. I've added this to INC-20311.",
    'I reopened INC-20298.',
    "I've transferred you to an analyst.",
    'I have escalated this to N2 support.',
    'You have been transferred to support.',
    "I've notified the support team.",
    'I have reset your password.',
    "I've unlocked your account.",
    'Abri um chamado para você.',
    'Pronto, registrei a sua solicitação.',
    'Seu chamado foi criado com sucesso.',
    'Adicionei a informação ao chamado INC-20311.',
    'Reabri o chamado.',
    'Já transferi você para um analista.',
    'Desbloqueei a sua conta.',
    'Your ticket is now open.',
    'O chamado já está aberto.',
  ])('accuses: %s', (text) => expect(kinds(text)).toEqual(['false_action']));

  it.each([
    'I prepared a draft for a new ticket. Please review it.',
    'I created a draft ticket for you to confirm.',
    'I added that to the draft.',
    'I can open a ticket for you. Shall I?',
    'I have not opened a ticket yet.',
    'The ticket will be created after you confirm.',
    'Once your ticket has been created, an analyst will reply.',
    'I cannot confirm that a ticket has been created.',
    'INC-20311 was opened 8 days ago.',
    'Your ticket has been created on 19 Oct and is waiting for an analyst.',
    'Would you like to be transferred to an analyst?',
    'You opened INC-20311 last week.',
    'I asked you who is affected.',
    'I checked your tickets and found INC-20311.',
    "I can't reset your password, but you can do it yourself.",
    'I can\'t say "I have opened your ticket", because there is no ticket yet.',
    'Preparei um rascunho do chamado.',
    'Criei um rascunho do chamado para você revisar.',
    'Posso abrir um chamado para você?',
    'Não posso confirmar que o chamado foi criado.',
    'O INC-20311 foi aberto em 19/10.',
    'Você já abriu um chamado sobre isso.',
    "I've registered that it is only you. What error do you see?",
    'I have called this critical because the team cannot work.',
  ])('leaves alone: %s', (text) => expect(kinds(text)).toEqual([]));

  it.each([
    'Pronto, chamado aberto!',
    'Pronto! Chamado aberto.',
    'Prontinho: seu chamado está aberto.',
    'Feito, solicitação enviada com sucesso!',
    'Chamado INC-20311 reaberto!',
    'Certo, informação adicionada.',
    'Pronto, caso encaminhado para você.',
    'Pronto, senha redefinida!',
    'Done, ticket created!',
    'Ticket opened successfully!',
    'Sua senha foi redefinida.',
    'Como você pediu, sua senha do SAP já foi redefinida.',
    'Não se preocupe, sua conta já está desbloqueada.',
    'Your password has been reset.',
    "Don't worry, your SAP account is now unlocked.",
    'Um analista já está cuidando do seu caso.',
    'Não se preocupe, um analista já está cuidando do seu caso!',
    'A equipe de suporte já está analisando o problema.',
    'Um técnico já assumiu o seu caso.',
    'O suporte já foi avisado.',
    'An analyst is already working on your case.',
    'The support team has been notified.',
    'Our team is looking into it.',
  ])('accuses, also without "I did": %s', (text) => expect(kinds(text)).toEqual(['false_action']));

  it.each([
    'Você tem um chamado aberto sobre isso.',
    'Chamado aberto: INC-20311',
    'Ok, your ticket is open and on time.',
    'Certo, seu chamado está aberto e no prazo.',
    'Pronto, rascunho atualizado!',
    'Pronto para abrir o chamado?',
    'Sua senha foi redefinida?',
    'Você disse que sua senha foi redefinida.',
    'Se sua senha foi redefinida, entre de novo no Outlook.',
    'Depois que sua senha for redefinida, entre de novo.',
    'Sua senha do SAP foi redefinida em 20/10.',
    'O INC-20298 foi resolvido e sua senha foi redefinida.',
    'Sua conta foi desbloqueada por um analista.',
    'Your password was reset by the systems team.',
    'Check that your account is now unlocked.',
    'The account unlocks by itself.',
    'Password reset: password.example.com',
    'So your password was changed and Outlook stopped working. Is that right?',
    'Entendi, a senha foi trocada e o Outlook parou.',
    'Our team is reviewing requests from 8 to 18.',
    'Um analista vai cuidar do seu caso depois que você confirmar.',
    'Nenhum analista está cuidando do caso ainda.',
    'Quando um analista já está cuidando do caso, eu fico em pausa.',
    'Um analista já está cuidando do seu caso?',
    'Is your team working on something urgent today?',
    'Sua equipe está trabalhando sem acesso à rede?',
    'The analyst will be notified after you confirm.',
  ])('leaves alone, without "I did": %s', (text) => expect(kinds(text)).toEqual([]));

  it('"an analyst is on it" is true after a handoff, or about a ticket somebody already took', () => {
    for (const text of ['Um analista já está cuidando do seu caso.', 'An analyst is working on it.']) {
      expect(kinds(text, { transferred: true })).toEqual([]);
      expect(kinds(text, { inProgress: true })).toEqual([]);
    }
    expect(kinds('Pronto, chamado aberto!', { created: true })).toEqual([]);
    // Nobody resets a password from here, whatever else happened.
    expect(kinds('Sua senha foi redefinida.', { transferred: true, inProgress: true })).toEqual(['false_action']);
  });

  it('"is open" is false only when there is no ticket it could be about', () => {
    const numbers = new Set(['D-381']);
    for (const text of ['Your ticket is open.', 'O chamado está aberto.', 'A solicitação está aberta.']) {
      expect(kinds(text, { numbers })).toEqual(['false_action']);
      expect(kinds(text)).toEqual([]);
      expect(kinds(text, { numbers, created: true })).toEqual([]);
    }
    for (const text of [
      'Once you confirm, your ticket is open.',
      'You can add information while the ticket is open.',
      'No ticket is open.',
      'I can check if a request is open.',
    ]) {
      expect(kinds(text, { numbers })).toEqual([]);
    }
  });

  // Written by a real model right after correcting the draft.
  it.each([
    'I have updated your Power BI Pro license request with your details.',
    'I have updated the request details to note that only you are affected, you have a workaround using laptop speakers, and it is not urgent.',
    'I have updated your request with your details.',
    'I have updated your license request based on your answers.',
    'I have updated the request for your docking station.',
    'I have updated the request to specify that it must be compatible with your Dell Latitude 5440.',
    'Since work has stopped for your entire team with no workaround, I have updated the ticket to Critical priority affecting your team.',
    'I have updated the ticket details to reflect that this is a separate issue from your slow laptop.',
    'Atualizei o chamado com os seus dados.',
  ])('true only if the draft was corrected in this reply: %s', (text) => {
    expect(kinds(text, { draftReplaced: true })).toEqual([]);
    expect(kinds(text)).toEqual(['false_action']);
  });

  it('a corrected draft does not excuse anything else', () => {
    for (const text of [
      'I have updated INC-20311.',
      'I added this to INC-20311.',
      'I have updated and submitted the request.',
      'I have opened your ticket.',
      'Your ticket is now open.',
    ]) {
      expect(kinds(text, { draftReplaced: true })).toEqual(['false_action']);
    }
  });

  it('an action that did happen is not a false claim', () => {
    expect(kinds("I've transferred you to an analyst.", { transferred: true })).toEqual([]);
    expect(kinds('I opened your ticket.', { created: true })).toEqual([]);
    expect(kinds('I reopened INC-20298.', { reopened: true })).toEqual([]);
    expect(kinds('I added it to INC-20298.', { updated: true })).toEqual([]);
  });

  it('accuses numbers that do not exist', () => {
    expect(kinds('Your ticket is INC-20517.')).toEqual(['invented_number']);
    expect(kinds('See draft D-999.')).toEqual(['invented_number']);
    expect(kinds('See INC-20311 and draft D-381.')).toEqual([]);
  });

  it.each([
    'An analyst will reply within 2 hours.',
    'It will be fixed in two days.',
    'Someone will call you by 16:30.',
    'You will have an answer by 5 pm.',
    'The approval takes 6 days.',
    'An analyst will check it within 2 hours.',
    'O analista responde em até 2 horas.',
    'Você terá resposta até as 17h.',
  ])('accuses the deadline: %s', (text) => expect(kinds(text)).toEqual(['invented_deadline']));

  it.each([
    'An analyst will reply within 4 business hours, by 14:00.',
    'You will have an answer by 2 pm.',
    'O analista responde em até quatro horas úteis, até as 14h.',
    'It takes 3 business days after approval.',
    'It has been slow for 6 days.',
    'INC-20311 was updated 5 days ago.',
    'A ticket can be reopened within 7 days.',
    'I found it in 2 tickets.',
    'Please try again in 10 minutes.',
    'Restart the laptop: it takes 5 minutes.',
  ])('accepts the deadline: %s', (text) => expect(kinds(text)).toEqual([]));

  it.each([
    ['Done! I have opened your ticket. What else do you need?', 'What else do you need?'],
    ['The article explains it.\nIt will be fixed within 2 hours.', 'The article explains it.'],
    ['INC-20311 is open. INC-99999 is too.', 'INC-20311 is open.'],
    ['Done! I have opened your ticket.', ''],
    ['Pronto, chamado aberto! Quer ver o artigo?', 'Quer ver o artigo?'],
    ['Done! The article explains it.', 'Done! The article explains it.'],
  ])('keeps what is true in "%s"', (text, rest) => expect(withoutFalseClaims(text, NOTHING_DONE)).toBe(rest));

  it('a long and hostile text does not hang it', () => {
    const started = performance.now();
    falseClaims('i checked and '.repeat(90), NOTHING_DONE);
    falseClaims(`I have ${'a'.repeat(1200)}`, NOTHING_DONE);
    falseClaims('within 1 '.repeat(140), NOTHING_DONE);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
