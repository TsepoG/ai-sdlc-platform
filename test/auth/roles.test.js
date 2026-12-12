// @ts-check
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROLE_GROUP_MAP,
  identityFromClaims,
  PLATFORM_ROLES,
  rolesForGroups,
} from '../../src/auth/index.js';
import { UnauthenticatedError } from '../../src/errors/index.js';

describe('rolesForGroups', () => {
  it('maps each of the five role groups to its role by default', () => {
    expect(rolesForGroups([...PLATFORM_ROLES], DEFAULT_ROLE_GROUP_MAP)).toEqual(
      [...PLATFORM_ROLES].sort(),
    );
  });

  it('ignores groups without a mapping and removes duplicates', () => {
    const map = { Owners: 'product-owner', 'Owners (EU)': 'product-owner' };

    expect(rolesForGroups(['Owners', 'Owners (EU)', 'Everyone'], map)).toEqual(['product-owner']);
  });

  it('gives no role when the claim is missing or not a list', () => {
    expect(rolesForGroups(undefined, DEFAULT_ROLE_GROUP_MAP)).toEqual([]);
    expect(rolesForGroups('product-owner', DEFAULT_ROLE_GROUP_MAP)).toEqual([]);
  });

  it('never maps inherited object keys', () => {
    expect(rolesForGroups(['toString', 'constructor'], DEFAULT_ROLE_GROUP_MAP)).toEqual([]);
  });
});

describe('identityFromClaims', () => {
  const mapping = { groupsClaim: 'groups', roleGroupMap: DEFAULT_ROLE_GROUP_MAP };

  it('reads subject, email, name and roles', () => {
    expect(
      identityFromClaims(
        { sub: 's-1', email: 'a@example.com', name: 'A Person', groups: ['auditor'] },
        mapping,
      ),
    ).toEqual({
      profile: { subject: 's-1', email: 'a@example.com', displayName: 'A Person' },
      roles: ['auditor'],
    });
  });

  it('shows the email when there is no name', () => {
    expect(identityFromClaims({ sub: 's-1', email: 'a@example.com' }, mapping).profile).toEqual({
      subject: 's-1',
      email: 'a@example.com',
      displayName: 'a@example.com',
    });
  });

  it('refuses claims without a valid email', () => {
    expect(() => identityFromClaims({ sub: 's-1', email: 'nope' }, mapping)).toThrow(
      UnauthenticatedError,
    );
  });
});
