// @ts-check
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, NotAuthorisedError } from '../../src/errors/index.js';
import { assertCan, can, parsePermissions, PERMISSION_ACTIONS } from '../../src/workflow/index.js';

const STAGE_KEYS = ['brief', 'ux-design'];
const REAL_FILE = join(import.meta.dirname, '../../config/permissions.yaml');

/**
 * A matrix document where every action allows `product-owner`, with overrides.
 * @param {Record<string, unknown>} [overrides] Actions to replace.
 * @returns {string} YAML text (JSON is valid YAML).
 */
function matrixText(overrides = {}) {
  const actions = Object.fromEntries(
    PERMISSION_ACTIONS.map((action) => [action, [{ role: 'product-owner' }]]),
  );
  return JSON.stringify({ version: 1, actions: { ...actions, ...overrides } });
}

describe('parsePermissions', () => {
  it('reads the real matrix', async () => {
    const matrix = parsePermissions(await readFile(REAL_FILE, 'utf8'), STAGE_KEYS);

    expect(Object.keys(matrix)).toEqual(PERMISSION_ACTIONS);
    expect(Object.isFrozen(matrix)).toBe(true);
    expect(Object.isFrozen(matrix['version.save'])).toBe(true);
  });

  it.each([
    ['text that is not YAML', 'actions: [unclosed', /not valid YAML/],
    ['a missing action', JSON.stringify({ version: 1, actions: {} }), /actions\.read/],
    ['an unknown action', matrixText({ 'gate.decide': [{ role: 'x' }] }), /gate\.decide/],
    ['an action with no entries', matrixText({ read: [] }), /actions\.read/],
    ['a role that is not a role name', matrixText({ read: [{ role: 'Product Owner' }] }), /role/],
    ['an empty condition', matrixText({ read: [{ role: 'requester', when: {} }] }), /creator/],
    [
      'a creator condition that is not true',
      matrixText({ read: [{ role: 'requester', when: { creator: false } }] }),
      /creator/,
    ],
    ['another version', JSON.stringify({ version: 2, actions: {} }), /version/],
  ])('refuses %s', (_name, text, message) => {
    expect(() => parsePermissions(text, STAGE_KEYS)).toThrow(message);
    expect(() => parsePermissions(text, STAGE_KEYS)).toThrow(ConfigError);
  });

  it('refuses a stage condition naming a stage that is not configured', () => {
    const text = matrixText({
      'version.save': [{ role: 'requester', when: { stages: ['brief', 'launch'] } }],
    });

    expect(() => parsePermissions(text, STAGE_KEYS)).toThrow(
      'Permission matrix names unknown stages: version.save: launch',
    );
  });
});

describe('can', () => {
  const matrix = parsePermissions(
    matrixText({
      'version.save': [
        { role: 'contributor' },
        { role: 'requester', when: { creator: true, stages: ['brief'] } },
      ],
      'question.answer': [{ role: 'requester', when: { stages: ['brief'] } }],
      'comment.add': [{ role: 'requester', when: { creator: true } }],
    }),
    STAGE_KEYS,
  );

  it('allows a role with an unconditional entry, wherever the target is', () => {
    expect(can(matrix, 'version.save', ['contributor'])).toBe(true);
    expect(can(matrix, 'version.save', ['contributor'], { stage: 'ux-design' })).toBe(true);
  });

  it('refuses a role with no entry, and someone with no roles', () => {
    expect(can(matrix, 'version.save', ['auditor'])).toBe(false);
    expect(can(matrix, 'read', [])).toBe(false);
  });

  it.each([
    [{ creator: true, stage: 'brief' }, true],
    [{ creator: false, stage: 'brief' }, false],
    [{ creator: true, stage: 'ux-design' }, false],
    [{ creator: true }, false],
    [{}, false],
  ])('applies every condition of a conditional entry: %o → %s', (context, allowed) => {
    expect(can(matrix, 'version.save', ['requester'], context)).toBe(allowed);
  });

  it('applies a stage condition on its own', () => {
    expect(can(matrix, 'question.answer', ['requester'], { stage: 'brief' })).toBe(true);
    expect(can(matrix, 'question.answer', ['requester'], { stage: 'ux-design' })).toBe(false);
  });

  it('applies a creator condition on its own', () => {
    expect(can(matrix, 'comment.add', ['requester'], { creator: true, stage: 'ux-design' })).toBe(
      true,
    );
    expect(can(matrix, 'comment.add', ['requester'], { creator: false })).toBe(false);
  });

  it('assertCan throws a 403 that names the action, and passes when allowed', () => {
    expect(() => assertCan(matrix, 'version.save', ['auditor'])).toThrow(NotAuthorisedError);
    expect(() => assertCan(matrix, 'version.save', ['auditor'])).toThrow(
      'Your roles do not allow you to save a version here',
    );
    expect(() => assertCan(matrix, 'version.save', ['contributor'])).not.toThrow();
  });
});
