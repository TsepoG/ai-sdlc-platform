// @ts-check
import { parse } from 'yaml';
import { z } from 'zod';
import { ConfigError, NotAuthorisedError } from '../errors/index.js';

/**
 * Workflow actions the permission matrix governs, with how a refusal describes each. Deciding a
 * gate is not one: it needs the gate's approver role from the stage configuration.
 */
const ACTION_DESCRIPTIONS = Object.freeze({
  read: 'read Initiatives',
  'initiative.create': 'create an Initiative',
  'version.save': 'save a version here',
  'package.submit': 'submit a package here',
  'agent.rerun': 're-run the stage agent',
  'question.answer': 'answer questions',
  'question.raise': 'raise questions',
  'comment.add': 'comment',
  'draft.rate': 'rate drafts',
  'trial.read': 'see the trial summary',
});

/** @typedef {keyof typeof ACTION_DESCRIPTIONS} PermissionAction */

/** Every action, in the order the matrix lists them. */
export const PERMISSION_ACTIONS = /** @type {PermissionAction[]} */ (
  Object.keys(ACTION_DESCRIPTIONS)
);

const ROLE_NAME = /^[a-z][a-z0-9-]*$/;

const entrySchema = z.strictObject({
  role: z.string().regex(ROLE_NAME, 'must be a lowercase role name'),
  when: z
    .strictObject({
      creator: z.literal(true).optional(),
      stages: z.array(z.string().min(1)).min(1).optional(),
    })
    .refine((when) => when.creator !== undefined || when.stages !== undefined, {
      message: 'needs creator or stages',
    })
    .optional(),
});

const permissionsSchema = z.strictObject({
  version: z.literal(1),
  actions: z.strictObject(
    Object.fromEntries(PERMISSION_ACTIONS.map((action) => [action, z.array(entrySchema).min(1)])),
  ),
});

/**
 * @typedef {object} PermissionEntry
 * @property {string} role Role the entry allows.
 * @property {{ creator?: true, stages?: string[] }} [when] Conditions that must also hold.
 */

/** @typedef {Readonly<Record<PermissionAction, ReadonlyArray<PermissionEntry>>>} PermissionMatrix */

/**
 * @typedef {object} PermissionContext
 * @property {boolean} [creator] Whether the person created the target's Initiative.
 * @property {string} [stage] Key of the stage the target belongs to.
 */

/**
 * Parse and check the permission matrix (`config/permissions.yaml`): every action must be listed,
 * and stage conditions may name only configured stages.
 * @param {string} text YAML text.
 * @param {ReadonlyArray<string>} stageKeys Keys of the configured stages.
 * @returns {PermissionMatrix} The matrix, frozen.
 * @throws {ConfigError} When the YAML or its contents are invalid.
 */
export function parsePermissions(text, stageKeys) {
  /** @type {unknown} */
  let document;
  try {
    document = parse(text);
  } catch (error) {
    throw new ConfigError('Permission matrix is not valid YAML', { cause: error });
  }
  const result = permissionsSchema.safeParse(document);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new ConfigError(`Invalid permission matrix: ${problems}`, { cause: result.error });
  }
  const matrix = /** @type {Record<PermissionAction, PermissionEntry[]>} */ (result.data.actions);
  const known = new Set(stageKeys);
  const unknown = Object.entries(matrix).flatMap(([action, entries]) =>
    entries.flatMap((entry) =>
      (entry.when?.stages ?? []).filter((key) => !known.has(key)).map((key) => `${action}: ${key}`),
    ),
  );
  if (unknown.length > 0) {
    throw new ConfigError(`Permission matrix names unknown stages: ${unknown.join(', ')}`);
  }
  return Object.freeze(
    /** @type {PermissionMatrix} */ (
      Object.fromEntries(
        Object.entries(matrix).map(([action, entries]) => [action, Object.freeze(entries)]),
      )
    ),
  );
}

/**
 * Whether one entry allows a person with these roles, in this context.
 * @param {PermissionEntry} entry Matrix entry.
 * @param {ReadonlyArray<string>} roles The person's roles.
 * @param {PermissionContext} context Facts about the target.
 * @returns {boolean} Whether the entry allows it.
 */
function entryAllows({ role, when }, roles, context) {
  if (!roles.includes(role)) {
    return false;
  }
  if (when?.creator === true && context.creator !== true) {
    return false;
  }
  return when?.stages === undefined || when.stages.includes(context.stage ?? '');
}

/**
 * Whether a person with these roles may take an action, in this context.
 * @param {PermissionMatrix} matrix Permission matrix.
 * @param {PermissionAction} action Action.
 * @param {ReadonlyArray<string>} roles The person's roles.
 * @param {PermissionContext} [context] Facts about the target; conditional entries need them.
 * @returns {boolean} Whether it is allowed.
 */
export function can(matrix, action, roles, context = {}) {
  return matrix[action].some((entry) => entryAllows(entry, roles, context));
}

/**
 * Throw unless a person with these roles may take an action, in this context.
 * @param {PermissionMatrix} matrix Permission matrix.
 * @param {PermissionAction} action Action.
 * @param {ReadonlyArray<string>} roles The person's roles.
 * @param {PermissionContext} [context] Facts about the target.
 * @returns {void}
 * @throws {NotAuthorisedError} When it is not allowed.
 */
export function assertCan(matrix, action, roles, context = {}) {
  if (!can(matrix, action, roles, context)) {
    throw new NotAuthorisedError(`Your roles do not allow you to ${ACTION_DESCRIPTIONS[action]}`);
  }
}
