// @ts-check

/**
 * A synthetic notification.
 * @param {Partial<import('../../src/notifications/index.js').Notification>} [overrides] Changes.
 * @returns {import('../../src/notifications/index.js').Notification} The notification.
 */
export function notification(overrides = {}) {
  return {
    kind: 'approval_needed',
    initiative: { key: 'INI-0007', title: 'Synthetic: renew library cards online' },
    link: 'https://dev.example.com/app/initiatives/i-7',
    stageName: 'Brief',
    actor: 'Synthetic Owner',
    approverRole: 'product-owner',
    ...overrides,
  };
}
