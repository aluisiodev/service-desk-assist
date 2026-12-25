/**
 * Portuguese (Brazil) of what the screens say. The English sentence is the key, so the code still
 * reads as English and a new sentence without a translation does not compile. What is between
 * braces is filled in, and has to be in both languages.
 */
export const SCREEN_PT = {
  // Pages and navigation
  "{company}'s IT service desk: your IT problem, solved in a conversation.":
    'Suporte de TI da {company}: seu problema de TI, resolvido em uma conversa.',
  'IT service desk': 'Suporte de TI',
  Breadcrumb: 'Caminho da página',
  Main: 'Principal',
  Support: 'Atendimento',
  'My profile': 'Meu perfil',
  'Support queue': 'Fila de atendimento',
  'Analyst console': 'Console do analista',
  'Sign out': 'Sair',

  // Sign-in
  'Sign in': 'Entrar',
  'Signing in…': 'Entrando…',
  'Trouble signing in?': 'Problemas para entrar?',
  'Call {phone}': 'Ligue para {phone}',
  'Use the account you already have at {company}.': 'Use a conta que você já tem na {company}.',
  'This is a demonstration sign-in: it does not check the password, so do not type a real one.':
    'Este é um login de demonstração: ele não confere a senha, então não digite uma senha real.',
  'Privacy and data use': 'Privacidade e uso de dados',
  'Corporate email': 'E-mail corporativo',
  'first.last@company.com': 'nome.sobrenome@empresa.com',
  Password: 'Senha',
  'Show password': 'Mostrar senha',
  'Hide password': 'Ocultar senha',
  'Keep me signed in on this computer': 'Manter conectado neste computador',
  'Use an email from the sample data (e.g. ana.souza@example.com) and any password.':
    'Use um e-mail dos dados de exemplo (como ana.souza@example.com) e qualquer senha.',
  'Anyone who knows an email can enter. Do not use this sign-in with real data.':
    'Qualquer pessoa que saiba um e-mail consegue entrar. Não use este login com dados reais.',
  'Continue with {provider}': 'Continuar com {provider}',
  'Your password is never typed here. For your safety, you sign in again after 12 hours.':
    'Sua senha nunca é digitada aqui. Por segurança, você entra de novo depois de 12 horas.',
  'You canceled the sign-in. Try again when you are ready.': 'Você cancelou o login. Tente de novo quando quiser.',
  'That sign-in took too long or was started in another window. Try again.':
    'O login demorou demais ou foi iniciado em outra janela. Tente de novo.',
  'We could not confirm your account. Try again; if it keeps happening, tell the support team.':
    'Não conseguimos confirmar sua conta. Tente de novo; se continuar acontecendo, avise o suporte.',
  'We could not confirm that this email belongs to you. Use the account your company gave you.':
    'Não conseguimos confirmar que este e-mail é seu. Use a conta que a empresa deu a você.',
  'This account is not registered in the service desk. Try another one or ask the support team for access.':
    'Esta conta não está cadastrada no suporte. Tente outra ou peça acesso à equipe de suporte.',
  'The service desk is unavailable right now. Try again shortly.':
    'O suporte está indisponível agora. Tente de novo daqui a pouco.',
  '{company} IT service desk': 'Suporte de TI da {company}',
  'Your IT problem, solved in a conversation.': 'Seu problema de TI, resolvido em uma conversa.',
  'Describe what is going on. The assistant checks your tickets, searches the help center and calls an analyst when needed.':
    'Conte o que está acontecendo. O assistente consulta seus chamados, pesquisa na central de ajuda e chama um analista quando precisa.',
  "My laptop won't connect to the VPN. Error 809.": 'Meu notebook não conecta na VPN. Erro 809.',
  'Done: I opened the ticket with high priority. An analyst will talk to you within {deadline}.':
    'Pronto: abri o chamado com prioridade alta. Um analista vai falar com você em até {deadline}.',
  'within {deadline}': 'em até {deadline}',
  'on-call support for critical tickets': 'de plantão para chamados críticos',
  'deadline for critical tickets': 'de prazo para chamados críticos',
  'deadline for high priority': 'de prazo para prioridade alta',
  'working time deadline for high priority': 'úteis de prazo para prioridade alta',
  'analysts on working days': 'analistas nos dias úteis',

  // Profile
  'Your access details for the IT service desk.': 'Seus dados de acesso ao suporte de TI.',
  Name: 'Nome',
  Department: 'Departamento',
  'Managed by IT': 'Gerenciado pela TI',
  'You sign in with {provider}. The password is changed there.':
    'Você entra com {provider}. A senha é alterada por lá.',
  'This is a demonstration sign-in: it does not check the password.':
    'Este é um login de demonstração: ele não confere a senha.',

  // Chat
  'New conversation': 'Nova conversa',
  'Close this conversation and start another': 'Encerrar esta conversa e começar outra',
  'Start new conversation': 'Começar nova conversa',
  'Could not send it. Please try again.': 'Não foi possível enviar. Tente de novo.',
  'Could not finish it. Please try again.': 'Não foi possível concluir. Tente de novo.',
  'Could not start a new conversation.': 'Não foi possível começar uma nova conversa.',
  'I want to change the draft: ': 'Quero mudar o rascunho: ',
  Message: 'Mensagem',
  Send: 'Enviar',
  'Conversation closed.': 'Conversa encerrada.',
  'Write and an analyst will continue with you…': 'Escreva e um analista vai continuar com você…',
  'Write to the assistant…': 'Escreva para o assistente…',
  'Write to the analyst…': 'Escreva para o analista…',
  'Assistant limit reached: your next message goes to an analyst':
    'Limite do assistente atingido: sua próxima mensagem vai para um analista',
  '{count}/{limit} assistant messages in this session': '{count}/{limit} mensagens com o assistente nesta sessão',
  '{count}/{limit} with the assistant · paused while an analyst helps you':
    '{count}/{limit} com o assistente · pausado enquanto um analista ajuda você',
  'An AI ({names}) and the support team read what you write. Do not send passwords.':
    'Uma IA ({names}) e a equipe de suporte leem o que você escreve. Não envie senhas.',
  'The support team reads what you write. Do not send passwords.':
    'A equipe de suporte lê o que você escreve. Não envie senhas.',
  'How your data is used': 'Como seus dados são usados',
  'Answering: {engine}': 'Respondendo: {engine}',
  'Assistant in basic mode': 'Assistente em modo básico',
  'Assistant online': 'Assistente online',
  'This conversation has been closed. If you need anything else, start another one.':
    'Esta conversa foi encerrada. Se precisar de mais alguma coisa, comece outra.',
  'Waiting for an analyst. Service-desk assist is paused; your messages are saved for whoever helps you.':
    'Aguardando um analista. O Service-desk assist está pausado; suas mensagens ficam guardadas para quem for atender você.',
  '{name} is helping you.': '{name} está ajudando você.',
  'An analyst is helping you.': 'Um analista está ajudando você.',
  'How can I help?': 'Como posso ajudar?',
  // The assistant still replies in English, so whoever reads the screens in Portuguese is told before writing.
  'Describe the problem in your own words. I check your tickets and the help center.':
    'Descreva o problema com suas palavras. Eu consulto seus chamados e a central de ajuda. Por enquanto, minhas respostas são em inglês.',
  'What is the status of my tickets?': 'Qual é o status dos meus chamados?',
  'My VPN shows error 809': 'Minha VPN mostra o erro 809',
  'What are the service desk hours?': 'Qual é o horário do suporte?',
  'reading your message…': 'lendo sua mensagem…',
  'working…': 'trabalhando…',
  analyst: 'analista',

  // Cards
  'Quick replies': 'Respostas rápidas',
  'Your tickets': 'Seus chamados',
  Overdue: 'Atrasado',
  overdue: 'atrasado',
  Ticket: 'Chamado',
  'Ticket {ticket}': 'Chamado {ticket}',
  Category: 'Categoria',
  Priority: 'Prioridade',
  'Opened on': 'Aberto em',
  'Last update': 'Última atualização',
  'reply by {when}': 'resposta até {when}',
  'Help center': 'Central de ajuda',
  'Waiting for confirmation': 'Aguardando confirmação',
  Confirmed: 'Confirmado',
  Canceled: 'Cancelado',
  'Replaced by another draft': 'Substituído por outro rascunho',
  'New ticket': 'Novo chamado',
  'Add information': 'Adicionar informação',
  'Reopen ticket': 'Reabrir chamado',
  'Draft {draft}': 'Rascunho {draft}',
  Affected: 'Afetados',
  'Waiting for the employee to confirm. Nothing has been saved to the service desk yet.':
    'Aguardando o funcionário confirmar. Nada foi salvo no sistema de chamados ainda.',
  Confirm: 'Confirmar',
  Edit: 'Editar',
  Cancel: 'Cancelar',

  // "why?"
  'why?': 'por quê?',
  'hide details': 'ocultar detalhes',
  'I understood': 'Entendi',
  Intent: 'Intenção',
  Confidence: 'Confiança',
  high: 'alta',
  medium: 'média',
  low: 'baixa',
  Why: 'Por quê',
  Actions: 'Ações',
  Tools: 'Ferramentas',
  'Answered by': 'Respondido por',

  // Console: queue
  All: 'Todas',
  'For you': 'Para você',
  'With agent': 'Com o agente',
  Mine: 'Minhas',
  Filters: 'Filtros',
  Conversations: 'Conversas',
  '{group} support': 'Suporte {group}',
  'Service desk': 'Suporte',
  'updates automatically': 'atualiza sozinha',
  'No conversations in the last 24 hours.': 'Nenhuma conversa nas últimas 24 horas.',
  'No conversations waiting for your group. When the agent hands one off, it shows up here.':
    'Nenhuma conversa aguardando seu grupo. Quando o agente transferir uma, ela aparece aqui.',
  'No conversations with the agent right now.': 'Nenhuma conversa com o agente agora.',
  'You are not handling any conversations.': 'Você não está atendendo nenhuma conversa.',
  '{count} min late': '{count} min de atraso',
  '{count} h late': '{count} h de atraso',

  // Console: conversation
  'Could not load the tickets.': 'Não foi possível carregar os chamados.',
  'Could not open the conversation.': 'Não foi possível abrir a conversa.',
  'Could not complete the action.': 'Não foi possível concluir a ação.',
  'Could not send the reply.': 'Não foi possível enviar a resposta.',
  'Could not save the reply to the ticket.': 'Não foi possível salvar a resposta no chamado.',
  'Could not resolve the ticket.': 'Não foi possível resolver o chamado.',
  'Choose a conversation from the queue. You will see the full history, the reason for the handoff and every decision the agent made.':
    'Escolha uma conversa da fila. Você verá o histórico completo, o motivo da transferência e cada decisão que o agente tomou.',
  'Conversation with {name}': 'Conversa com {name}',
  'Back to the queue': 'Voltar para a fila',
  Decisions: 'Decisões',
  'Open the decision record of every agent reply': 'Abrir o registro de decisão de cada resposta do agente',
  Tickets: 'Chamados',
  'Employee and tickets': 'Funcionário e chamados',
  'Hand back to agent': 'Devolver ao agente',
  Close: 'Encerrar',
  Take: 'Assumir',
  'Handoff summary': 'Resumo da transferência',
  'at {time}': 'às {time}',
  Reason: 'Motivo',
  'confidence {percent}': 'confiança de {percent}',
  Case: 'Caso',
  'see less': 'ver menos',
  'see full summary': 'ver resumo completo',
  'Take the conversation to reply. In the meantime, Service-desk assist stays paused.':
    'Assuma a conversa para responder. Enquanto isso, o Service-desk assist fica pausado.',
  'Service-desk assist is handling it. Take it to talk directly to the employee.':
    'O Service-desk assist está atendendo. Assuma para falar direto com o funcionário.',
  '{name} is handling this conversation.': '{name} está atendendo esta conversa.',
  'Another analyst is handling this conversation.': 'Outro analista está atendendo esta conversa.',
  'Reply to {name}': 'Responder a {name}',
  'Reply to {name}…': 'Responder a {name}…',
  'Save as an update of': 'Salvar como atualização de',
  'Ticket to update': 'Chamado a atualizar',
  'choose a ticket': 'escolha um chamado',
  'Counts as a support reply for the deadline.': 'Conta como resposta do suporte para o prazo.',
  'None of your replies is in a ticket. You can still save one above.':
    'Nenhuma das suas respostas está em um chamado. Você ainda pode salvar uma acima.',
  Employee: 'Funcionário',
  you: 'você',
  'Saved to {ticket}': 'Salva em {ticket}',
  'Only in the chat': 'Só no chat',
  'Save to a ticket': 'Salvar em um chamado',
  'Ticket for this reply': 'Chamado para esta resposta',
  Save: 'Salvar',
  'Counts as a support reply for the deadline, from now.':
    'Conta como resposta do suporte para o prazo, a partir de agora.',

  // Console: employee panel
  'Close panel': 'Fechar painel',
  '{count}/{limit} assistant messages': '{count}/{limit} mensagens com o assistente',
  'Conversation started on {when}': 'Conversa iniciada em {when}',
  'Refresh tickets': 'Atualizar chamados',
  'Checking the service desk…': 'Consultando o sistema de chamados…',
  'This employee has no tickets.': 'Este funcionário não tem chamados.',
  'Related to the handoff': 'Relacionado à transferência',
  Resolve: 'Resolver',
  'Resolve {ticket}': 'Resolver {ticket}',
  'How was it solved? {name} sees this too.': 'Como foi resolvido? {name} também vê isto.',
  Optional: 'Opcional',
  'Mark as resolved': 'Marcar como resolvido',
} as const;

/**
 * Sentences that are already made when they reach the screen: the notices of a conversation (kept
 * in the database), the errors of the API, and the labels. The server always writes them in
 * English, so each person reads them in their own language.
 *
 * `{deadline}`, `{when}` and `{rest}` are translated too; anything else stays as it is.
 */
export const READY_MADE_PT = {
  // Labels: conversation, handoff, category, priority, status, impact
  'Handled by the agent': 'Atendido pelo agente',
  'Waiting for an analyst': 'Aguardando um analista',
  'Handled by an analyst': 'Atendido por um analista',
  Closed: 'Encerrado',
  'Employee asked for an analyst': 'O funcionário pediu um analista',
  'Critical case': 'Caso crítico',
  'Possible security incident': 'Possível incidente de segurança',
  'Overdue ticket': 'Chamado atrasado',
  'Agent not confident enough to decide': 'Agente sem confiança suficiente para decidir',
  'Session message limit': 'Limite de mensagens da sessão',
  Access: 'Acesso',
  'Network and VPN': 'Rede e VPN',
  Hardware: 'Hardware',
  Software: 'Software',
  Email: 'E-mail',
  Other: 'Outros',
  Critical: 'Crítica',
  High: 'Alta',
  Medium: 'Média',
  Low: 'Baixa',
  'In progress': 'Em andamento',
  'Waiting for you': 'Aguardando você',
  Approved: 'Aprovado',
  Resolved: 'Resolvido',
  'Only you': 'Só você',
  'Your team': 'Sua equipe',
  'The whole company': 'A empresa toda',
  'Not provided': 'Não informado',

  // Why the priority
  'Work has stopped for the whole company, with no workaround.':
    'O trabalho parou para a empresa toda, sem alternativa.',
  'Work has stopped for a team, with no workaround.': 'O trabalho parou para uma equipe, sem alternativa.',
  'It may be a security incident.': 'Pode ser um incidente de segurança.',
  'A commitment today depends on the fix.': 'Um compromisso de hoje depende da solução.',
  'It stops more than one person from working.': 'Impede mais de uma pessoa de trabalhar.',
  'It stops you from working and there is no workaround.': 'Impede você de trabalhar e não há alternativa.',
  'Request with no urgency.': 'Solicitação sem urgência.',
  'It gets in the way, but there is a workaround.': 'Atrapalha, mas há uma alternativa.',
  'It gets in the way of work without stopping everything.': 'Atrapalha o trabalho sem parar tudo.',

  // Queue badges
  'Agent asked for help · confidence {percent}': 'Agente pediu ajuda · confiança de {percent}',
  'Agent asked for help': 'Agente pediu ajuda',
  'Transferred · critical case': 'Transferida · caso crítico',
  'Transferred · security incident': 'Transferida · incidente de segurança',
  'Transferred · overdue ticket': 'Transferida · chamado atrasado',
  Transferred: 'Transferida',
  'With you': 'Com você',
  'With another analyst': 'Com outro analista',
  'With agent · handed back': 'Com o agente · devolvida',
  'With agent': 'Com o agente',
  'With {name}': 'Com {name}',
  'Closed by analyst': 'Encerrada por um analista',
  'Closed by the employee': 'Encerrada pelo funcionário',
  'Closed by {name}': 'Encerrada por {name}',
  'Solved by the agent': 'Resolvida pelo agente',

  // Time
  'just now': 'agora',
  '{count} min ago': 'há {count} min',
  '{count} h ago': 'há {count} h',
  '1 day ago': 'há 1 dia',
  '{count} days ago': 'há {count} dias',

  // Notices in the conversation
  'Transferred to {group} support · {time}. An analyst will talk to you within {deadline} (by {when}).':
    'Transferida para o suporte {group} · {time}. Um analista vai falar com você em até {deadline} (até {when}).',
  'You closed this conversation.': 'Você encerrou esta conversa.',
  'You have used all {count} assistant messages in this session. I called an analyst to continue with you.':
    'Você usou todas as {count} mensagens com o assistente nesta sessão. Chamei um analista para continuar com você.',
  'You have used all {count} assistant messages in this session. Your next message goes to an analyst (or start a new conversation).':
    'Você usou todas as {count} mensagens com o assistente nesta sessão. Sua próxima mensagem vai para um analista (ou comece uma nova conversa).',
  '{name} took over · agent paused · {time}': '{name} assumiu · agente pausado · {time}',
  '{name} handed the conversation back to Service-desk assist · {time}':
    '{name} devolveu a conversa ao Service-desk assist · {time}',
  'Conversation closed by {name} · {time}': 'Conversa encerrada por {name} · {time}',
  '{name} marked {ticket} as resolved · {time}. How it was solved: {note} If the problem comes back, tell us within {count} days to reopen it.':
    '{name} marcou {ticket} como resolvido · {time}. Como foi resolvido: {note} Se o problema voltar, avise em até {count} dias para reabrir.',
  '{name} marked {ticket} as resolved · {time}. How it was solved: {note}':
    '{name} marcou {ticket} como resolvido · {time}. Como foi resolvido: {note}',
  '{name} marked {ticket} as resolved · {time}. If the problem comes back, tell us within {count} days to reopen it.':
    '{name} marcou {ticket} como resolvido · {time}. Se o problema voltar, avise em até {count} dias para reabrir.',
  '{name} marked {ticket} as resolved · {time}.': '{name} marcou {ticket} como resolvido · {time}.',
  '{ticket} is critical, so I sent it to N2 support.': '{ticket} é crítico, então enviei para o suporte N2.',
  '{ticket} is critical, but I could not send it to N2 support. The analyst needs to transfer it.':
    '{ticket} é crítico, mas não consegui enviar para o suporte N2. O analista precisa transferir.',
  'The ticket system did not answer when draft {draft} was confirmed · {time}. The draft is still here: press Confirm again shortly. It is never saved twice.':
    'O sistema de chamados não respondeu quando o rascunho {draft} foi confirmado · {time}. O rascunho continua aqui: aperte Confirmar de novo daqui a pouco. Ele nunca é salvo duas vezes.',
  'The ticket system did not answer when draft {draft} was confirmed · {time}. Start a new conversation to try again.':
    'O sistema de chamados não respondeu quando o rascunho {draft} foi confirmado · {time}. Comece uma nova conversa para tentar de novo.',
  'Draft {draft} could not be saved · {time}. {rest} Start a new conversation to try again.':
    'O rascunho {draft} não pôde ser salvo · {time}. {rest} Comece uma nova conversa para tentar de novo.',
  'Draft {draft} could not be saved · {time}. {rest}': 'O rascunho {draft} não pôde ser salvo · {time}. {rest}',

  // What the agent did, above each reply
  'checked your tickets': 'consultei seus chamados',
  'created a ticket': 'abri um chamado',
  'calculated the deadline': 'calculei o prazo',
  'searched the help center': 'pesquisei na central de ajuda',
  'found a similar ticket': 'encontrei um chamado parecido',
  'classified the priority': 'classifiquei a prioridade',
  'checked the SLA': 'conferi o SLA',
  'prepared the draft': 'preparei o rascunho',
  'prepared the update': 'preparei a atualização',
  'prepared the reopening': 'preparei a reabertura',
  'checked whether it is critical': 'conferi se é crítico',
  'checked whether a ticket is overdue': 'conferi se há chamado atrasado',
  'prepared the summary for the analyst': 'preparei o resumo para o analista',
  'offered an analyst': 'ofereci um analista',
  'called an analyst': 'chamei um analista',
  'asked an analyst for help': 'pedi ajuda a um analista',
  'canceled draft {draft}': 'cancelei o rascunho {draft}',
  'created {ticket}': 'abri {ticket}',
  'updated {ticket}': 'atualizei {ticket}',
  'reopened {ticket}': 'reabri {ticket}',
  'looked for {ticket}': 'procurei {ticket}',
  'checked {ticket}': 'consultei {ticket}',
  'could not check the tickets': 'não consegui consultar os chamados',
  'could not search the help center': 'não consegui pesquisar na central de ajuda',
  'could not check for duplicates': 'não consegui conferir se já existe um chamado igual',
  'could not check the deadline': 'não consegui conferir o prazo',
  'could not check {ticket}': 'não consegui consultar {ticket}',
  'failed to reply': 'falhei ao responder',
  'ticket system down': 'sistema de chamados fora do ar',
  'ticket system unstable, tried again': 'sistema de chamados instável, tentei de novo',
  'error querying the service desk': 'erro ao consultar o sistema de chamados',
  'daily AI quota reached, replied in basic mode': 'cota diária de IA atingida, respondi em modo básico',
  '{name} unavailable, used {rest}': '{name} indisponível, usei {rest}',
  'service desk rules (no AI)': 'regras do suporte (sem IA)',
  'the model got the format wrong, tried again': 'o modelo errou o formato, tentei de novo',
  'read the decision written in the text': 'li a decisão escrita no texto',
  'cut from the reply what did not happen': 'cortei da resposta o que não aconteceu',

  // Errors: sign-in
  'Enter a valid email.': 'Digite um e-mail válido.',
  'Enter your password.': 'Digite sua senha.',
  'Sign in with your company account.': 'Entre com a conta da empresa.',
  'The service desk is unavailable right now. Try again shortly.':
    'O suporte está indisponível agora. Tente de novo daqui a pouco.',
  'We could not find this corporate email. Check the address or call {phone}.':
    'Não encontramos este e-mail corporativo. Confira o endereço ou ligue para {phone}.',
  'We could not find this corporate email. Check the address.':
    'Não encontramos este e-mail corporativo. Confira o endereço.',

  // Errors: connection and requests
  'No connection. Check your internet and try again.': 'Sem conexão. Confira sua internet e tente de novo.',
  'Something went wrong. Please try again.': 'Algo deu errado. Tente de novo.',
  'Empty response from the server.': 'O servidor não enviou resposta.',
  'The connection dropped before the reply finished. Refresh the page.':
    'A conexão caiu antes de a resposta terminar. Atualize a página.',
  'Something went wrong on our side. Please try again. If it keeps happening, give support this code: {code}.':
    'Algo deu errado do nosso lado. Tente de novo. Se continuar acontecendo, informe este código ao suporte: {code}.',
  'Something went wrong on our side. Please try again.': 'Algo deu errado do nosso lado. Tente de novo.',
  'The ticket system is unavailable. Try again shortly.':
    'O sistema de chamados está indisponível. Tente de novo daqui a pouco.',
  'Your session has expired. Please sign in again.': 'Sua sessão expirou. Entre de novo.',
  'Your profile does not have access to this.': 'Seu perfil não tem acesso a isto.',
  'Origin not allowed.': 'Origem não permitida.',
  'Invalid data.': 'Dados inválidos.',
  'Invalid request body.': 'Corpo da requisição inválido.',
  'Unknown action.': 'Ação desconhecida.',
  'You sent too many messages in a row. Wait 1 second and try again.':
    'Você enviou mensagens demais em seguida. Espere 1 segundo e tente de novo.',
  'You sent too many messages in a row. Wait {count} seconds and try again.':
    'Você enviou mensagens demais em seguida. Espere {count} segundos e tente de novo.',
  'Write a message.': 'Escreva uma mensagem.',
  'Message too long (max. 2000 characters).': 'Mensagem longa demais (máx. 2000 caracteres).',
  'Note too long (max. 1000 characters).': 'Observação longa demais (máx. 1000 caracteres).',

  // Errors: conversations and drafts
  'Conversation not found.': 'Conversa não encontrada.',
  'Draft not found.': 'Rascunho não encontrado.',
  'This conversation has been closed.': 'Esta conversa foi encerrada.',
  'This conversation has already been closed.': 'Esta conversa já foi encerrada.',
  'This conversation is already with the support team.': 'Esta conversa já está com a equipe de suporte.',
  'This conversation is already with the agent.': 'Esta conversa já está com o agente.',
  'Another analyst has already taken this conversation.': 'Outro analista já assumiu esta conversa.',
  'Only the analyst who took the conversation can hand it back.':
    'Só o analista que assumiu a conversa pode devolvê-la.',
  'Only the analyst who took the conversation can close it.': 'Só o analista que assumiu a conversa pode encerrá-la.',
  'The conversation changed while you were acting. Refresh and try again.':
    'A conversa mudou enquanto você agia. Atualize e tente de novo.',
  'Take the conversation to reply.': 'Assuma a conversa para responder.',
  'Take the conversation to resolve a ticket.': 'Assuma a conversa para resolver um chamado.',
  'You can only save your own replies to a ticket.': 'Você só pode salvar em um chamado as suas próprias respostas.',
  'This draft is being saved. If nothing shows up in a few minutes, press Confirm again.':
    'Este rascunho está sendo salvo. Se nada aparecer em alguns minutos, aperte Confirmar de novo.',
  'This draft is no longer waiting for confirmation.': 'Este rascunho não está mais aguardando confirmação.',
  'The ticket system is down right now. Your draft is still saved: try confirming it again shortly.':
    'O sistema de chamados está fora do ar agora. Seu rascunho continua salvo: tente confirmar de novo daqui a pouco.',
  'The employee got your reply, but it was not saved to {ticket}. {rest}':
    'O funcionário recebeu sua resposta, mas ela não foi salva em {ticket}. {rest}',
  'The employee got your reply, but it may not be in {ticket}, because the ticket system did not answer. Check the ticket.':
    'O funcionário recebeu sua resposta, mas ela pode não estar em {ticket}, porque o sistema de chamados não respondeu. Confira o chamado.',

  // Errors: the ticket system
  'Ticket {ticket} not found.': 'Chamado {ticket} não encontrado.',
  'Ticket {ticket} does not belong to this employee.': 'O chamado {ticket} não é deste funcionário.',
  'Ticket {ticket} is resolved. It can be reopened (up to 7 days after it was resolved).':
    'O chamado {ticket} está resolvido. Ele pode ser reaberto (até 7 dias depois de resolvido).',
  'Ticket {ticket} is closed. Open a new ticket.': 'O chamado {ticket} está encerrado. Abra um novo.',
  'Ticket {ticket} is not resolved, so it does not need to be reopened.':
    'O chamado {ticket} não está resolvido, então não precisa ser reaberto.',
  'Ticket {ticket} was resolved more than 7 days ago. Open a new ticket.':
    'O chamado {ticket} foi resolvido há mais de 7 dias. Abra um novo.',
  'Ticket {ticket} is already resolved.': 'O chamado {ticket} já está resolvido.',
  'Ticket {ticket} is already closed.': 'O chamado {ticket} já está encerrado.',
  'This ticket system does not reopen tickets. Open a new ticket.':
    'Este sistema de chamados não reabre chamados. Abra um novo.',
  'This ticket system does not let the console resolve tickets.':
    'Este sistema de chamados não permite resolver chamados pelo console.',
  'This request is already being processed. Try again shortly.':
    'Este pedido já está sendo processado. Tente de novo daqui a pouco.',
} as const;
