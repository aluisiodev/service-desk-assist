/**
 * Roda UMA vez para criar o formulário e a planilha "Chamados" já com as perguntas e opções certas.
 *
 * Fica fora de src/ de propósito: criar formulários exige permissão sobre todos os seus Forms e
 * planilhas. Num projeto separado, que você apaga depois, o script que fica instalado continua com
 * os escopos mínimos.
 *
 * Os textos têm de ser iguais aos de src/Mapping.gs (test/setup.test.ts confere).
 */
function createSupportForm() {
  const spreadsheet = SpreadsheetApp.create('Chamados');
  const form = FormApp.create('Abrir chamado de TI')
    .setTitle('Abrir chamado de TI')
    .setDescription('Conte o que está acontecendo. Você recebe o número do chamado por e-mail.')
    .setCollectEmail(true)
    .setAllowResponseEdits(false)
    .setConfirmationMessage('Recebemos! O número do chamado chega no seu e-mail em instantes.');

  const choice = (title, options) =>
    form.addMultipleChoiceItem().setTitle(title).setChoiceValues(options).setRequired(true);

  choice('O que você precisa?', ['Relatar um problema', 'Fazer um pedido']);
  form
    .addListItem()
    .setTitle('Categoria')
    .setChoiceValues(['Acesso', 'Rede e VPN', 'Hardware', 'Software', 'E-mail', 'Outros'])
    .setRequired(true);
  form
    .addTextItem()
    .setTitle('Título')
    .setHelpText('Um resumo curto, de 5 a 120 caracteres.')
    .setValidation(
      FormApp.createTextValidation()
        .setHelpText('Use de 5 a 120 caracteres.')
        .requireTextMatchesPattern('^.{5,120}$')
        .build(),
    )
    .setRequired(true);
  form
    .addParagraphTextItem()
    .setTitle('Descreva o problema ou o pedido')
    .setHelpText('Não escreva senhas aqui.')
    .setValidation(
      FormApp.createParagraphTextValidation()
        .setHelpText('Escreva pelo menos 10 caracteres.')
        .requireTextLengthGreaterThanOrEqualTo(10)
        .build(),
    )
    .setRequired(true);
  choice('Quem é afetado?', ['Somente eu', 'Minha equipe', 'Toda a empresa', 'Não sei']);
  choice('Isso impede você de trabalhar?', ['Sim', 'Não']);
  choice('Existe uma alternativa enquanto isso?', ['Sim', 'Não']);
  choice('Há um compromisso hoje que depende disso?', ['Sim', 'Não']);

  form.setDestination(FormApp.DestinationType.SPREADSHEET, spreadsheet.getId());

  console.log('Formulário (editar): ' + form.getEditUrl());
  console.log('Formulário (responder): ' + form.getPublishedUrl());
  console.log('Planilha: ' + spreadsheet.getUrl());
}
