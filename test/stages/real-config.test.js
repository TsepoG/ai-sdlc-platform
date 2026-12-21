// @ts-check
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadStages } from '../../src/stages/index.js';

const STAGES_DIR = join(import.meta.dirname, '../../config/stages');

/**
 * The required inputs of one stage as `fromStage:type` strings.
 * @param {ReadonlyArray<Readonly<import('../../src/stages/index.js').StageDefinition>>} stages Loaded stages.
 * @param {string} key Stage key.
 * @returns {string[]} Inputs in file order.
 */
function inputsOf(stages, key) {
  const stage = stages.find((each) => each.key === key);
  return (stage?.requiredInputs ?? []).map((input) => `${input.fromStage}:${input.type}`);
}

describe('config/stages', () => {
  it('loads all eight stages in order brief to test', async () => {
    const stages = await loadStages(STAGES_DIR);

    expect(stages.map((stage) => stage.key)).toEqual([
      'brief',
      'requirements-analysis',
      'ux-design',
      'tech-design',
      'work-breakdown',
      'build',
      'deploy',
      'test',
    ]);
    expect(stages.map((stage) => stage.order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('enables only the brief stage', async () => {
    const stages = await loadStages(STAGES_DIR);

    expect(stages.filter((stage) => stage.enabled).map((stage) => stage.key)).toEqual(['brief']);
  });

  it.each([
    ['brief', []],
    ['requirements-analysis', ['brief']],
    ['ux-design', ['brief', 'requirements-analysis']],
    ['tech-design', ['brief', 'requirements-analysis', 'ux-design']],
    ['work-breakdown', ['requirements-analysis', 'tech-design']],
    ['build', ['work-breakdown']],
    ['deploy', ['build']],
    ['test', ['build', 'work-breakdown']],
  ])('gives %s the rework targets %j', async (key, targets) => {
    const stages = await loadStages(STAGES_DIR);

    expect(stages.find((stage) => stage.key === key)?.reworkTargets).toEqual(targets);
  });

  it.each([
    ['brief', ['draft-brief', 'epic-approval']],
    ['requirements-analysis', ['draft', 'requirements-approval']],
    ['ux-design', ['draft-designs', 'validate-epic']],
    ['tech-design', ['draft-design', 'design-review', 'tdf-approval']],
    ['work-breakdown', ['draft-stories', 'refinement']],
    ['build', ['code-and-test', 'pr-review', 'deploy-dev', 'dev-tests', 'dev-verified']],
    ['deploy', ['draft-release-plan', 'release-approval']],
    [
      'test',
      [
        'deploy-sit',
        'sit-testing',
        'sit-signoff',
        'deploy-uat',
        'uat-testing',
        'uat-signoff',
        'deploy-preprod',
        'preprod-checks',
        'preprod-signoff',
      ],
    ],
  ])('gives %s the steps %j in order', async (key, steps) => {
    const stages = await loadStages(STAGES_DIR);

    expect(stages.find((stage) => stage.key === key)?.steps.map((step) => step.key)).toEqual(steps);
  });

  it('defines requirements analysis: Brief inputs, nine outputs, a product-owner gate', async () => {
    const stages = await loadStages(STAGES_DIR);
    const stage = stages.find((each) => each.key === 'requirements-analysis');

    expect(inputsOf(stages, 'requirements-analysis')).toEqual([
      'brief:feature-hypothesis',
      'brief:user-journeys',
      'brief:nfrs',
      'brief:epics',
    ]);
    expect(stage?.outputs).toEqual([
      'scope-and-assumptions',
      'stakeholders-and-roles',
      'business-rules',
      'functional-requirements',
      'non-functional-requirements',
      'data-requirements',
      'integrations-and-dependencies',
      'traceability-matrix',
      'decisions-log',
    ]);
    expect(stage?.agent).toBe('requirements-analysis-agent');
    expect(stage?.steps).toEqual([
      expect.objectContaining({ key: 'draft', type: 'work', agentDrafts: true }),
      expect.objectContaining({
        key: 'requirements-approval',
        type: 'gate',
        approverRole: 'product-owner',
        slaHours: 48,
      }),
    ]);
  });

  it.each([
    [
      'ux-design',
      [
        'brief:epics',
        'brief:user-journeys',
        'requirements-analysis:functional-requirements',
        'requirements-analysis:non-functional-requirements',
      ],
    ],
    [
      'tech-design',
      [
        'ux-design:validated-epic',
        'ux-design:figma-designs',
        'requirements-analysis:functional-requirements',
        'requirements-analysis:non-functional-requirements',
      ],
    ],
    [
      'work-breakdown',
      [
        'tech-design:e2e-tech-design',
        'ux-design:validated-epic',
        'requirements-analysis:functional-requirements',
        'requirements-analysis:traceability-matrix',
      ],
    ],
  ])('gives %s the required inputs %j', async (key, inputs) => {
    const stages = await loadStages(STAGES_DIR);

    expect(inputsOf(stages, key)).toEqual(inputs);
  });
});
