// @ts-check
import { describe, expect, it, vi } from 'vitest';
import { loadLiveModelSettings } from '../../src/config/index.js';
import { ConfigError } from '../../src/errors/index.js';

const KEY = 'test-key-placeholder';

describe('loadLiveModelSettings', () => {
  it('reads the key and model', () => {
    expect(loadLiveModelSettings({ ANTHROPIC_API_KEY: KEY, BRIEF_MODEL: 'm' })).toEqual({
      apiKey: KEY,
      model: 'm',
    });
  });

  it('names every missing variable', () => {
    expect(() => loadLiveModelSettings({})).toThrow(/ANTHROPIC_API_KEY, BRIEF_MODEL/);
  });

  it('never echoes the key', () => {
    expect(() => loadLiveModelSettings({ ANTHROPIC_API_KEY: KEY })).toThrow(ConfigError);
    expect(() => loadLiveModelSettings({ ANTHROPIC_API_KEY: KEY })).not.toThrow(KEY);
  });

  it('reads the process environment when no source is given', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', KEY);
    vi.stubEnv('BRIEF_MODEL', 'm');
    try {
      expect(loadLiveModelSettings().model).toBe('m');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
