/**
 * Portuguese (Brazil) of what the assistant says with sentences written by us: basic mode, the
 * answer to Confirm and Cancel, the rules added to a reply of the AI, and the details under "why?".
 * What the AI writes is not here: it already replies in the language of the employee.
 */
export const ASSISTANT_PT = {
  // Quick replies. What a click sends is translated too, so the rules read both languages.
  'Talk to an analyst': 'Falar com um analista',
  'See my tickets': 'Ver meus chamados',
  'What is the status of my tickets?': 'Qual é o status dos meus chamados?',
  'Add information': 'Adicionar informação',
  'How do I add information to {ticket}?': 'Como adiciono informações ao {ticket}?',
  'No, thanks': 'Não, valeu',
  'Yes, it is solved': 'Sim, está resolvido',
  'That solved it, thanks': 'Isso resolveu, valeu',
  'Cancel the draft': 'Cancelar o rascunho',

  // Confirm and Cancel
  'Done: I opened {ticket} with {priority} priority. An analyst will reply by {when}.':
    'Pronto: abri o {ticket} com prioridade {priority}. Um analista vai responder até {when}.',
  'Done: I opened {ticket} with {priority} priority.': 'Pronto: abri o {ticket} com prioridade {priority}.',
  'Done, I added the information to {ticket}. The analyst will see it in the ticket history.':
    'Pronto, adicionei a informação ao {ticket}. O analista vai ver no histórico do chamado.',
  'Done, I reopened {ticket}. An analyst will reply by {when}.':
    'Pronto, reabri o {ticket}. Um analista vai responder até {when}.',
  'Done, I reopened {ticket}.': 'Pronto, reabri o {ticket}.',
  'All right, I canceled the draft. If you need anything, just tell me what is going on.':
    'Tudo bem, cancelei o rascunho. Se precisar de algo, é só me contar o que está acontecendo.',
  'I did not create it yet: another ticket is already open and looks like the same problem. If yours is different, press Confirm on draft {draft} again. If it is the same, cancel the draft.':
    'Ainda não criei: já existe outro chamado aberto que parece ser o mesmo problema. Se o seu for diferente, aperte Confirmar no rascunho {draft} de novo. Se for o mesmo, cancele o rascunho.',
  'I did not create it yet: {ticket} is already open and looks like the same problem. If yours is different, press Confirm on draft {draft} again. If it is the same, cancel the draft.':
    'Ainda não criei: o {ticket} já está aberto e parece ser o mesmo problema. Se o seu for diferente, aperte Confirmar no rascunho {draft} de novo. Se for o mesmo, cancele o rascunho.',

  // Rules that complete a reply of the AI
  'I am not confident enough to solve this on my own, so I called an analyst to help.':
    'Não tenho confiança suficiente para resolver isto sozinho, então chamei um analista para ajudar.',
  'I prepared this draft. Please review it: nothing is sent until you confirm.':
    'Preparei este rascunho. Revise, por favor: nada é enviado até você confirmar.',
  'I called an analyst to help you. They will reply here.':
    'Chamei um analista para ajudar você. A resposta vai chegar por aqui.',
  'I had a problem replying just now. Can you try again? If you prefer, I can call an analyst.':
    'Tive um problema para responder agora. Pode tentar de novo? Se preferir, posso chamar um analista.',
  'This may be a security incident, so I called an analyst right away. Meanwhile, do not try to get the device back by yourself, and do not type your password anywhere until support tells you to.':
    'Isto pode ser um incidente de segurança, então chamei um analista na hora. Enquanto isso, não tente recuperar o aparelho por conta própria e não digite sua senha em lugar nenhum até o suporte liberar.',
  'This may be a security incident, so I called an analyst right away. Meanwhile, disconnect the device from the network and leave it on, and do not type your password anywhere until support tells you to.':
    'Isto pode ser um incidente de segurança, então chamei um analista na hora. Enquanto isso, desconecte o aparelho da rede e deixe ligado, e não digite sua senha em lugar nenhum até o suporte liberar.',
  'This may be a security incident, so I called an analyst right away. Meanwhile, do not type your password anywhere until support tells you to.':
    'Isto pode ser um incidente de segurança, então chamei um analista na hora. Enquanto isso, não digite sua senha em lugar nenhum até o suporte liberar.',

  // Basic mode
  '{ticket} is {status}, so I cannot add information to it. An analyst can help you from here.':
    'O {ticket} está {status}, então não consigo adicionar informações. Um analista pode ajudar você a partir daqui.',
  'I will add this to {ticket} as soon as you confirm.': 'Vou adicionar isto ao {ticket} assim que você confirmar.',
  'I passed this on to {group} support. Until an analyst takes over, I stay paused in this conversation.':
    'Passei para o suporte {group}. Até um analista assumir, fico pausado nesta conversa.',
  'Write the information starting with the ticket number, for example: "{ticket}: the problem now happens in Excel too".':
    'Escreva a informação começando com o número do chamado, por exemplo: "{ticket}: agora o problema também acontece no Excel".',
  'In basic mode (no AI) I do not open tickets through the conversation, because I cannot check all the details reliably. I can call an analyst to register it with you.':
    'No modo básico (sem IA) eu não abro chamados pela conversa, porque não consigo conferir todos os detalhes com segurança. Posso chamar um analista para registrar com você.',
  'You have no open tickets at the moment. Do you want to tell me what is going on?':
    'Você não tem chamados abertos no momento. Quer me contar o que está acontecendo?',
  'You have {count} open tickets. Which one do you want to know about?':
    'Você tem {count} chamados abertos. Sobre qual quer saber?',
  'Draft {draft} is still waiting for you: nothing was sent yet. Press Confirm on the card to send it, or Cancel to discard it.':
    'O rascunho {draft} ainda está esperando você: nada foi enviado. Aperte Confirmar no cartão para enviar, ou Cancelar para descartar.',
  'Great! If you need anything else from IT, just write here.':
    'Ótimo! Se precisar de mais alguma coisa da TI, é só escrever aqui.',
  'Is the problem solved?': 'O problema foi resolvido?',
  'This is not an IT topic, so I cannot help with it here. For HR, finance or facilities, please contact that team directly.':
    'Este assunto não é de TI, então não consigo ajudar por aqui. Para RH, financeiro ou infraestrutura predial, fale direto com a equipe responsável.',
  'I found this in the help center. See if it helps:': 'Encontrei isto na central de ajuda. Veja se ajuda:',
  'If you think this happened to you, do not wait: talk to an analyst.':
    'Se você acha que isso aconteceu com você, não espere: fale com um analista.',
  'I cannot answer this in basic mode (no AI). If you think this happened to you, do not wait: talk to an analyst.':
    'Não consigo responder isto no modo básico (sem IA). Se você acha que isso aconteceu com você, não espere: fale com um analista.',
  'I found nothing about this problem in the help center, and in basic mode (no AI) I do not open tickets through the conversation. I can call an analyst to look at it with you.':
    'Não encontrei nada sobre este problema na central de ajuda e, no modo básico (sem IA), eu não abro chamados pela conversa. Posso chamar um analista para ver isso com você.',
  'I cannot understand this request in basic mode (no AI). I can show your tickets or call an analyst.':
    'Não consigo entender este pedido no modo básico (sem IA). Posso mostrar seus chamados ou chamar um analista.',
  'The ticket system is down right now (I already tried a few times). Try again shortly or, if it is urgent, talk to an analyst.':
    'O sistema de chamados está fora do ar agora (já tentei algumas vezes). Tente de novo daqui a pouco ou, se for urgente, fale com um analista.',
  'I could not finish this right now. Can you try again? If you prefer, I can call an analyst.':
    'Não consegui concluir agora. Pode tentar de novo? Se preferir, posso chamar um analista.',
  'I could not find {ticket} among your tickets. For privacy, I can only show tickets opened by you.':
    'Não encontrei o {ticket} entre os seus chamados. Por privacidade, só posso mostrar chamados abertos por você.',
  'Support has not replied within the {deadline} set for {priority} priority. Do you want me to call an analyst?':
    'O suporte não respondeu no prazo de {deadline} da prioridade {priority}. Quer que eu chame um analista?',
  'This ticket was resolved less than 7 days ago. If the problem came back, an analyst can reopen it.':
    'Este chamado foi resolvido há menos de 7 dias. Se o problema voltou, um analista pode reabrir.',
  'Status: {status}. It is on time.': 'Status: {status}. Está no prazo.',

  // "why?": what was understood
  'Wants to add information to {ticket}.': 'Quer adicionar informações ao {ticket}.',
  'Reports a problem that no article is about.': 'Relata um problema que nenhum artigo cobre.',
  'Without AI, I cannot classify a new ticket: I offer an analyst.':
    'Sem IA, não consigo classificar um chamado novo: ofereço um analista.',
  'Reports something that may be a security incident.': 'Relata algo que pode ser um incidente de segurança.',
  'Wants to talk to a person from the service desk.': 'Quer falar com uma pessoa do suporte.',
  'Wants to know how to add information to a ticket.': 'Quer saber como adicionar informações a um chamado.',
  'Wants to open a ticket.': 'Quer abrir um chamado.',
  'Wants to know the status of their own tickets.': 'Quer saber o status dos próprios chamados.',
  'Wants to know about {ticket}.': 'Quer saber sobre o {ticket}.',
  'Answered something else with draft {draft} still pending.':
    'Respondeu outra coisa com o rascunho {draft} ainda pendente.',
  'The matter is solved or nothing else is needed.': 'O assunto foi resolvido ou não falta mais nada.',
  'Mentions something that was solved, maybe not this problem.':
    'Menciona algo que foi resolvido, talvez não este problema.',
  'HR, finance or facilities topic.': 'Assunto de RH, financeiro ou infraestrutura predial.',
  'Question or problem that may be answered in the help center.':
    'Dúvida ou problema que a central de ajuda pode responder.',
  'Asks about a security incident, without saying that it happened.':
    'Pergunta sobre um incidente de segurança, sem dizer que aconteceu.',
  'The employee canceled draft {draft}.': 'O funcionário cancelou o rascunho {draft}.',
  'The employee confirmed draft {draft}.': 'O funcionário confirmou o rascunho {draft}.',

  // "why?": the reason
  'Information can only be added to an open ticket.': 'Só dá para adicionar informações a um chamado aberto.',
  'The message follows the format "ticket number: information". Nothing is saved before Confirm.':
    'A mensagem segue o formato "número do chamado: informação". Nada é salvo antes de Confirmar.',
  'Rule: a possible security incident goes straight to N2.':
    'Regra: um possível incidente de segurança vai direto para o N2.',
  'Explicit request for an analyst. {ticket} is overdue, so it goes to N2.':
    'Pedido explícito de um analista. O {ticket} está atrasado, então vai para o N2.',
  'Explicit request for an analyst. {ticket} stays with N1.':
    'Pedido explícito de um analista. O {ticket} fica com o N1.',
  'Explicit request for an analyst (handoff rule).': 'Pedido explícito de um analista (regra de transferência).',
  'Opening one requires classifying type, category and priority; without AI, I prefer to pass it on to an analyst.':
    'Para abrir, é preciso classificar tipo, categoria e prioridade; sem IA, prefiro passar para um analista.',
  'Empty list of open tickets.': 'Lista de chamados abertos vazia.',
  'More than one open ticket: I asked them to choose instead of guessing.':
    'Mais de um chamado aberto: pedi para escolher em vez de adivinhar.',
  'Only an explicit yes right after the draft, or the Confirm button, sends it.':
    'Só um sim explícito logo depois do rascunho, ou o botão Confirmar, envia.',
  'Without AI, I ask instead of guessing.': 'Sem IA, pergunto em vez de adivinhar.',
  'Scope rule: IT topics only.': 'Regra de escopo: só assuntos de TI.',
  'Without AI, I use term search; relevance is the term overlap.':
    'Sem IA, uso busca por termos; a relevância é a coincidência entre eles.',
  'A question is not an incident: I offer an analyst instead of calling one.':
    'Uma pergunta não é um incidente: ofereço um analista em vez de chamar.',
  'No rule and no article matched the message.': 'Nenhuma regra e nenhum artigo corresponderam à mensagem.',
  'Failed to reach the service desk; nothing was changed.': 'Falha ao acessar o suporte; nada foi alterado.',
  'The service desk answered "not found" for this employee.':
    'O sistema de chamados respondeu "não encontrado" para este funcionário.',
  'Overdue ticket: the rule is to offer a handoff.': 'Chamado atrasado: a regra é oferecer a transferência.',
  'Ticket on time.': 'Chamado no prazo.',
  'Explicit action by the employee: the code only writes to the service desk after confirmation.':
    'Ação explícita do funcionário: o código só grava no sistema de chamados depois da confirmação.',
  'No duplicates: a similar ticket was opened after the draft was prepared.':
    'Sem duplicados: um chamado parecido foi aberto depois que o rascunho foi preparado.',
  'Unexpected failure while generating the reply; nothing was changed.':
    'Falha inesperada ao gerar a resposta; nada foi alterado.',

  // "why?": the details of each action
  '{count} open ticket(s).': '{count} chamado(s) aberto(s).',
  '{count} ticket(s) found.': '{count} chamado(s) encontrado(s).',
  "It is not among this employee's tickets.": 'Não está entre os chamados deste funcionário.',
  'Clock paused ({status}).': 'Prazo pausado ({status}).',
  'Clock paused.': 'Prazo pausado.',
  'Critical: {deadline}. {rest}': 'Crítica: {deadline}. {rest}',
  'High: {deadline}. {rest}': 'Alta: {deadline}. {rest}',
  'Medium: {deadline}. {rest}': 'Média: {deadline}. {rest}',
  'Low: {deadline}. {rest}': 'Baixa: {deadline}. {rest}',
  'Critical: {rest}': 'Crítica: {rest}',
  'High: {rest}': 'Alta: {rest}',
  'Medium: {rest}': 'Média: {rest}',
  'Low: {rest}': 'Baixa: {rest}',
  '{deadline}: reply by {when}.': '{deadline}: resposta até {when}.',
  'Overdue.': 'Atrasado.',
  'On time.': 'No prazo.',
  'No relevant article.': 'Nenhum artigo relevante.',
  'Best result: "{note}" (relevance {number}).': 'Melhor resultado: "{note}" (relevância {number}).',
  'Best result: "{note}" (relevance {number})': 'Melhor resultado: "{note}" (relevância {number})',
  '{ticket} (similarity {number}).': '{ticket} (semelhança {number}).',
  'Draft {draft} confirmed.': 'Rascunho {draft} confirmado.',
  '{group} support.': 'Suporte {group}.',
  'None is.': 'Nenhum está.',
  'By the facts of the conversation, it is not.': 'Pelos fatos da conversa, não é.',
  'Rule: overdue ticket.': 'Regra: chamado atrasado.',
  'Rule: question about a security incident.': 'Regra: pergunta sobre um incidente de segurança.',
  'Rule: possible security incident.': 'Regra: possível incidente de segurança.',
  'Confidence {percent}, below {limit}.': 'Confiança de {percent}, abaixo de {limit}.',
  'The system has no record of: {note}.': 'O sistema não tem registro de: {note}.',
  'Limit of {count} AI replies per day (AI_DAILY_CALL_LIMIT).':
    'Limite de {count} respostas da IA por dia (AI_DAILY_CALL_LIMIT).',

  // Summary for the analyst
  '{name} asked to talk to an analyst. {ticket} ({note}), {status}, {priority} priority, overdue. Last messages: {text}':
    '{name} pediu para falar com um analista. {ticket} ({note}), {status}, prioridade {priority}, atrasado. Últimas mensagens: {text}',
  '{name} asked to talk to an analyst. {ticket} ({note}), {status}, {priority} priority. Last messages: {text}':
    '{name} pediu para falar com um analista. {ticket} ({note}), {status}, prioridade {priority}. Últimas mensagens: {text}',
  '{name} asked to talk to an analyst. Last messages: {text}':
    '{name} pediu para falar com um analista. Últimas mensagens: {text}',
  'Possible security incident reported by {name}: "{text}"':
    'Possível incidente de segurança relatado por {name}: "{text}"',
  'Possible security incident. The agent understood: {note}. Last message: "{text}"':
    'Possível incidente de segurança. O agente entendeu: {note}. Última mensagem: "{text}"',
  'The agent was not confident enough to decide (confidence {percent}). It understood: {note}. Last message: "{text}"':
    'O agente não teve confiança suficiente para decidir (confiança de {percent}). Entendeu: {note}. Última mensagem: "{text}"',
  '{name} reached the limit of {count} assistant messages in this session. Last message: "{text}"':
    '{name} atingiu o limite de {count} mensagens com o assistente nesta sessão. Última mensagem: "{text}"',
  'Critical ticket {ticket}: {text}': 'Chamado crítico {ticket}: {text}',
} as const;
