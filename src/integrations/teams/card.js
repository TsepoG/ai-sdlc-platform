// @ts-check
// The only place that knows the Teams format: a message carrying one Adaptive Card, as a Teams
// Workflows "Post to a channel when a webhook request is received" trigger expects it.
import { describeNotification } from '../../notifications/index.js';

/** @import { Notification } from '../../notifications/index.js' */

const ADAPTIVE_CARD = 'application/vnd.microsoft.card.adaptive';
const CARD_VERSION = '1.4';
const MAX_TITLE = 200;

/**
 * Keep a person-written label short and plain: one line, bounded.
 * @param {string} text Label.
 * @returns {string} The label as shown.
 */
function plain(text) {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1)}…` : line;
}

/**
 * Build the webhook body for a notification: the Initiative's key and title, what happened, who,
 * and a button to its page. Nothing else from the notification is sent.
 * @param {Notification} notification The notification.
 * @returns {Record<string, unknown>} The request body.
 */
export function buildTeamsMessage(notification) {
  return {
    type: 'message',
    attachments: [
      {
        contentType: ADAPTIVE_CARD,
        contentUrl: null,
        content: {
          type: 'AdaptiveCard',
          version: CARD_VERSION,
          body: [
            {
              type: 'TextBlock',
              text: `${notification.initiative.key} ${plain(notification.initiative.title)}`,
              weight: 'Bolder',
              size: 'Medium',
              wrap: true,
            },
            { type: 'TextBlock', text: describeNotification(notification), wrap: true },
            {
              type: 'FactSet',
              facts: [
                { title: 'Stage', value: notification.stageName },
                { title: 'By', value: plain(notification.actor) },
              ],
            },
          ],
          actions: [
            { type: 'Action.OpenUrl', title: 'Open in the platform', url: notification.link },
          ],
        },
      },
    ],
  };
}
