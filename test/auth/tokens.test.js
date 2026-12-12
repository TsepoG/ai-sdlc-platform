// @ts-check
import { describe, expect, it } from 'vitest';
import { hashToken, newToken } from '../../src/auth/index.js';

describe('tokens', () => {
  it('makes 256-bit base64url tokens that differ every time', () => {
    const first = newToken();

    expect(Buffer.from(first, 'base64url')).toHaveLength(32);
    expect(newToken()).not.toBe(first);
  });

  it('stores a token as its hex SHA-256, never the token itself', () => {
    const token = newToken();

    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(token)).not.toContain(token);
    expect(hashToken(token)).toBe(hashToken(token));
  });
});
