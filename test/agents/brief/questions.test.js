// @ts-check
import { describe, expect, it } from 'vitest';
import { applyQuestionRules } from '../../../src/agents/brief/index.js';
import { syntheticBrief, syntheticBriefV1, syntheticBriefV2 } from './synthetic-brief.js';

/** @import { UnansweredQuestion } from '../../../src/ai/index.js' */
/** @import { BriefOutputV3 } from '../../../src/agents/brief/schema.js' */

/**
 * Numbered questions.
 * @param {string} name Name.
 * @param {number} count How many.
 * @param {boolean} blocking Whether they block.
 * @returns {BriefOutputV3['openQuestions']} Questions.
 */
function questions(name, count, blocking) {
  return Array.from({ length: count }, (_, i) => ({ text: `${name} ${i + 1}?`, blocking }));
}

/**
 * Apply the rules to a Brief with these questions.
 * @param {Partial<BriefOutputV3>} changes Changes to the synthetic Brief.
 * @param {UnansweredQuestion[]} [unanswered] Questions from earlier drafts.
 * @returns {BriefOutputV3} The result.
 */
function applied(changes, unanswered = []) {
  const brief = { ...syntheticBrief(), forRequirementsAnalysis: [], ...changes };
  return /** @type {BriefOutputV3} */ (applyQuestionRules(brief, unanswered));
}

describe('applyQuestionRules', () => {
  it('never caps blocking questions, and lists them first', () => {
    const blocking = questions('Blocking', 12, true);

    const brief = applied({ openQuestions: [...questions('Minor', 5, false), ...blocking] });

    expect(brief.openQuestions).toEqual([...blocking, ...questions('Minor', 5, false)]);
    expect(brief.forRequirementsAnalysis).toEqual([]);
  });

  it('moves the sixth and later non-blocking questions to requirements analysis, in order', () => {
    const brief = applied({
      openQuestions: [...questions('Minor', 8, false), ...questions('Blocking', 1, true)],
      forRequirementsAnalysis: ['Detail?'],
    });

    expect(brief.openQuestions).toEqual([
      ...questions('Blocking', 1, true),
      ...questions('Minor', 5, false),
    ]);
    expect(brief.forRequirementsAnalysis).toEqual(['Minor 6?', 'Minor 7?', 'Minor 8?', 'Detail?']);
  });

  it('is not ready while any question blocks, whatever the model said', () => {
    const readiness = { ready: true, blockingCount: 0, summary: ' All clear. ' };

    expect(applied({ readiness, openQuestions: questions('Blocking', 2, true) }).readiness).toEqual(
      { ready: false, blockingCount: 2, summary: 'All clear.' },
    );
  });

  it('is ready when none blocks, whatever the model said', () => {
    const readiness = { ready: false, blockingCount: 3, summary: 'x' };

    expect(applied({ readiness, openQuestions: questions('Minor', 7, false) }).readiness).toEqual({
      ready: true,
      blockingCount: 0,
      summary: 'x',
    });
  });

  it('keeps an earlier blocking question blocking, even if the draft weakens or drops it', () => {
    const unanswered = ['Dropped?', 'Weakened?', 'Deferred?'].map((question) => ({
      question,
      blocking: true,
      deferred: false,
    }));

    const brief = applied(
      {
        openQuestions: [{ text: 'weakened?', blocking: false }],
        forRequirementsAnalysis: ['Deferred?', 'Detail?'],
      },
      unanswered,
    );

    expect(brief.openQuestions).toEqual([{ text: 'weakened?', blocking: true }]);
    expect(brief.forRequirementsAnalysis).toEqual(['Detail?']);
    expect(brief.readiness).toMatchObject({ ready: false, blockingCount: 3 });
  });

  it('drops blanks and repeats, keeping the strongest form', () => {
    const brief = applied({
      openQuestions: [
        { text: 'Who?', blocking: false },
        { text: ' who? ', blocking: true },
        { text: ' ', blocking: true },
      ],
      forRequirementsAnalysis: ['WHO?', '', 'When?', 'when?'],
    });

    expect(brief.openQuestions).toEqual([{ text: 'who?', blocking: true }]);
    expect(brief.forRequirementsAnalysis).toEqual(['When?']);
    expect(brief.readiness.blockingCount).toBe(1);
  });

  it('leaves Briefs of earlier templates as they are', () => {
    for (const brief of [syntheticBriefV1(), syntheticBriefV2()]) {
      expect(applyQuestionRules(brief, [])).toBe(brief);
    }
  });
});
