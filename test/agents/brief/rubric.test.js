// @ts-check
import { describe, expect, it } from 'vitest';
import { BRIEF_CHECK_IDS, checkBrief } from '../../../src/agents/brief/index.js';
import { syntheticBrief, syntheticBriefV1 } from './synthetic-brief.js';

/** @import { BriefOutput } from '../../../src/agents/brief/schema.js' */

const RUBRIC = BRIEF_CHECK_IDS.map((id) => ({ id, description: `check ${id}` }));

/**
 * Failed checks of a Brief, by ID, with their detail.
 * @param {BriefOutput} brief Brief.
 * @returns {Record<string, string | undefined>} Failures.
 */
function failures(brief) {
  return Object.fromEntries(
    checkBrief(brief, RUBRIC)
      .filter((check) => !check.passed)
      .map((check) => [check.id, check.detail]),
  );
}

describe('checkBrief', () => {
  it('passes a complete Brief, keeping the rubric order and descriptions', () => {
    const checks = checkBrief(syntheticBrief(), RUBRIC);

    expect(checks.map((check) => [check.id, check.description, check.passed])).toEqual(
      BRIEF_CHECK_IDS.map((id) => [id, `check ${id}`, true]),
    );
  });

  it.each([
    ['a complete statement', 'We believe X for shoppers will Y, measured by Z.', true],
    ['parts out of order', 'Measured by Z, we believe X for shoppers will Y.', false],
    ['no measure', 'We believe X for shoppers will Y.', false],
    ['an empty statement', '', false],
  ])('checks the hypothesis is testable: %s', (_name, statement, passed) => {
    const brief = syntheticBrief();
    brief.featureHypothesis.statement = statement;

    expect('hypothesis-testable' in failures(brief)).toBe(!passed);
  });

  it('fails the hypothesis check for a v1 Brief, and counts assumed business rules', () => {
    const v1 = syntheticBriefV1();
    expect(failures(v1)['hypothesis-testable']).toBe(
      'no "We believe … for … will … measured by …" statement',
    );
    const brief = { ...syntheticBrief(), assumptions: [], nfrs: [] };
    brief.businessRules = [{ rule: 'Points expire', source: 'assumed' }];
    expect(failures(brief)['assumptions-listed']).toBe(
      '1 items marked assumed, no assumptions listed',
    );
  });

  it('caps non-blocking questions at five, and never blocking ones', () => {
    const ask = (/** @type {number} */ count, /** @type {boolean} */ blocking) =>
      Array.from({ length: count }, (_, i) => ({ text: `${blocking} ${i}?`, blocking }));
    const brief = syntheticBrief();
    brief.readiness = { ...brief.readiness, ready: false, blockingCount: 9 };

    brief.openQuestions = [...ask(9, true), ...ask(5, false)];
    expect(failures(brief)).toEqual({});
    brief.openQuestions = [...ask(9, true), ...ask(6, false)];
    expect(failures(brief)).toEqual({ 'non-blocking-cap': '6 non-blocking questions' });
  });

  it('flags a question in both lists', () => {
    const brief = syntheticBrief();
    brief.forRequirementsAnalysis = ['which stores  PILOT first?'];

    expect(failures(brief)).toEqual({ 'questions-separate': '1 in both lists' });
  });

  it.each([
    ['ready although a question blocks', true, 1],
    ['not ready although none blocks', false, 0],
    ['counting fewer than are listed', true, 0],
  ])('flags a readiness that is %s', (_name, ready, blockingCount) => {
    const brief = syntheticBrief();
    brief.openQuestions =
      ready && blockingCount === 0 ? [{ text: 'Who is it for?', blocking: true }] : [];
    brief.readiness = { ...brief.readiness, ready, blockingCount };

    expect(failures(brief)).toHaveProperty('readiness-matches');
  });

  it('names empty sections, never their content', () => {
    const brief = syntheticBrief();
    brief.featureHypothesis.problem = '  ';
    brief.featureHypothesis.users = [''];
    brief.epics = [];

    expect(failures(brief)['sections-present']).toBe('empty: problem, users, epics');
  });

  it.each([
    [
      'proposed solution',
      (/** @type {BriefOutput} */ b) => (b.featureHypothesis.proposedSolution = ''),
    ],
    ['user journeys', (/** @type {BriefOutput} */ b) => (b.userJourneys = [])],
    ['NFRs', (/** @type {BriefOutput} */ b) => (b.nfrs = [])],
  ])('reports an empty %s section', (name, empty) => {
    const brief = syntheticBrief();
    empty(brief);

    expect(failures(brief)['sections-present']).toBe(`empty: ${name}`);
  });

  it('needs at least one success measure', () => {
    const brief = syntheticBrief();
    brief.featureHypothesis.successMeasures = [' '];

    expect(failures(brief)).toHaveProperty('success-measure');
  });

  it.each([
    [0, false],
    [1, true],
    [12, true],
    [13, false],
  ])('with %i epics the epic count check passes: %s', (count, passes) => {
    const brief = syntheticBrief();
    brief.epics = Array.from({ length: count }, () => brief.epics[0] ?? syntheticBrief().epics[0]);

    const check = checkBrief(brief, [{ id: 'epic-count', description: 'count' }])[0];

    expect(check).toMatchObject({ passed: passes, detail: `${count} epics` });
  });

  it('flags NFRs without a known category or a requirement', () => {
    const brief = syntheticBrief();
    brief.nfrs = [
      {
        // An unknown category can reach the check from an unconstrained provider.
        category: /** @type {BriefOutput['nfrs'][number]['category']} */ (
          /** @type {unknown} */ ('speed')
        ),
        requirement: 'Fast',
        source: 'stated',
      },
      { category: 'security', requirement: ' ', source: 'stated' },
    ];

    expect(failures(brief)['nfr-category']).toBe('2 NFRs without a category or requirement');
  });

  it('needs listed assumptions when anything is marked assumed', () => {
    const brief = syntheticBrief();
    brief.assumptions = [];

    expect(failures(brief)['assumptions-listed']).toBe(
      '1 items marked assumed, no assumptions listed',
    );

    brief.nfrs[0].source = 'stated';
    expect(failures(brief)).not.toHaveProperty('assumptions-listed');
  });
});
