// @ts-check
import { afterEach, describe, expect, it } from 'vitest';
import { ValidationError } from '../../src/errors/index.js';
import { AUTHOR, createHarness } from './harness.js';

/** @type {import('./harness.js').Harness | undefined} */
let harness;

afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

/** A synthetic request, written for this test. */
const REQUEST = {
  title: 'Synthetic: renew library cards online',
  request: 'Members renew online.',
};

/**
 * The data recorded on the `initiative.created` audit event.
 * @param {import('./harness.js').Harness} h Harness.
 * @returns {Promise<Record<string, unknown>>} Its data.
 */
async function createdEventData(h) {
  const { rows } = await h.db.pool.query(
    `SELECT data FROM audit_events WHERE action = 'initiative.created'`,
  );
  return rows[0].data;
}

describe('createInitiative data confirmation', () => {
  const required = { dataClass: /** @type {const} */ ('synthetic'), confirmationRequired: true };

  it('refuses a request without the confirmation when it is required', async () => {
    harness = await createHarness({ dataPolicy: required });

    await expect(harness.service.createInitiative(REQUEST, AUTHOR)).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(await harness.count('audit_events')).toBe(0);
  });

  it('refuses dataConfirmed false when the confirmation is required', async () => {
    harness = await createHarness({ dataPolicy: required });

    await expect(
      harness.service.createInitiative({ ...REQUEST, dataConfirmed: false }, AUTHOR),
    ).rejects.toThrow(/no client, company or personal data/);
  });

  it('creates a confirmed request and records the data class and the confirmation', async () => {
    harness = await createHarness({ dataPolicy: required });

    await harness.service.createInitiative({ ...REQUEST, dataConfirmed: true }, AUTHOR);

    expect(await createdEventData(harness)).toMatchObject({
      dataClass: 'synthetic',
      dataConfirmed: true,
    });
  });

  it('needs no confirmation by default, and records that none was given', async () => {
    harness = await createHarness();

    await harness.service.createInitiative(REQUEST, AUTHOR);

    expect(await createdEventData(harness)).toMatchObject({
      dataClass: 'synthetic',
      dataConfirmed: false,
    });
  });
});
