// @ts-check
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const COVERAGE_THRESHOLD = 90;
const THRESHOLDS = {
  lines: COVERAGE_THRESHOLD,
  branches: COVERAGE_THRESHOLD,
  functions: COVERAGE_THRESHOLD,
  statements: COVERAGE_THRESHOLD,
};

export default defineConfig({
  test: {
    // CDK synth and the ESLint Node API are slow on a cold start, especially in parallel.
    testTimeout: 30_000,
    // Live tests hit real services; `npm run test:live` selects them, every other script excludes them.
    tags: [
      { name: 'live', description: 'Calls real external services; run with npm run test:live.' },
    ],
    projects: [
      { extends: true, test: { name: 'server', include: ['test/**/*.test.js'] } },
      {
        // The web app (web/): React components in a simulated browser.
        extends: true,
        plugins: [react()],
        test: {
          name: 'web',
          include: ['web/test/**/*.test.{js,jsx}'],
          environment: 'jsdom',
          setupFiles: ['web/test/setup.js'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.js', 'infra/lib/**/*.js', 'web/src/**/*.{js,jsx}'],
      exclude: [
        // Entry point: wires real environment, logger and a network listener; smoke-tested in the container.
        'src/server/main.js',
        // Entry point: reads CDK context and instantiates the stacks; exercised by `cdk synth` in CI.
        'infra/bin/platform.js',
      ],
      reporter: ['text', 'lcov'],
      // The web app must reach the threshold on its own, not on the server's coverage.
      thresholds: { ...THRESHOLDS, 'web/src/**': THRESHOLDS },
    },
  },
});
