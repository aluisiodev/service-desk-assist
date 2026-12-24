export type { ConnectorCall, HelpCenter, NewTicket, PeopleDirectory, TicketConnector, TicketQuery } from './connector';
export {
  createTicketDesk,
  type ActorOptions,
  type ActorTicketDesk,
  type TicketDesk,
  type TicketDeskDeps,
} from './desk';
export { ServiceDeskError, type ServiceDeskErrorKind } from './errors';
export { createGlpi, GLPI_ANALYST_PROFILES, type GlpiOptions, type GlpiSystem } from './glpi-connector';
export { createJsonHttp, type JsonHttpOptions, type OnRetry, type RetryInfo, type SendJson } from './http';
export {
  createHttpApi,
  HTTP_API_FEATURES,
  type HttpApi,
  type HttpApiFeature,
  type HttpApiOptions,
} from './http-api-connector';
export {
  createMemoryOperationLog,
  OPERATION_LEASE_MS,
  type OperationLog,
  type OperationRef,
  type OperationState,
} from './operation-log';
export { createTicketNumbers, NUMBER_PREFIX_PATTERN, type TicketNumbers } from './ticket-numbers';
