// @ts-check
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  GateNotOpenError,
  InvalidTransitionError,
  NotAuthorisedError,
  NotFoundError,
  SeparationOfDutiesError,
  StalePackageError,
} from '../../src/errors/index.js';
import { activeRun, AUTHOR, createHarness, draftAndSubmit, REVIEWER } from './harness.js';

const PRODUCT_OWNER = ['product-owner'];
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';
/** @type {import('../../src/initiatives/index.js').Actor} */
const EARLY_EDITOR = { type: 'user', id: 'u-early-editor' };
/** @type {import('../../src/initiatives/index.js').Actor} */
const AGENT = { type: 'agent', id: 'product-brief-agent' };
/** @type {import('../../src/initiatives/index.js').Actor} */
const CONTRIBUTOR = { type: 'user', id: 'u-contributor' };

/** @type {import('./harness.js').Harness} */
let harness;
/** @type {string} */
let initiativeId;
/** @type {Awaited<ReturnType<typeof draftAndSubmit>>} */
let review;

beforeEach(async () => {
  harness = await createHarness();
  ({ id: initiativeId } = await harness.service.createInitiative(
    { title: 'Synthetic', request: 'A request.' },
    AUTHOR,
  ));
  review = await draftAndSubmit(harness, initiativeId, 'brief');
});

afterEach(async () => {
  await harness.close();
});

/**
 * Counts of the tables a refused decision must not touch.
 * @returns {Promise<number[]>} Decisions and audit events.
 */
async function writes() {
  return [await harness.count('decisions'), await harness.count('audit_events')];
}

/**
 * Decide the open review gate.
 * @param {Partial<import('../../src/initiatives/index.js').DecideInput>} input Overrides.
 * @param {import('../../src/initiatives/index.js').Actor} [actor] Reviewer.
 * @param {string[]} [roles] Reviewer roles.
 * @returns {ReturnType<import('../../src/initiatives/index.js').WorkflowService['decide']>} Result.
 */
function decideReview(input, actor = REVIEWER, roles = PRODUCT_OWNER) {
  return harness.service.decide(
    /** @type {string} */ (review.gateRunId),
    { outcome: 'approve', packageHash: review.packageHash, ...input },
    actor,
    roles,
  );
}

/**
 * An agent-drafted NFRs version derived from the requester's business request, as the Brief agent
 * saves it.
 * @returns {Promise<{ agentDraft: { id: string }, run: { id: string }, nfrs: { id: string } }>}
 *   The agent version, the active Brief run and its NFRs artifact.
 */
async function agentDraftOfRequest() {
  const run = await activeRun(harness, initiativeId, 'brief');
  const request = /** @type {{ latestVersionId: string }} */ (
    run.artifacts.find((a) => a.type === 'business-request')
  );
  const nfrs = /** @type {{ id: string }} */ (run.artifacts.find((a) => a.type === 'nfrs'));
  const agentDraft = await harness.service.saveVersion(
    nfrs.id,
    { content: 'Agent draft', sourceVersionIds: [request.latestVersionId] },
    AGENT,
  );
  return { agentDraft, run, nfrs };
}

describe('separation of duties for agent drafts', () => {
  it('lets the requester approve an agent draft of their request that they did not edit', async () => {
    const { agentDraft, run } = await agentDraftOfRequest();
    const submitted = await harness.service.submitPackage(run.id, [agentDraft.id], CONTRIBUTOR);

    const result = await harness.service.decide(
      /** @type {string} */ (submitted.gateRunId),
      { outcome: 'approve', packageHash: submitted.packageHash },
      AUTHOR,
      PRODUCT_OWNER,
    );

    expect(result.move.kind).toBe('stage_approved');
  });
});

describe('decide refuses without writing anything', () => {
  it('refuses a stale package hash with 409', async () => {
    const before = await writes();

    await expect(decideReview({ packageHash: 'f'.repeat(64) })).rejects.toThrow(StalePackageError);
    expect(await writes()).toEqual(before);
  });

  it('refuses the package author with 403, even holding the role', async () => {
    const before = await writes();

    await expect(decideReview({}, AUTHOR, PRODUCT_OWNER)).rejects.toThrow(SeparationOfDutiesError);
    expect(await writes()).toEqual(before);
  });

  it('refuses a reviewer without the gate role with 403', async () => {
    const before = await writes();

    await expect(decideReview({}, REVIEWER, ['tech-lead'])).rejects.toThrow(NotAuthorisedError);
    expect(await writes()).toEqual(before);
  });

  it('refuses a rework target the stage does not allow', async () => {
    const before = await writes();

    await expect(decideReview({ outcome: 'reject', reworkTarget: 'brief' })).rejects.toThrow(
      InvalidTransitionError,
    );
    expect(await writes()).toEqual(before);
  });

  it('refuses the person who submitted the package, even if someone else wrote it', async () => {
    const run = await activeRun(harness, initiativeId, 'brief');
    const nfrs = /** @type {{ id: string }} */ (run.artifacts.find((a) => a.type === 'nfrs'));
    const version = await harness.service.saveVersion(nfrs.id, { content: 'NFRs' }, AUTHOR);
    const submitted = await harness.service.submitPackage(run.id, [version.id], REVIEWER);
    const before = await writes();

    await expect(
      harness.service.decide(
        /** @type {string} */ (submitted.gateRunId),
        { outcome: 'approve', packageHash: submitted.packageHash },
        REVIEWER,
        PRODUCT_OWNER,
      ),
    ).rejects.toThrow(SeparationOfDutiesError);
    expect(await writes()).toEqual(before);
  });

  it('refuses anyone who wrote an earlier version the package derives from', async () => {
    const run = await activeRun(harness, initiativeId, 'brief');
    const nfrs = /** @type {{ id: string }} */ (run.artifacts.find((a) => a.type === 'nfrs'));
    const draft = await harness.service.saveVersion(nfrs.id, { content: 'v1' }, EARLY_EDITOR);
    const middle = await harness.service.saveVersion(
      nfrs.id,
      { content: 'v2', sourceVersionIds: [draft.id] },
      AUTHOR,
    );
    const final = await harness.service.saveVersion(
      nfrs.id,
      { content: 'v3', sourceVersionIds: [middle.id] },
      AUTHOR,
    );
    const submitted = await harness.service.submitPackage(run.id, [final.id], AUTHOR);

    await expect(
      harness.service.decide(
        /** @type {string} */ (submitted.gateRunId),
        { outcome: 'approve', packageHash: submitted.packageHash },
        EARLY_EDITOR,
        PRODUCT_OWNER,
      ),
    ).rejects.toThrow(SeparationOfDutiesError);
  });

  it('refuses a requester who edited the agent draft they then try to approve', async () => {
    const { agentDraft, run, nfrs } = await agentDraftOfRequest();
    const edited = await harness.service.saveVersion(
      nfrs.id,
      { content: 'Edited by the requester', sourceVersionIds: [agentDraft.id] },
      AUTHOR,
    );
    const submitted = await harness.service.submitPackage(run.id, [edited.id], CONTRIBUTOR);

    await expect(
      harness.service.decide(
        /** @type {string} */ (submitted.gateRunId),
        { outcome: 'approve', packageHash: submitted.packageHash },
        AUTHOR,
        PRODUCT_OWNER,
      ),
    ).rejects.toThrow(SeparationOfDutiesError);
  });

  it('refuses an unknown gate run with 404', async () => {
    await expect(
      harness.service.decide(
        UNKNOWN_ID,
        { outcome: 'approve', packageHash: review.packageHash },
        REVIEWER,
        PRODUCT_OWNER,
      ),
    ).rejects.toThrow(NotFoundError);
  });
});

describe('decide', () => {
  it('lets exactly one of two concurrent decisions win', async () => {
    const results = await Promise.allSettled([
      decideReview({ outcome: 'approve' }),
      decideReview({ outcome: 'request_changes' }, { type: 'user', id: 'u-reviewer-2' }),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const [rejected] = results.filter((result) => result.status === 'rejected');
    expect(/** @type {PromiseRejectedResult} */ (rejected).reason).toBeInstanceOf(GateNotOpenError);
    expect(await harness.count('decisions')).toBe(1);
  });

  it('refuses to decide a gate twice', async () => {
    await decideReview({ outcome: 'request_changes' });

    await expect(decideReview({ outcome: 'approve' })).rejects.toThrow(GateNotOpenError);
  });

  it('cancels the Initiative when the brief is rejected without a target', async () => {
    const result = await decideReview({ outcome: 'reject', feedback: 'Out of scope.' });

    expect(result.move).toEqual({ kind: 'cancelled' });
    const view = await harness.service.getInitiative(initiativeId);
    expect(view.status).toBe('cancelled');
    expect(view.stageRuns[0].state).toBe('cancelled');
    expect(view.stageRuns[0].packages[0].status).toBe('rejected');
  });

  it('refuses further submissions once the stage run is cancelled', async () => {
    await decideReview({ outcome: 'reject' });

    await expect(
      harness.service.submitPackage(review.stageRunId, [review.versionId], AUTHOR),
    ).rejects.toThrow(InvalidTransitionError);
  });
});

describe('the separation-of-duties setting', () => {
  /** @type {import('./harness.js').Harness[]} */
  const opened = [];

  afterEach(async () => {
    await Promise.all(opened.splice(0).map((each) => each.close()));
  });

  /**
   * A Brief package under a mode: `writer` saves the NFRs and `submitter` submits them.
   * @param {import('../../src/workflow/index.js').SeparationOfDutiesMode} mode Mode.
   * @param {{ writer: import('../../src/initiatives/index.js').Actor, submitter: import('../../src/initiatives/index.js').Actor }} people
   *   Who writes and who submits.
   * @returns {Promise<(actor: import('../../src/initiatives/index.js').Actor, roles?: string[]) => ReturnType<import('../../src/initiatives/index.js').WorkflowService['decide']>>}
   *   Decide the package as someone.
   */
  async function packageUnder(mode, { writer, submitter }) {
    const own = await createHarness({ separationOfDuties: mode });
    opened.push(own);
    const { id } = await own.service.createInitiative(
      { title: 'Synthetic', request: 'A request.' },
      CONTRIBUTOR,
    );
    const run = await activeRun(own, id, 'brief');
    const nfrs = /** @type {{ id: string }} */ (run.artifacts.find((a) => a.type === 'nfrs'));
    const version = await own.service.saveVersion(nfrs.id, { content: 'NFRs' }, writer);
    const submitted = await own.service.submitPackage(run.id, [version.id], submitter);
    return (actor, roles = PRODUCT_OWNER) =>
      own.service.decide(
        /** @type {string} */ (submitted.gateRunId),
        { outcome: 'approve', packageHash: submitted.packageHash },
        actor,
        roles,
      );
  }

  /**
   * The audit details of the one recorded decision.
   * @returns {Promise<Record<string, unknown>>} Details.
   */
  async function decisionAudit() {
    const { rows } = await opened[0].db.pool.query(
      `SELECT data FROM audit_events WHERE action = 'decision.recorded'`,
    );
    expect(rows).toHaveLength(1);
    return rows[0].data;
  }

  it('off: a submitter who edited the draft can approve it, and the audit shows both', async () => {
    const decideAs = await packageUnder('off', { writer: AUTHOR, submitter: AUTHOR });

    const result = await decideAs(AUTHOR);

    expect(result.move.kind).toBe('stage_approved');
    expect(await decisionAudit()).toMatchObject({
      separationOfDuties: 'off',
      deciderEdited: true,
      deciderSubmitted: true,
    });
  });

  it('editors: refuses an editor of the package', async () => {
    const decideAs = await packageUnder('editors', { writer: AUTHOR, submitter: REVIEWER });

    await expect(decideAs(AUTHOR)).rejects.toThrow(SeparationOfDutiesError);
  });

  it('editors: lets a submitter who did not edit approve, and the audit shows it', async () => {
    const decideAs = await packageUnder('editors', { writer: AUTHOR, submitter: REVIEWER });

    const result = await decideAs(REVIEWER);

    expect(result.move.kind).toBe('stage_approved');
    expect(await decisionAudit()).toMatchObject({
      separationOfDuties: 'editors',
      deciderEdited: false,
      deciderSubmitted: true,
    });
  });

  it('editors-and-submitters: refuses the submitter and the editor', async () => {
    const decideAs = await packageUnder('editors-and-submitters', {
      writer: AUTHOR,
      submitter: REVIEWER,
    });

    await expect(decideAs(REVIEWER)).rejects.toThrow(SeparationOfDutiesError);
    await expect(decideAs(AUTHOR)).rejects.toThrow(SeparationOfDutiesError);
  });

  it('records a decider who neither edited nor submitted', async () => {
    const decideAs = await packageUnder('editors-and-submitters', {
      writer: AUTHOR,
      submitter: REVIEWER,
    });

    await decideAs(EARLY_EDITOR);

    expect(await decisionAudit()).toMatchObject({
      separationOfDuties: 'editors-and-submitters',
      deciderEdited: false,
      deciderSubmitted: false,
    });
  });

  it.each(/** @type {const} */ (['off', 'editors', 'editors-and-submitters']))(
    '%s: still refuses someone without the approver role',
    async (mode) => {
      const decideAs = await packageUnder(mode, { writer: AUTHOR, submitter: REVIEWER });

      await expect(decideAs(EARLY_EDITOR, ['tech-lead'])).rejects.toThrow(NotAuthorisedError);
    },
  );
});
