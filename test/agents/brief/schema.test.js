// @ts-check
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  briefJsonSchema,
  briefOutputSchema,
  briefOutputSchemaV1,
} from '../../../src/agents/brief/index.js';
import { syntheticBrief, syntheticBriefV1 } from './synthetic-brief.js';

const TEMPLATES = join(import.meta.dirname, '../../../config/templates');
/** Keywords the model API's structured outputs do not accept. */
const UNSUPPORTED = [
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'pattern',
];

/**
 * Every object node in a JSON Schema.
 * @param {unknown} node Schema node.
 * @returns {Record<string, unknown>[]} Object nodes.
 */
function nodes(node) {
  if (typeof node !== 'object' || node === null) {
    return [];
  }
  const values = Array.isArray(node) ? node : Object.values(node);
  return [
    ...(Array.isArray(node) ? [] : [/** @type {Record<string, unknown>} */ (node)]),
    ...values.flatMap(nodes),
  ];
}

describe('Brief output schema', () => {
  it.each(/** @type {const} */ (['brief/v1', 'brief/v2']))(
    'matches the %s template file exactly, so the file is what the model is sent',
    async (version) => {
      const file = JSON.parse(
        await readFile(join(TEMPLATES, version, 'output.schema.json'), 'utf8'),
      );

      expect(file).toEqual(briefJsonSchema(version));
    },
  );

  it('keeps v1 as it was: no statement or business rules, and a v2 Brief does not fit it', () => {
    expect(briefOutputSchemaV1.safeParse(syntheticBriefV1()).success).toBe(true);
    expect(briefOutputSchemaV1.safeParse(syntheticBrief()).success).toBe(false);
    expect(briefOutputSchema.safeParse(syntheticBriefV1()).success).toBe(false);
  });

  it('uses only what structured outputs accept: no length or count limits, no extra keys', () => {
    const all = nodes(briefJsonSchema());

    expect(all.filter((node) => UNSUPPORTED.some((key) => key in node))).toEqual([]);
    expect(
      all.filter((node) => node.type === 'object' && node.additionalProperties !== false),
    ).toEqual([]);
    expect('$schema' in briefJsonSchema()).toBe(false);
  });

  it('accepts a complete Brief and refuses extra keys or a wrong NFR category', () => {
    const brief = syntheticBrief();

    expect(briefOutputSchema.safeParse(brief).success).toBe(true);
    expect(briefOutputSchema.safeParse({ ...brief, extra: 1 }).success).toBe(false);
    expect(
      briefOutputSchema.safeParse({
        ...brief,
        nfrs: [{ ...brief.nfrs[0], category: 'speed' }],
      }).success,
    ).toBe(false);
  });
});
