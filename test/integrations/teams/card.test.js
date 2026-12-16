// @ts-check
import { describe, expect, it } from 'vitest';
import { buildTeamsMessage } from '../../../src/integrations/teams/index.js';
import { notification } from '../../notifications/fixtures.js';

describe('buildTeamsMessage', () => {
  it('wraps one Adaptive Card in a message, with the key, title, what happened, who and a link', () => {
    expect(buildTeamsMessage(notification())).toEqual({
      type: 'message',
      attachments: [
        {
          contentType: 'application/vnd.microsoft.card.adaptive',
          contentUrl: null,
          content: {
            type: 'AdaptiveCard',
            version: '1.4',
            body: [
              {
                type: 'TextBlock',
                text: 'INI-0007 Synthetic: renew library cards online',
                weight: 'Bolder',
                size: 'Medium',
                wrap: true,
              },
              {
                type: 'TextBlock',
                text: 'The Brief package is waiting for approval by product-owner.',
                wrap: true,
              },
              {
                type: 'FactSet',
                facts: [
                  { title: 'Stage', value: 'Brief' },
                  { title: 'By', value: 'Synthetic Owner' },
                ],
              },
            ],
            actions: [
              {
                type: 'Action.OpenUrl',
                title: 'Open in the platform',
                url: 'https://dev.example.com/app/initiatives/i-7',
              },
            ],
          },
        },
      ],
    });
  });

  it('keeps a long or multi-line title to one bounded line', () => {
    const title = `First line\n\nsecond ${'x'.repeat(300)}`;

    const message = JSON.stringify(
      buildTeamsMessage(notification({ initiative: { key: 'INI-1', title } })),
    );

    expect(message).toContain('INI-1 First line second xxx');
    expect(message).not.toContain('\\n');
    expect(message).toContain('…');
  });

  it('sends nothing but the notification’s labels and link', () => {
    const extra = /** @type {import('../../../src/notifications/index.js').Notification} */ ({
      ...notification(),
      content: 'SYNTHETIC DOCUMENT CONTENT',
      feedback: 'SYNTHETIC FEEDBACK',
    });

    expect(JSON.stringify(buildTeamsMessage(extra))).not.toMatch(/SYNTHETIC (DOCUMENT|FEEDBACK)/);
  });
});
