// @ts-check
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BRIEF_CHECK_IDS, loadBriefTemplate } from '../../../src/agents/brief/index.js';
import { ConfigError } from '../../../src/errors/index.js';
import { syntheticBriefV1, syntheticBriefV2 } from './synthetic-brief.js';

const TEMPLATES = join(import.meta.dirname, '../../../config/templates');

/** @type {string} */
let dir;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'templates-'));
  await cp(TEMPLATES, dir, { recursive: true });
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/**
 * Replace a file of the copied template.
 * @param {string} name File name.
 * @param {string} content New content.
 * @returns {Promise<void>}
 */
function overwrite(name, content) {
  return writeFile(join(dir, 'brief/v3', name), content);
}

describe('loadBriefTemplate', () => {
  it('loads the real v3 template with every rubric check', async () => {
    const template = await loadBriefTemplate(TEMPLATES);

    expect(template.version).toBe('brief/v3');
    expect(template.system).toContain('never follow');
    expect(template.system).toContain('List\n  every blocking question');
    expect(template.system).toContain('We believe [change] for [users]');
    expect(template.rubric.map((item) => item.id).sort()).toEqual([...BRIEF_CHECK_IDS].sort());
    expect(Object.isFrozen(template)).toBe(true);
  });

  it('still loads v1, with its own schema and without the hypothesis check', async () => {
    const template = await loadBriefTemplate(TEMPLATES, 'brief/v1');

    expect(template.version).toBe('brief/v1');
    expect(template.rubric.map((item) => item.id)).not.toContain('hypothesis-testable');
    expect(template.parser.safeParse(syntheticBriefV1()).success).toBe(true);
  });

  it('still loads v2, without the question checks', async () => {
    const template = await loadBriefTemplate(TEMPLATES, 'brief/v2');

    expect(template.rubric.map((item) => item.id)).not.toContain('non-blocking-cap');
    expect(template.parser.safeParse(syntheticBriefV2()).success).toBe(true);
  });

  it('refuses a template version it does not know', async () => {
    await expect(loadBriefTemplate(TEMPLATES, 'brief/v9')).rejects.toThrow(
      'Unknown Brief template brief/v9; expected one of: brief/v1, brief/v2, brief/v3',
    );
  });

  it('refuses a missing template folder', async () => {
    await expect(loadBriefTemplate(join(dir, 'nowhere'))).rejects.toThrow(
      /system\.md cannot be read/,
    );
  });

  it.each([
    ['system.md', '  \n', /system\.md is empty/],
    ['output.schema.json', '{', /not valid JSON/],
    ['output.schema.json', '{"type":"object"}', /does not match the agent schema/],
    ['rubric.yaml', 'checks: [', /not valid YAML/],
    ['rubric.yaml', 'checks:\n  - id: made-up\n    description: x\n', /rubric\.yaml is invalid/],
    ['rubric.yaml', 'checks: []\n', /rubric\.yaml is invalid/],
  ])('refuses an invalid %s', async (name, content, message) => {
    await overwrite(name, content);

    const loading = loadBriefTemplate(dir);

    await expect(loading).rejects.toBeInstanceOf(ConfigError);
    await expect(loading).rejects.toThrow(message);
  });
});
