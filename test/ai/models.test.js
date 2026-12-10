// @ts-check
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RoutingError } from '../../src/errors/index.js';
import { findModel, parseModels } from '../../src/ai/index.js';

const CATALOGUE = `
vendor:
  model-a: { inputUsdPerMTok: 2, outputUsdPerMTok: 10, maxContextTokens: 1000 }
`;

describe('parseModels', () => {
  it('parses prices and context sizes by provider and model', () => {
    expect(parseModels(CATALOGUE)).toEqual({
      vendor: { 'model-a': { inputUsdPerMTok: 2, outputUsdPerMTok: 10, maxContextTokens: 1000 } },
    });
  });

  it('returns a frozen catalogue', () => {
    const catalogue = parseModels(CATALOGUE);

    expect(Object.isFrozen(catalogue)).toBe(true);
    expect(Object.isFrozen(catalogue.vendor)).toBe(true);
    expect(Object.isFrozen(catalogue.vendor['model-a'])).toBe(true);
  });

  it('throws RoutingError for malformed YAML', () => {
    expect(() => parseModels('vendor: [')).toThrow(RoutingError);
  });

  it.each([
    [
      'a negative price',
      'v:\n  m: { inputUsdPerMTok: -1, outputUsdPerMTok: 1, maxContextTokens: 1 }',
    ],
    ['a missing price', 'v:\n  m: { inputUsdPerMTok: 1, maxContextTokens: 1 }'],
    [
      'an unknown key',
      'v:\n  m: { inputUsdPerMTok: 1, outputUsdPerMTok: 1, maxContextTokens: 1, x: 1 }',
    ],
    ['a list', '- a'],
  ])('throws RoutingError naming the path for %s', (_name, text) => {
    expect(() => parseModels(text)).toThrow(/Invalid model catalogue/);
  });

  it('names the root when the whole document is the wrong shape', () => {
    expect(() => parseModels('just text')).toThrow(/\(root\)/);
  });

  it('parses the real config/models.yaml with the Brief model priced', async () => {
    const text = await readFile(join(import.meta.dirname, '../../config/models.yaml'), 'utf8');

    expect(findModel(parseModels(text), 'anthropic', 'claude-sonnet-5-5')).toEqual({
      inputUsdPerMTok: 2,
      outputUsdPerMTok: 10,
      maxContextTokens: 1_000_000,
    });
  });
});

describe('findModel', () => {
  const catalogue = parseModels(CATALOGUE);

  it('finds a listed model', () => {
    expect(findModel(catalogue, 'vendor', 'model-a')?.inputUsdPerMTok).toBe(2);
  });

  it.each([
    ['an unknown provider', 'other', 'model-a'],
    ['an unknown model', 'vendor', 'model-b'],
    ['an inherited property', 'vendor', 'constructor'],
    ['an inherited provider', 'toString', 'model-a'],
  ])('returns undefined for %s', (_name, provider, model) => {
    expect(findModel(catalogue, provider, model)).toBeUndefined();
  });
});
