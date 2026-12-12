// @ts-check
// End-to-end tests (Phase 05, section G): Chromium against a local stack. `npm run test:e2e`
// builds the web app; Playwright then starts two servers with e2e/stack.env (dev sign-in, the stub
// model, the log notifier): the main one, and one with SEPARATION_OF_DUTIES=editors for that
// criterion. The database must already be running (docker compose up -d, or CI's service).
import { defineConfig, devices } from '@playwright/test';

const BASE_URL = 'http://localhost:3100';
/** The second server: the same stack, with separation of duties barring editors. */
export const EDITORS_BARRED_URL = 'http://localhost:3101';
const SERVER = 'node --env-file=e2e/stack.env src/server/main.js';

export default defineConfig({
  testDir: 'e2e',
  // Tests share one server and database; each creates its own uniquely titled Initiatives.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: true,
  reporter: [['list']],
  timeout: 60_000,
  use: {
    baseURL: BASE_URL,
    trace: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: SERVER,
      url: `${BASE_URL}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      command: SERVER,
      url: `${EDITORS_BARRED_URL}/health`,
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'ignore',
      stderr: 'pipe',
      // Set here, so they win over e2e/stack.env.
      env: {
        PORT: '3101',
        PUBLIC_BASE_URL: EDITORS_BARRED_URL,
        SEPARATION_OF_DUTIES: 'editors',
        // One worker is enough: the main server's drafts the Briefs for both.
        WORKER_ENABLED: 'false',
      },
    },
  ],
});
