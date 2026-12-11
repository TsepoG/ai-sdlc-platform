// @ts-check
import { describe, expect, it } from 'vitest';
import { assertModelAllowed } from '../../src/agents/index.js';
import { AgentRunError } from '../../src/errors/index.js';

describe('assertModelAllowed', () => {
  it('always allows the stub', () => {
    expect(() => assertModelAllowed('stub', { allowExternal: false })).not.toThrow();
  });

  it('refuses any other provider while external models are off, without retrying', () => {
    expect(() => assertModelAllowed('anthropic', { allowExternal: false })).toThrow(
      expect.objectContaining({ reason: 'external_model_not_allowed', retryable: false }),
    );
    expect(() => assertModelAllowed('anthropic', { allowExternal: false })).toThrow(AgentRunError);
  });

  it('allows an external provider when external models are on', () => {
    expect(() => assertModelAllowed('anthropic', { allowExternal: true })).not.toThrow();
  });
});
