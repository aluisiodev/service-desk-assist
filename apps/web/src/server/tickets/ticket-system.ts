import { createBuiltInDesk } from '@sda/service-desk-client';
import type { Category, SupportGroup } from '@sda/domain';
import {
  createGlpi,
  createHttpApi,
  type HelpCenter,
  type HttpApiFeature,
  type PeopleDirectory,
  type TicketConnector,
} from '@sda/ticket-desk';

/** Values of TICKET_SYSTEM. A new connector starts with a new name here. */
export const TICKET_SYSTEMS = ['builtin', 'http', 'glpi'] as const;

export interface TicketSystemSettings {
  readonly TICKET_SYSTEM: (typeof TICKET_SYSTEMS)[number];
  readonly SERVICE_DESK_URL: string;
  readonly SERVICE_DESK_API_KEY: string;
  readonly TICKET_API_URL?: string | undefined;
  readonly TICKET_API_TOKEN?: string | undefined;
  readonly TICKET_API_FEATURES: readonly HttpApiFeature[];
  readonly TICKET_NUMBER_PREFIXES: readonly string[];
  readonly GLPI_URL?: string | undefined;
  readonly GLPI_USER_TOKEN?: string | undefined;
  readonly GLPI_APP_TOKEN?: string | undefined;
  readonly GLPI_ANALYST_PROFILES: readonly string[];
  readonly GLPI_CATEGORIES: Partial<Record<Category, number>>;
  readonly GLPI_GROUPS?: Readonly<Record<SupportGroup, number>> | undefined;
}

export interface TicketSystem {
  readonly connector: TicketConnector;
  readonly people: PeopleDirectory;
  readonly helpCenter: HelpCenter | undefined;
}

/** The ticket system chosen in .env. It is the only place that knows which connectors exist. */
export function ticketSystemFrom(settings: TicketSystemSettings, timeZone: string): TicketSystem {
  switch (settings.TICKET_SYSTEM) {
    case 'builtin':
      return createBuiltInDesk({ baseUrl: settings.SERVICE_DESK_URL, apiKey: settings.SERVICE_DESK_API_KEY });
    case 'http':
      if (!settings.TICKET_API_URL) throw new Error('Set TICKET_API_URL.');
      return createHttpApi({
        baseUrl: settings.TICKET_API_URL,
        token: settings.TICKET_API_TOKEN,
        features: settings.TICKET_API_FEATURES,
        numberPrefixes: settings.TICKET_NUMBER_PREFIXES,
      });
    case 'glpi':
      if (!settings.GLPI_URL || !settings.GLPI_USER_TOKEN) throw new Error('Set GLPI_URL and GLPI_USER_TOKEN.');
      return {
        ...createGlpi({
          baseUrl: settings.GLPI_URL,
          userToken: settings.GLPI_USER_TOKEN,
          appToken: settings.GLPI_APP_TOKEN,
          analystProfiles: settings.GLPI_ANALYST_PROFILES,
          categories: settings.GLPI_CATEGORIES,
          groups: settings.GLPI_GROUPS,
          timeZone,
        }),
        helpCenter: undefined,
      };
  }
}
