// @ts-check
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { briefJsonSchema, briefOutputSchema } from '../../../src/agents/brief/index.js';
import { syntheticBrief } from './synthetic-brief.js';

const SCHEMA_FILE = join(
  import.meta.dirname,
  '../../../config/templates/brief/v1/output.schema.json',
);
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
  it('matches the template file exactly, so the file is what the model is sent', async () => {
    const file = JSON.parse(await readFile(SCHEMA_FILE, 'utf8'));

    expect(file).toEqual(briefJsonSchema());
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
