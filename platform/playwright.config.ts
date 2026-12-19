import { execSync } from 'node:child_process';
import { defineConfig, devices } from '@playwright/test';

/* The suite serves the production build (`npm run build` first) on a free port, against its own database (aic_e2e,
   emptied, migrated and seeded by tests/e2e/global-setup.ts before every run), so tests are repeatable and never
   touch development data. A setup project signs each role in once (tests/e2e/auth.setup.ts) and the specs reuse
   those sessions. The port is picked once, in the main process, and kept in the environment for the workers. */
function freePort(): string {
  const script =
    "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{process.stdout.write(String(s.address().port));s.close()})";
  return execSync(`node -e "${script}"`).toString().trim();
}

try {
  process.loadEnvFile('.env.local');
} catch {
  // CI: the variables come from the environment
}

const port = (process.env.E2E_PORT ??= freePort());
const baseURL = `http://127.0.0.1:${port}`;
const source = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? '';
if (!process.env.E2E_DATABASE_URL && source) {
  const u = new URL(source);
  u.pathname = '/aic_e2e';
  process.env.E2E_DATABASE_URL = u.toString();
}

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list']],
  globalSetup: './tests/e2e/global-setup.ts',
  use: {
    baseURL,
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    { name: 'app', testMatch: /.*\.spec\.ts/, dependencies: ['setup'] },
  ],
  webServer: {
    command: `npm run start -- -p ${port} -H 127.0.0.1`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      DATABASE_URL: process.env.E2E_DATABASE_URL ?? '',
      APP_URL: baseURL,
      EMAIL_TRANSPORT: 'log',
      AMAZON_MODE: 'mock',
      META_MODE: 'mock',
      // short job runs: the setup calls the scheduler and waits for its answer
      CRON_BUDGET_MS: '8000',
    },
  },
});
