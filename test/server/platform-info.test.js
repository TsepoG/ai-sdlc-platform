// @ts-check
import { afterEach, describe, expect, it } from 'vitest';
import { buildTestServer } from './helpers.js';

const MEMBER = { 'x-dev-user-id': 'u-member', 'x-dev-user-roles': 'requester' };
const NO_ROLE = { 'x-dev-user-id': 'u-nobody', 'x-dev-user-roles': '' };
const ON_DEV = Object.freeze({
  dataClass: /** @type {const} */ ('synthetic'),
  externalModel: true,
  dataConfirmationRequired: true,
});

/** @type {import('../../src/server/index.js').AppServer | undefined} */
let app;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

/**
 * A server with the workflow API on and dev headers, and a workflow service it never calls.
 * @param {import('../../src/server/routes/platform-info.js').PlatformInfo} [platformInfo] Facts.
 * @returns {import('../../src/server/index.js').AppServer} The server.
 */
function server(platformInfo) {
  const workflow = /** @type {import('../../src/initiatives/index.js').WorkflowService} */ ({});
  ({ app } = buildTestServer({
    workflow,
    platformInfo,
    config: { workflowApiEnabled: true, authMode: 'dev-headers' },
  }));
  return app;
}

describe('GET /platform-info', () => {
  it('tells a signed-in member the data class and whether confirmation is needed', async () => {
    const response = await server(ON_DEV).inject({ url: '/platform-info', headers: MEMBER });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(ON_DEV);
  });

  it('defaults to synthetic data with no external model', async () => {
    const response = await server().inject({ url: '/platform-info', headers: MEMBER });

    expect(response.json()).toEqual({
      dataClass: 'synthetic',
      externalModel: false,
      dataConfirmationRequired: false,
    });
  });

  it('needs a signed-in caller (401)', async () => {
    expect((await server(ON_DEV).inject({ url: '/platform-info' })).statusCode).toBe(401);
  });

  it('needs a platform role (403)', async () => {
    const response = await server(ON_DEV).inject({ url: '/platform-info', headers: NO_ROLE });

    expect(response.statusCode).toBe(403);
  });
});
