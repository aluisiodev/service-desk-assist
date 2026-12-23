import { createBuiltInDesk } from '@sda/service-desk-client';
import {
  createHttpApi,
  type HelpCenter,
  type HttpApiFeature,
  type PeopleDirectory,
  type TicketConnector,
} from '@sda/ticket-desk';

/** Values of TICKET_SYSTEM. A new connector starts with a new name here. */
export const TICKET_SYSTEMS = ['builtin', 'http'] as const;

export interface TicketSystemSettings {
  readonly TICKET_SYSTEM: (typeof TICKET_SYSTEMS)[number];
  readonly SERVICE_DESK_URL: string;
  readonly SERVICE_DESK_API_KEY: string;
  readonly TICKET_API_URL?: string | undefined;
  readonly TICKET_API_TOKEN?: string | undefined;
  readonly TICKET_API_FEATURES: readonly HttpApiFeature[];
  readonly TICKET_NUMBER_PREFIXES: readonly string[];
}

export interface TicketSystem {
  readonly connector: TicketConnector;
  readonly people: PeopleDirectory;
  readonly helpCenter: HelpCenter | undefined;
}

/** The ticket system chosen in .env. It is the only place that knows which connectors exist. */
export function ticketSystemFrom(settings: TicketSystemSettings): TicketSystem {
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
  }
}
