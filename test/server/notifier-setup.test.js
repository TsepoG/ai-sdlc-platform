// @ts-check
import { describe, expect, it, vi } from 'vitest';
import { createNotifier } from '../../src/server/notifier-setup.js';
import { captureLogger } from './helpers.js';

const URL_ = 'https://prod-00.example.logic.azure.com/workflows/x?sig=synthetic-signature';

describe('createNotifier', () => {
  it('uses the log by default', () => {
    const { logger } = captureLogger();

    expect(createNotifier({ notifier: 'log', teamsWebhookUrl: undefined }, logger).id).toBe('log');
  });

  it('uses Teams when asked and the URL is usable, never logging it', () => {
    const { logger, lines } = captureLogger();

    const notifier = createNotifier({ notifier: 'teams', teamsWebhookUrl: URL_ }, logger, vi.fn());

    expect(notifier.id).toBe('teams');
    expect(JSON.stringify(lines())).not.toContain('synthetic-signature');
  });

  it('falls back to the log with one warning when the URL is a placeholder', () => {
    const { logger, lines } = captureLogger();
    const placeholder = 'Zx8vQ2!generated-by-cloudformation';

    const notifier = createNotifier({ notifier: 'teams', teamsWebhookUrl: placeholder }, logger);

    expect(notifier.id).toBe('log');
    expect(lines().filter((line) => line.level === 'warn')).toHaveLength(1);
    expect(JSON.stringify(lines())).not.toContain(placeholder);
  });
});
