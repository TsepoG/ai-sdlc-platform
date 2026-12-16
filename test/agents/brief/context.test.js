// @ts-check
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadOrganisationContext } from '../../../src/agents/brief/index.js';
import { ConfigError } from '../../../src/errors/index.js';

/** @type {string} */
let dir;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'context-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/**
 * Load a context file with this content.
 * @param {string} content YAML.
 * @returns {Promise<unknown>} The context.
 */
async function load(content) {
  const file = join(dir, 'context.yaml');
  await writeFile(file, content);
  return loadOrganisationContext(file);
}

describe('loadOrganisationContext', () => {
  it('loads the real config/context.yaml: South Africa, POPIA', async () => {
    const context = await loadOrganisationContext(
      join(import.meta.dirname, '../../../config/context.yaml'),
    );

    expect(context.region).toBe('South Africa');
    expect(context.regulations.join(' ')).toContain('POPIA');
    expect(Object.isFrozen(context)).toBe(true);
  });

  it.each([
    ['a missing region', 'organisation:\n  regulations: []\n', /is invalid/],
    [
      'an unknown key',
      'organisation:\n  region: X\n  regulations: []\n  clients: [Y]\n',
      /is invalid/,
    ],
    ['bad YAML', 'organisation: [', /cannot be read/],
  ])('refuses %s', async (_name, content, message) => {
    const loading = load(content);

    await expect(loading).rejects.toBeInstanceOf(ConfigError);
    await expect(loading).rejects.toThrow(message);
  });

  it('refuses a missing file', async () => {
    await expect(loadOrganisationContext(join(dir, 'none.yaml'))).rejects.toThrow(/cannot be read/);
  });
});
