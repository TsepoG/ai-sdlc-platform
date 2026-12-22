// @ts-check
import { describe, expect, it } from 'vitest';
import { renderBrief } from '../../../src/agents/brief/index.js';
import { syntheticBrief, syntheticBriefV1, syntheticBriefV2 } from './synthetic-brief.js';

/**
 * Rendered content by output type.
 * @param {import('../../../src/agents/brief/schema.js').BriefOutput} brief Brief.
 * @returns {Record<string, string>} Markdown by type.
 */
function rendered(brief) {
  return Object.fromEntries(
    renderBrief(brief).map((artifact) => [artifact.type, artifact.content]),
  );
}

describe('renderBrief', () => {
  it('renders one Markdown artifact per Brief output, in stage order', () => {
    const artifacts = renderBrief(syntheticBrief());

    expect(artifacts.map((artifact) => [artifact.type, artifact.title, artifact.format])).toEqual([
      ['feature-hypothesis', 'Feature hypothesis', 'markdown'],
      ['user-journeys', 'User journeys', 'markdown'],
      ['nfrs', 'Non-functional requirements', 'markdown'],
      ['epics', 'Epics', 'markdown'],
    ]);
  });

  it('renders a v2 Brief with its hypothesis statement and business rules', () => {
    const brief = syntheticBriefV2();
    brief.businessRules.push({ rule: 'Staff cannot redeem for shoppers', source: 'assumed' });
    brief.businessRules.push({ rule: ' ', source: 'stated' });

    expect(rendered(brief)['feature-hypothesis']).toBe(
      [
        '# Feature hypothesis',
        '## Hypothesis\n\nWe believe a points reminder at checkout for regular shoppers will raise redemptions, measured by points redeemed per month.',
        '## Problem\n\nShoppers at a fictional store forget to use their points.',
        '## Users\n\n- Regular shoppers\n- Store staff',
        '## Proposed solution\n\nRemind shoppers of their points at checkout.',
        '## Success measures\n\n- Points redeemed per month rises by 10%',
        '## Business rules\n\n- Points expire after 12 months\n- Staff cannot redeem for shoppers _(assumed)_',
        '## Assumptions\n\n- Checkout can call the points service.\n',
      ].join('\n\n'),
    );
    const empty = { ...syntheticBrief(), businessRules: [] };
    empty.featureHypothesis.statement = '';
    expect(rendered(empty)['feature-hypothesis']).toContain('## Hypothesis\n\n_Not given._');
    expect(rendered(empty)['feature-hypothesis']).toContain('## Business rules\n\n_None._');
  });

  it('ends a v3 feature hypothesis with the list for requirements analysis, not readiness', () => {
    const brief = syntheticBrief();
    const text = rendered(brief)['feature-hypothesis'];

    expect(text).toMatch(/^# Feature hypothesis\n/);
    expect(
      text.endsWith(
        '## For requirements analysis\n\n- How long does the reminder stay on screen?\n',
      ),
    ).toBe(true);
    expect(text).not.toMatch(/ready|The problem and scope are clear/i);
    expect(rendered({ ...brief, forRequirementsAnalysis: [] })['feature-hypothesis']).toContain(
      '## For requirements analysis\n\n_None._',
    );
  });

  it('renders a v1 Brief exactly as before', () => {
    expect(rendered(syntheticBriefV1())).toEqual({
      'feature-hypothesis': [
        '# Feature hypothesis',
        '## Problem\n\nShoppers at a fictional store forget to use their points.',
        '## Users\n\n- Regular shoppers\n- Store staff',
        '## Proposed solution\n\nRemind shoppers of their points at checkout.',
        '## Success measures\n\n- Points redeemed per month rises by 10%',
        '## Assumptions\n\n- Checkout can call the points service.\n',
      ].join('\n\n'),
      'user-journeys': [
        '# User journeys',
        '## Redeem points at checkout\n\nActor: Regular shopper\n\n' +
          '1. Scan items\n2. See points balance\n3. Choose to redeem\n',
      ].join('\n\n'),
      nfrs: '# Non-functional requirements\n\n- **performance:** Balance shows within 1 second _(assumed)_\n',
      epics:
        '# Epics\n\n## 1. Points reminder\n\nShow the balance at checkout.\n\n' +
        '**Why:** Shoppers redeem more when reminded.\n',
    });
  });

  it('keeps each value on one line, so model text cannot add headings or list items', () => {
    const brief = syntheticBrief();
    brief.featureHypothesis.problem = 'Line one\n\n# Fake heading\n- fake item';

    expect(rendered(brief)['feature-hypothesis']).toContain(
      '## Problem\n\nLine one # Fake heading - fake item\n',
    );
  });

  it('shows placeholders for empty sections', () => {
    const brief = syntheticBrief();
    brief.featureHypothesis.problem = ' ';
    brief.featureHypothesis.proposedSolution = '';
    brief.featureHypothesis.users = [];
    brief.userJourneys = [{ ...brief.userJourneys[0], steps: [' '], source: 'assumed' }];
    brief.nfrs = [];
    brief.epics = [];

    const docs = rendered(brief);

    expect(docs['feature-hypothesis']).toContain('## Problem\n\n_Not given._');
    expect(docs['feature-hypothesis']).toContain('## Proposed solution\n\n_Not given._');
    expect(docs['feature-hypothesis']).toContain('## Users\n\n_None._');
    expect(docs['user-journeys']).toContain(
      'checkout _(assumed)_\n\nActor: Regular shopper\n\n_No steps._',
    );
    expect(docs.nfrs).toBe('# Non-functional requirements\n\n_None._\n');
    expect(docs.epics).toBe('# Epics\n\n_None._\n');
    expect(rendered({ ...brief, userJourneys: [] })['user-journeys']).toBe(
      '# User journeys\n\n_None._\n',
    );
  });
});
