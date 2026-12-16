// @ts-check
// End-to-end tests (Phase 05, section G): Chromium against a local stack. Playwright builds the
// web app and starts the server with e2e/stack.env (dev sign-in, the stub model, the log
// notifier); the database must already be running (docker compose up -d, or CI's service).
import { defineConfig, devices } from '@playwright/test';

const BASE_URL = 'http://localhost:3100';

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
  webServer: {
    command: 'npm run build:web && node --env-file=e2e/stack.env src/server/main.js',
    url: `${BASE_URL}/health`,
    reuseExistingServer: false,
    timeout: 180_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
