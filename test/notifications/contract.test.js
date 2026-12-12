// @ts-check
import { describe, expect, it, vi } from 'vitest';
import {
  createLogNotifier,
  createNotifyHandler,
  describeNotification,
} from '../../src/notifications/index.js';
import { notification } from './fixtures.js';

describe('describeNotification', () => {
  it.each([
    [{ kind: 'approval_needed' }, 'The Brief package is waiting for approval by product-owner.'],
    [
      { kind: 'approval_needed', approverRole: undefined },
      'The Brief package is waiting for approval by its approver.',
    ],
    [{ kind: 'draft_ready' }, 'The agent finished drafting the Brief documents.'],
    [
      { kind: 'drafting_paused' },
      'Drafting of the Brief documents paused: the agent failed and needs a re-run.',
    ],
    [{ kind: 'decision_made', outcome: 'approve' }, 'Synthetic Owner approved the Brief package.'],
    [
      { kind: 'decision_made', outcome: 'request_changes' },
      'Synthetic Owner requested changes to the Brief package.',
    ],
    [{ kind: 'decision_made', outcome: 'reject' }, 'Synthetic Owner rejected the Brief package.'],
    [
      { kind: 'stage_reopened' },
      'Synthetic Owner edited an approved Brief document, so its review has reopened.',
    ],
  ])('describes %o', (overrides, text) => {
    const changes =
      /** @type {Partial<import('../../src/notifications/index.js').Notification>} */ (overrides);
    expect(describeNotification(notification(changes))).toBe(text);
  });
});

describe('log notifier and notify job', () => {
  it('logs the kind, Initiative key and link with the sentence', async () => {
    const info = vi.fn();
    const handler = createNotifyHandler(createLogNotifier({ info }), {
      logger: { error: vi.fn() },
      recordFailure: vi.fn(),
    });

    await handler.run(
      { initiativeId: 'i-7', notification: notification() },
      { jobId: 'j-1', attempt: 1, idempotencyKey: 'k' },
    );

    expect(info).toHaveBeenCalledWith(
      {
        kind: 'approval_needed',
        initiative: 'INI-0007',
        link: 'https://dev.example.com/app/initiatives/i-7',
      },
      'The Brief package is waiting for approval by product-owner.',
    );
  });
});

describe('notify job failing for good', () => {
  it('logs an error with the kind only and records the failure', async () => {
    const error = vi.fn();
    const recordFailure = vi.fn(async () => {});
    const handler = createNotifyHandler(createLogNotifier({ info: vi.fn() }), {
      logger: { error },
      recordFailure,
    });

    await handler.onFailed?.(
      { initiativeId: 'i-7', notification: notification() },
      { jobId: 'j-1', attempt: 5, idempotencyKey: 'k' },
    );

    expect(error).toHaveBeenCalledWith(
      { jobId: 'j-1', initiativeId: 'i-7', kind: 'approval_needed', notifier: 'log' },
      'notification failed for good',
    );
    expect(JSON.stringify(error.mock.calls)).not.toContain('library cards');
    expect(recordFailure).toHaveBeenCalledWith({
      jobId: 'j-1',
      initiativeId: 'i-7',
      kind: 'approval_needed',
    });
  });
});
