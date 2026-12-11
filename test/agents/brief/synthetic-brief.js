// @ts-check
// A synthetic, schema-valid Brief. No real company data.

/** @import { BriefOutput } from '../../../src/agents/brief/schema.js' */

/**
 * A complete Brief that passes every rubric check.
 * @returns {BriefOutput} The Brief.
 */
export function syntheticBrief() {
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
