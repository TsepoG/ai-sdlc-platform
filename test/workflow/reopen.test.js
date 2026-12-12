// @ts-check
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { InvalidTransitionError } from '../../src/errors/index.js';
import { loadStages } from '../../src/stages/index.js';
import { reopenPlan, supersededOnApproval } from '../../src/workflow/index.js';

/** @type {import('../../src/stages/index.js').StageDefinition[]} */
let stages;

beforeAll(async () => {
  stages = [...(await loadStages(join(import.meta.dirname, '../../config/stages')))];
});

/**
 * A stage run.
 * @param {string} id ID.
 * @param {string} stageKey Stage.
 * @param {number} attempt Attempt.
 * @param {string} state State.
 * @returns {import('../../src/workflow/index.js').StageRunState} The run.
 */
const run = (id, stageKey, attempt, state) => ({ id, stageKey, attempt, state });

describe('reopenPlan', () => {
  it('reopens the latest approved attempt, with nothing downstream in the MVP', () => {
    const runs = [run('b1', 'brief', 1, 'approved')];

    expect(reopenPlan(stages, runs, 'b1')).toEqual({ stageKey: 'brief', upstreamChanged: [] });
  });

  it('flags every later active or approved run as upstream changed, and nothing earlier', () => {
    const runs = [
      run('b1', 'brief', 1, 'approved'),
      run('u1', 'ux-design', 1, 'approved'),
      run('u2', 'ux-design', 2, 'approved'),
      run('t1', 'tech-design', 1, 'active'),
      run('w1', 'work-breakdown', 1, 'superseded'),
    ];

    expect(reopenPlan(stages, runs, 'u2')).toEqual({
      stageKey: 'ux-design',
      upstreamChanged: ['t1'],
    });
  });

  it('flags later runs when reopening the first stage', () => {
    const runs = [
      run('b1', 'brief', 1, 'approved'),
      run('u1', 'ux-design', 1, 'approved'),
      run('t1', 'tech-design', 1, 'active'),
    ];

    expect(reopenPlan(stages, runs, 'b1').upstreamChanged).toEqual(['u1', 't1']);
  });

  it.each(['active', 'superseded', 'upstream_changed', 'cancelled'])(
    'refuses a run that is %s',
    (state) => {
      expect(() => reopenPlan(stages, [run('b1', 'brief', 1, state)], 'b1')).toThrow(
        InvalidTransitionError,
      );
    },
  );

  it('refuses an older attempt of a stage', () => {
    const runs = [run('b1', 'brief', 1, 'approved'), run('b2', 'brief', 2, 'approved')];

    expect(() => reopenPlan(stages, runs, 'b1')).toThrow(/latest attempt/);
  });

  it('refuses a run that is not part of the Initiative', () => {
    expect(() => reopenPlan(stages, [], 'b1')).toThrow(/not part of this Initiative/);
  });

  it('refuses a run of a stage the configuration lacks', () => {
    expect(() => reopenPlan(stages, [run('x1', 'nowhere', 1, 'approved')], 'x1')).toThrow(
      /no stage "nowhere"/,
    );
  });
});

describe('supersededOnApproval', () => {
  it('supersedes the later runs waiting on the stage just approved again', () => {
    const runs = [
      run('b1', 'brief', 1, 'approved'),
      run('b2', 'brief', 2, 'approved'),
      run('u1', 'ux-design', 1, 'upstream_changed'),
      run('t1', 'tech-design', 1, 'upstream_changed'),
      run('d1', 'deploy', 1, 'superseded'),
    ];

    expect(supersededOnApproval(stages, runs, 'brief')).toEqual(['u1', 't1']);
  });

  it('leaves runs before the approved stage alone', () => {
    const runs = [run('b1', 'brief', 1, 'upstream_changed'), run('u1', 'ux-design', 1, 'active')];

    expect(supersededOnApproval(stages, runs, 'ux-design')).toEqual([]);
  });
});
