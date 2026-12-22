import { expect, it } from 'vitest';
import { loadGs, plain } from './load-gs';

/**
 * CreateForm.gs runs in a separate project and therefore repeats the texts of Mapping.gs. This test
 * makes sure the two copies stay equal: if only one changed, every response would be rejected.
 */
it('the created form has exactly the questions and options Mapping.gs understands', () => {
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
  // Any method not listed (setDescription, setCollectEmail…) returns the object itself.
  const chainable = (own: object): object =>
    new Proxy(own, { get: (target, name) => Reflect.get(target, name) ?? (() => chainable(own)) });
  const form = {
    addMultipleChoiceItem: item,
    addListItem: item,
    addTextItem: item,
    addParagraphTextItem: item,
    getEditUrl: () => 'edit',
    getPublishedUrl: () => 'answer',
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
