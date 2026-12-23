export {
  createServiceDeskClient,
  type ActorServiceDeskClient,
  type ServiceDeskClient,
  type ServiceDeskClientOptions,
} from './client';
export { createBuiltInDesk, type BuiltInDesk } from './connector';
export { ServiceDeskError, type RetryInfo, type ServiceDeskErrorKind } from '@sda/ticket-desk';
