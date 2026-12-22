// @ts-check
// A synthetic, schema-valid Brief. No real company data.

/** @import { BriefOutputV1, BriefOutputV2, BriefOutputV3 } from '../../../src/agents/brief/schema.js' */

/**
 * A complete v3 Brief that passes every rubric check.
 * @returns {BriefOutputV3} The Brief.
 */
export function syntheticBrief() {
  return {
    ...syntheticBriefV2(),
    forRequirementsAnalysis: ['How long does the reminder stay on screen?'],
    readiness: { ready: true, blockingCount: 0, summary: 'The problem and scope are clear.' },
  };
}

/**
 * A complete v2 Brief: no list for requirements analysis and no readiness.
 * @returns {BriefOutputV2} The Brief.
 */
export function syntheticBriefV2() {
  const v1 = syntheticBriefV1();
  return {
    ...v1,
    featureHypothesis: {
      statement:
        'We believe a points reminder at checkout for regular shoppers will raise redemptions, measured by points redeemed per month.',
      ...v1.featureHypothesis,
    },
    businessRules: [{ rule: 'Points expire after 12 months', source: 'stated' }],
  };
}

/**
 * A complete v1 Brief: no hypothesis statement and no business rules.
 * @returns {BriefOutputV1} The Brief.
 */
export function syntheticBriefV1() {
  return {
    featureHypothesis: {
      problem: 'Shoppers at a fictional store forget to use their points.',
      users: ['Regular shoppers', 'Store staff'],
      proposedSolution: 'Remind shoppers of their points at checkout.',
      successMeasures: ['Points redeemed per month rises by 10%'],
    },
    userJourneys: [
      {
        title: 'Redeem points at checkout',
        actor: 'Regular shopper',
        steps: ['Scan items', 'See points balance', 'Choose to redeem'],
        source: 'stated',
      },
    ],
    nfrs: [
      { category: 'performance', requirement: 'Balance shows within 1 second', source: 'assumed' },
    ],
    epics: [
      {
        title: 'Points reminder',
        description: 'Show the balance at checkout.',
        why: 'Shoppers redeem more when reminded.',
        source: 'stated',
      },
    ],
    assumptions: ['Checkout can call the points service.'],
    openQuestions: [{ text: 'Which stores pilot first?', blocking: false }],
  };
}
