import { expect, it } from 'vitest';
import { loadGs, plain } from './load-gs';

/**
 * CreateForm.gs roda num projeto separado e por isso repete os textos de Mapping.gs. Este teste
 * garante que as duas cópias continuam iguais: se uma mudar, toda resposta seria recusada.
 */
it('o formulário criado tem exatamente as perguntas e opções que o Mapping.gs entende', () => {
  const questions: Record<string, string[] | null> = {};
  const item = () => {
    let title = '';
    const chain = {
      setTitle: (t: string) => ((title = t), (questions[t] = null), chain),
      setChoiceValues: (values: string[]) => ((questions[title] = [...values]), chain),
      setHelpText: () => chain,
      setValidation: () => chain,
      setRequired: () => chain,
    };
    return chain;
  };
  // Qualquer método não listado (setDescription, setCollectEmail…) devolve o próprio objeto.
  const chainable = (own: object): object =>
    new Proxy(own, { get: (target, name) => Reflect.get(target, name) ?? (() => chainable(own)) });
  const form = {
    addMultipleChoiceItem: item,
    addListItem: item,
    addTextItem: item,
    addParagraphTextItem: item,
    getEditUrl: () => 'editar',
    getPublishedUrl: () => 'responder',
  };
  const { createSupportForm } = loadGs<{ createSupportForm(): void }>(['setup/CreateForm.gs'], ['createSupportForm'], {
    console: { log: () => {} },
    SpreadsheetApp: { create: () => ({ getId: () => 'id', getUrl: () => 'url' }) },
    FormApp: {
      create: () => chainable(form),
      createTextValidation: () => chainable({}),
      createParagraphTextValidation: () => chainable({}),
      DestinationType: { SPREADSHEET: 'SPREADSHEET' },
    },
  });
  createSupportForm();

  const { QUESTIONS, OPTIONS } = loadGs<{
    QUESTIONS: Record<string, string>;
    OPTIONS: Record<string, Record<string, unknown>>;
  }>(['src/Mapping.gs'], ['QUESTIONS', 'OPTIONS']);
  const expected = Object.fromEntries(
    Object.entries(plain(QUESTIONS)).map(([field, title]) => [
      title,
      OPTIONS[field] ? Object.keys(OPTIONS[field]) : null,
    ]),
  );
  expect(questions).toEqual(expected);
});
