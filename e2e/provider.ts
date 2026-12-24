/** The imitation of an OpenID Connect provider used by oidc.spec.ts. */
import { startFakeProvider } from '../apps/web/test/fake-oidc';

await startFakeProvider(Number(process.env.PROVIDER_PORT));
