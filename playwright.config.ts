import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end browser tests (Playwright): they start the service desk and the production app on
 * their own ports, with temporary databases, no simulated instability and no AI (basic mode).
 * That way they run the same on any machine, with no key and no cost; the AI decisions are
 * covered by the agent tests and the evals.
 *
 *   npx playwright install chromium   (once)
 *   npm run test:e2e
 */

const SD_PORT = 4110;
const WEB_PORT = 3100;
/** A second copy of the app, with the real sign-in and an imitation of the provider. */
const OIDC_WEB_PORT = 3101;
const PROVIDER_PORT = 4111;
const dataDir = fileURLToPath(new URL('./e2e/.data', import.meta.url));

// Only the main process clears the databases (the workers load this file too).
if (!process.env.TEST_WORKER_INDEX) rmSync(dataDir, { recursive: true, force: true });

const env = {
  SERVICE_DESK_PORT: String(SD_PORT),
  SERVICE_DESK_API_KEY: 'e2e-service-desk-key-0123456789',
  // Paths relative to each service's folder (works the same on Windows).
  SERVICE_DESK_DATABASE_URL: 'file:../../e2e/.data/service-desk.db',
  APP_DATABASE_URL: 'file:../../e2e/.data/app.db',
  SERVICE_DESK_URL: `http://localhost:${SD_PORT}`,
  CHAOS_FAILURE_RATE: '0',
  CHAOS_LATENCY_MS: '0',
  LLM_PROVIDER: 'none',
  LLM_FALLBACK_PROVIDER: 'none',
  // Real limit with the assistant (the analyst conversation test checks it does not apply there).
  CHAT_RATE_LIMIT_PER_MINUTE: '10',
  AI_DAILY_CALL_LIMIT: '0',
  PORT: String(WEB_PORT),
};

export default defineConfig({
  testDir: './e2e',
  // The tests share the same databases (like real users): one at a time.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'e2e/.report' }]],
  outputDir: 'e2e/.results',
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    locale: 'en-US',
    timezoneId: 'America/Sao_Paulo',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: 'npm run start -w @sda/service-desk',
      url: `http://localhost:${SD_PORT}/health`,
      env,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      // Production build, as in a real deployment.
      command: 'npm run build -w @sda/web && npm run start -w @sda/web',
      url: `http://localhost:${WEB_PORT}/login`,
      env,
      reuseExistingServer: false,
      timeout: 300_000,
    },
    {
      command: 'npx tsx e2e/provider.ts',
      url: `http://localhost:${PROVIDER_PORT}/.well-known/openid-configuration`,
      env: { PROVIDER_PORT: String(PROVIDER_PORT) },
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      // Same build as above.
      command: 'npm run start -w @sda/web',
      url: `http://localhost:${OIDC_WEB_PORT}/login`,
      env: {
        ...env,
        PORT: String(OIDC_WEB_PORT),
        SIGN_IN: 'oidc',
        OIDC_ISSUER: `http://localhost:${PROVIDER_PORT}`,
        OIDC_CLIENT_ID: 'test-client',
        OIDC_CLIENT_SECRET: 'test-secret',
        OIDC_NAME: 'Acme',
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
