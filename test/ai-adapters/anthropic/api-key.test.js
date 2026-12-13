// @ts-check
import { describe, expect, it } from 'vitest';
import { looksLikeAnthropicApiKey } from '../../../src/ai-adapters/anthropic/index.js';

describe('looksLikeAnthropicApiKey', () => {
  it('accepts a value with the shape of an Anthropic key', () => {
    expect(looksLikeAnthropicApiKey('sk-ant-api03-test_0000000000000000000000')).toBe(true);
  });

  it.each([
    ['missing', undefined],
    ['a generated placeholder', 'Zx8vQ2!generated-by-cloudformation'],
    ['the wrong prefix', 'sk-test-0000000000000000000000000'],
    ['too short', 'sk-ant-short'],
    ['with spaces', 'sk-ant-0000000000 0000000000000000'],
  ])('refuses a value that is %s', (_name, value) => {
    expect(looksLikeAnthropicApiKey(value)).toBe(false);
  });
});
