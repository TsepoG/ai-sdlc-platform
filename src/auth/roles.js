// @ts-check

/** Platform roles; each has a group of the same name by default (ROLE_GROUP_MAP). */
export const PLATFORM_ROLES = /** @type {const} */ ([
  'requester',
  'contributor',
  'product-owner',
  'auditor',
  'platform-admin',
]);

/** Default group → role mapping: each role's group has the role's name. */
export const DEFAULT_ROLE_GROUP_MAP = Object.freeze(
  Object.fromEntries(PLATFORM_ROLES.map((role) => [role, role])),
);

/**
 * The platform roles a person's groups give them. Groups without a mapping give nothing; a
 * person whose groups map to no role has no access.
 * @param {unknown} groups The groups claim from the ID token (an array of names, when present).
 * @param {Readonly<Record<string, string>>} roleGroupMap Group name → role.
 * @returns {string[]} Roles, without duplicates, in a stable order.
 */
export function rolesForGroups(groups, roleGroupMap) {
  if (!Array.isArray(groups)) {
    return [];
  }
  const roles = groups
    .filter((group) => typeof group === 'string' && Object.hasOwn(roleGroupMap, group))
    .map((group) => roleGroupMap[group]);
  return [...new Set(roles)].sort((a, b) => a.localeCompare(b));
}
