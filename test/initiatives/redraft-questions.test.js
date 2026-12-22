// @ts-check
import { describe, expect, it } from 'vitest';
import { planQuestions } from '../../src/initiatives/redraft-questions.js';

/** @import { ExistingQuestion } from '../../src/initiatives/redraft-questions.js' */

/**
 * An existing question: by default open, non-blocking and raised by the agent.
 * @param {Partial<ExistingQuestion>} [changes] Changes.
 * @returns {ExistingQuestion} The question.
 */
function existing(changes = {}) {
  return {
    id: 'q-1',
    text: 'Who pays the fee?',
    blocking: false,
    status: 'open',
    byAgent: true,
    ...changes,
  };
}

const OPEN = { text: 'Who pays the fee?', blocking: false };
const BLOCKING = { ...OPEN, blocking: true };
const DEFERRED = { ...OPEN, deferred: true };
const NOTHING = { insert: [], keep: [], defer: [], supersede: [] };
const FIRST = { id: 'q-1', position: 1 };

describe('planQuestions', () => {
  it('adds every question of a first draft in order', () => {
    const plan = planQuestions([], [BLOCKING, { text: 'Which regions?', blocking: false }], true);

    expect(plan).toEqual({
      ...NOTHING,
      insert: [
        { ...BLOCKING, position: 1 },
        { text: 'Which regions?', blocking: false, position: 2 },
      ],
    });
  });

  it.each([
    [
      'keeps a repeat, whatever its case and spacing',
      {},
      { ...OPEN, text: ' who pays\nthe FEE? ' },
      { keep: [FIRST] },
    ],
    ['defers an open question', {}, DEFERRED, { defer: [FIRST] }],
    ['keeps a deferred question deferred', { status: 'deferred' }, DEFERRED, { keep: [FIRST] }],
    [
      'replaces a question that now blocks',
      {},
      BLOCKING,
      { supersede: ['q-1'], insert: [{ ...BLOCKING, position: 1 }] },
    ],
    [
      'replaces a deferred question asked again',
      { status: 'deferred' },
      OPEN,
      { supersede: ['q-1'], insert: [{ ...OPEN, position: 1 }] },
    ],
    ['never unblocks a blocking question', { blocking: true }, OPEN, { keep: [FIRST] }],
    ['never defers a blocking question', { blocking: true }, DEFERRED, { keep: [FIRST] }],
    ['never defers a question a person raised', { byAgent: false }, DEFERRED, { keep: [FIRST] }],
    [
      'leaves a person’s question when the same one now blocks',
      { byAgent: false },
      BLOCKING,
      { insert: [{ ...BLOCKING, position: 1 }] },
    ],
    [
      'does not ask again what was answered while it drafted',
      { status: 'answered' },
      BLOCKING,
      { keep: [FIRST] },
    ],
  ])('%s', (_name, changes, again, expected) => {
    const question = existing(/** @type {Partial<ExistingQuestion>} */ (changes));

    expect(planQuestions([question], [again], true)).toEqual({ ...NOTHING, ...expected });
  });

  it('supersedes only the agent’s own non-blocking questions when a draft drops them', () => {
    const questions = [
      existing({ id: 'open' }),
      existing({ id: 'deferred', status: 'deferred' }),
      existing({ id: 'blocking', blocking: true }),
      existing({ id: 'person', byAgent: false }),
      existing({ id: 'answered', status: 'answered' }),
    ];

    expect(planQuestions(questions, [], true).supersede).toEqual(['open', 'deferred']);
    expect(planQuestions(questions, [], false)).toEqual(NOTHING);
  });

  it('adds a question the draft asks twice once, in its strongest form', () => {
    expect(planQuestions([], [DEFERRED, OPEN, BLOCKING, OPEN], true).insert).toEqual([
      { ...BLOCKING, position: 3 },
    ]);
  });
});
