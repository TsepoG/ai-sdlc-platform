// @ts-check
// Choose where notifications go at startup. Teams only when it is asked for and the webhook URL
// is usable; otherwise the log, with one warning that never shows the URL.
import { createTeamsNotifier, isUsableTeamsWebhookUrl } from '../integrations/teams/index.js';
import { createLogNotifier } from '../notifications/index.js';

/** @import { Notifier } from '../notifications/index.js' */

/**
 * Create the notifier configuration asks for.
 * @param {import('../config/index.js').NotificationConfig} config Notification settings.
 * @param {import('pino').Logger} logger Logger.
 * @param {typeof fetch} [send] HTTP client for Teams (tests pass their own).
 * @returns {Notifier} The notifier.
 */
export function createNotifier(config, logger, send = fetch) {
  if (config.notifier === 'teams' && isUsableTeamsWebhookUrl(config.teamsWebhookUrl)) {
    logger.info({ notifier: 'teams' }, 'notifications go to Teams');
    return createTeamsNotifier({
      webhookUrl: /** @type {string} */ (config.teamsWebhookUrl),
      fetch: send,
    });
  }
  if (config.notifier === 'teams') {
    logger.warn(
      { setting: 'TEAMS_WEBHOOK_URL' },
      'NOTIFIER is teams but TEAMS_WEBHOOK_URL is not an https URL (is the secret still the ' +
        'generated placeholder?); notifications go to the log',
    );
  }
  return createLogNotifier(logger);
}
