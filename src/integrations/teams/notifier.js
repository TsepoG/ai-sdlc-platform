// @ts-check
import { NotificationError } from '../../errors/index.js';
import { buildTeamsMessage } from './card.js';

/** @import { Notifier } from '../../notifications/index.js' */

/** Teams' own answer usually comes within a second or two; a hung connection must not block. */
const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * Whether a value can be a Teams workflow webhook: an `https:` URL. The secrets stack fills the
 * secret with a random value until the owner pastes the URL in, and that value never parses as
 * one, so the platform falls back to the log notifier.
 * @param {string | undefined} value Candidate URL; never logged.
 * @returns {boolean} Whether to use it.
 */
export function isUsableTeamsWebhookUrl(value) {
  if (value === undefined) {
    return false;
  }
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * @typedef {object} TeamsNotifierOptions
 * @property {string} webhookUrl The workflow's webhook URL; it is a secret and is never logged.
 * @property {typeof fetch} [fetch] HTTP client (tests pass their own).
 * @property {number} [timeoutMs] How long to wait for Teams.
 */

/**
 * Post notifications to a Teams channel through a Teams workflow webhook. Any answer other than
 * 2xx, or no answer, is an error, so the job is retried; errors never carry the URL or the card.
 * @param {TeamsNotifierOptions} options Webhook and HTTP client.
 * @returns {Notifier} The notifier.
 */
export function createTeamsNotifier({
  webhookUrl,
  fetch: send = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  return {
    id: 'teams',
    async notify(notification) {
      /** @type {Response} */
      let response;
      try {
        response = await send(webhookUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(buildTeamsMessage(notification)),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        // The cause is left out on purpose: a client error can quote the URL.
        throw new NotificationError(
          `Teams could not be reached (${/** @type {Error} */ (error).name})`,
        );
      }
      if (!response.ok) {
        throw new NotificationError(`Teams answered HTTP ${response.status}`);
      }
    },
  };
}
