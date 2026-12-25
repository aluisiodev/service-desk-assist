import 'server-only';
import { cookies, headers } from 'next/headers';
import { chooseLanguage, LANGUAGE_COOKIE, translator, type Language, type Translator } from '../lib/i18n';
import { company } from './company';

/** Language of the screens for whoever made the current request. */
export const requestLanguage = async (): Promise<Language> =>
  chooseLanguage(
    (await cookies()).get(LANGUAGE_COOKIE)?.value,
    (await headers()).get('accept-language'),
    company().language,
  );

export const requestTranslator = async (): Promise<Translator> => translator(await requestLanguage());
