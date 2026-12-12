// @ts-check
import { z } from 'zod';
import { UnauthenticatedError } from '../errors/index.js';
import { rolesForGroups } from './roles.js';

const MAX_CLAIM = 255;

/** The claims the platform reads; the library has already validated the token itself. */
const identityClaims = z.object({
  sub: z.string().min(1).max(MAX_CLAIM),
  email: z.email().max(MAX_CLAIM),
  name: z.string().trim().min(1).max(MAX_CLAIM).optional(),
});

/**
 * Turn validated ID token claims into the person and their roles. Only the subject, email, name
 * and groups are read; nothing else is kept.
 * @param {Record<string, unknown>} claims ID token claims.
 * @param {{ groupsClaim: string, roleGroupMap: Readonly<Record<string, string>> }} mapping Which
 *   claim holds the groups, and how groups map to roles.
 * @returns {{ profile: import('./users.js').UserProfile, roles: string[] }} Person and roles.
 * @throws {UnauthenticatedError} When the token lacks a subject or a valid email.
 */
export function identityFromClaims(claims, { groupsClaim, roleGroupMap }) {
  const parsed = identityClaims.safeParse(claims);
  if (!parsed.success) {
    throw new UnauthenticatedError('The ID token lacks a subject or a valid email', {
      cause: parsed.error,
    });
  }
  const { sub, email, name } = parsed.data;
  return {
    profile: { subject: sub, email, displayName: name ?? email },
    roles: rolesForGroups(claims[groupsClaim], roleGroupMap),
  };
}
