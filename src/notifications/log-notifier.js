// @ts-check
import { describeNotification } from './contract.js';

/** @import { Notifier } from './contract.js' */

/**
 * The default notifier: writes each notification to the log. Used when no channel is set up.
 * @param {{ info: (...args: unknown[]) => void }} logger Logger.
 * @returns {Notifier} The notifier.
 */
export function createLogNotifier(logger) {
  return {
    id: 'log',
    async notify(notification) {
      logger.info(
        {
          kind: notification.kind,
          initiative: notification.initiative.key,
          link: notification.link,
        },
        describeNotification(notification),
      );
    },
  };
}
