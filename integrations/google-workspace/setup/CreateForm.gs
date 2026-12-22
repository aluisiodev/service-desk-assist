/**
 * Run it ONCE to create the form and the "Tickets" spreadsheet with the right questions and options.
 *
 * It lives outside src/ on purpose: creating forms requires permission over all your Forms and
 * spreadsheets. In a separate project, which you delete afterwards, the script that stays installed
 * keeps the minimum scopes.
 *
 * The texts must match the ones in src/Mapping.gs (test/setup.test.ts checks it).
 */
function createSupportForm() {
  const spreadsheet = SpreadsheetApp.create('Tickets');
  const form = FormApp.create('Open an IT ticket')
    .setTitle('Open an IT ticket')
    .setDescription('Tell us what is going on. You will get the ticket number by email.')
    .setCollectEmail(true)
    .setAllowResponseEdits(false)
    .setConfirmationMessage('Got it! The ticket number will reach your inbox shortly.');

  const choice = (title, options) =>
    form.addMultipleChoiceItem().setTitle(title).setChoiceValues(options).setRequired(true);

  choice('What do you need?', ['Report a problem', 'Make a request']);
  form
    .addListItem()
    .setTitle('Category')
    .setChoiceValues(['Access', 'Network and VPN', 'Hardware', 'Software', 'Email', 'Other'])
    .setRequired(true);
  form
    .addTextItem()
    .setTitle('Title')
    .setHelpText('A short summary, 5 to 120 characters.')
    .setValidation(
      FormApp.createTextValidation()
        .setHelpText('Use 5 to 120 characters.')
        .requireTextMatchesPattern('^.{5,120}$')
        .build(),
    )
    .setRequired(true);
  form
    .addParagraphTextItem()
    .setTitle('Describe the problem or request')
    .setHelpText('Do not write passwords here.')
    .setValidation(
      FormApp.createParagraphTextValidation()
        .setHelpText('Write at least 10 characters.')
        .requireTextLengthGreaterThanOrEqualTo(10)
        .build(),
    )
    .setRequired(true);
  choice('Who is affected?', ['Only me', 'My team', 'The whole company', 'Not sure']);
  choice('Does it stop you from working?', ['Yes', 'No']);
  choice('Is there a workaround in the meantime?', ['Yes', 'No']);
  choice('Does a commitment today depend on it?', ['Yes', 'No']);

  form.setDestination(FormApp.DestinationType.SPREADSHEET, spreadsheet.getId());

  console.log('Form (edit): ' + form.getEditUrl());
  console.log('Form (answer): ' + form.getPublishedUrl());
  console.log('Spreadsheet: ' + spreadsheet.getUrl());
}
