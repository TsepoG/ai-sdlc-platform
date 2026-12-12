// @ts-check
import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { NotificationError } from '../../../src/errors/index.js';
import {
  buildTeamsMessage,
  createTeamsNotifier,
  isUsableTeamsWebhookUrl,
} from '../../../src/integrations/teams/index.js';
import { notification } from '../../notifications/fixtures.js';

/** A path that stands in for the workflow's signed URL; it must never appear in an error. */
const SECRET_PATH = '/workflows/abc/triggers/manual/paths/invoke?sig=synthetic-signature';

/** @type {import('node:http').Server | undefined} */
let server;

afterEach(async () => {
  await new Promise((resolve) =>
    server === undefined ? resolve(undefined) : server.close(resolve),
  );
  server = undefined;
});

/**
 * Start a fake Teams webhook that records requests and answers with a status (or never).
 * @param {number | null} status Status to answer, or null to hang.
 * @returns {Promise<{ url: string, requests: { method?: string, type?: string, body: unknown }[] }>}
 *   Its URL and what it received.
 */
async function fakeTeams(status) {
  /** @type {{ method?: string, type?: string, body: unknown }[]} */
  const requests = [];
  server = createServer((request, response) => {
    let text = '';
    request.on('data', (chunk) => (text += chunk));
    request.on('end', () => {
      requests.push({
        method: request.method,
        type: request.headers['content-type'],
        body: JSON.parse(text),
      });
      if (status !== null) {
        response.writeHead(status).end();
      }
    });
  });
  await new Promise((resolve) => server?.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return { url: `http://127.0.0.1:${port}${SECRET_PATH}`, requests };
}

describe('Teams notifier', () => {
  it('posts an Adaptive Card message and accepts 202', async () => {
    const teams = await fakeTeams(202);

    await createTeamsNotifier({ webhookUrl: teams.url }).notify(notification());

    expect(teams.requests).toEqual([
      {
        method: 'POST',
        type: 'application/json',
        body: buildTeamsMessage(notification()),
      },
    ]);
  });

  it.each([400, 429, 500])('fails on HTTP %i without quoting the URL', async (status) => {
    const teams = await fakeTeams(status);

    const error = await createTeamsNotifier({ webhookUrl: teams.url })
      .notify(notification())
      .catch((/** @type {unknown} */ caught) => caught);

    expect(error).toBeInstanceOf(NotificationError);
    expect(/** @type {Error} */ (error).message).toBe(`Teams answered HTTP ${status}`);
    expect(JSON.stringify(error)).not.toContain('synthetic-signature');
  });

  it('fails when Teams does not answer in time', async () => {
    const teams = await fakeTeams(null);

    await expect(
      createTeamsNotifier({ webhookUrl: teams.url, timeoutMs: 50 }).notify(notification()),
    ).rejects.toThrow(/Teams could not be reached \(TimeoutError\)/);
  });

  it('fails when Teams cannot be reached, without the URL or a cause', async () => {
    const refused = async () => {
      throw new TypeError(`fetch failed for http://127.0.0.1${SECRET_PATH}`);
    };

    const error = await createTeamsNotifier({ webhookUrl: 'https://x.invalid', fetch: refused })
      .notify(notification())
      .catch((/** @type {unknown} */ caught) => caught);

    expect(/** @type {Error} */ (error).message).toBe('Teams could not be reached (TypeError)');
    expect(/** @type {Error} */ (error).cause).toBeUndefined();
  });
});

describe('isUsableTeamsWebhookUrl', () => {
  it.each([
    ['an https URL', 'https://prod-00.westeurope.logic.azure.com/workflows/x', true],
    ['missing', undefined, false],
    ['the generated placeholder', 'Zx8vQ2!generated-by-cloudformation', false],
    ['plain http', 'http://example.com/hook', false],
  ])('%s → %s', (_name, value, usable) => {
    expect(isUsableTeamsWebhookUrl(value)).toBe(usable);
  });
});
