// @ts-check
import { requireMember } from '../identity.js';
import {
  answerBody,
  createInitiativeBody,
  decisionBody,
  diffParams,
  idParams,
  pageQuery,
  parseInput,
  ratingBody,
  saveVersionBody,
  submitPackageBody,
  timelineQuery,
} from './workflow-schemas.js';

const HTTP_CREATED = 201;
const HTTP_ACCEPTED = 202;

/**
 * Register the workflow routes. Registered only when config enables the workflow API. Every
 * route needs a signed-in caller (401) who holds a platform role (403).
 * @param {import('fastify').FastifyInstance} app Fastify instance to register on.
 * @param {{ workflow: import('../../initiatives/index.js').WorkflowService, identify: import('../identity.js').Identify }} options
 *   Workflow service and caller resolver.
 * @returns {Promise<void>} Resolves when registered.
 */
export async function workflowRoutes(app, { workflow, identify }) {
  /**
   * Resolve the caller as the principal the workflow service checks, or throw 401 (no identity)
   * or 403 (no role).
   * @param {import('fastify').FastifyRequest} request Request.
   * @returns {Promise<import('../../initiatives/index.js').Principal>} The caller and their roles.
   */
  const who = async (request) => {
    const { actor, roles } = await requireMember(identify, request);
    return { ...actor, roles };
  };

  app.post('/initiatives', async (request, reply) => {
    const principal = await who(request);
    const input = parseInput(createInitiativeBody, request.body);
    return reply.status(HTTP_CREATED).send(await workflow.createInitiative(input, principal));
  });

  app.get('/initiatives', async (request) => {
    const principal = await who(request);
    return workflow.listInitiatives(parseInput(pageQuery, request.query), principal);
  });

  app.get('/me/inbox', async (request) => workflow.getInbox(await who(request)));

  // What the caller's roles allow anywhere, so the web app can hide what they cannot do.
  app.get('/me/permissions', async (request) => workflow.permissionsFor(await who(request)));

  app.get('/artifacts/:id/versions', async (request) => {
    const principal = await who(request);
    return workflow.listVersions(parseInput(idParams, request.params).id, principal);
  });

  app.get('/versions/:a/diff/:b', async (request) => {
    const principal = await who(request);
    const { a, b } = parseInput(diffParams, request.params);
    return workflow.diffVersions(a, b, principal);
  });

  app.get('/initiatives/:id', async (request) => {
    const principal = await who(request);
    return workflow.getInitiative(parseInput(idParams, request.params).id, principal);
  });

  // Newest first, a page at a time; `nextBefore` fetches the next (older) page.
  app.get('/initiatives/:id/timeline', async (request) => {
    const principal = await who(request);
    const { id } = parseInput(idParams, request.params);
    return workflow.getTimelinePage(id, parseInput(timelineQuery, request.query), principal);
  });

  app.get('/initiatives/:id/timeline/verify', async (request) => {
    const principal = await who(request);
    return workflow.verifyTimeline(parseInput(idParams, request.params).id, principal);
  });

  app.get('/initiatives/:id/agent-runs', async (request) => {
    const principal = await who(request);
    return {
      runs: await workflow.listAgentRuns(parseInput(idParams, request.params).id, principal),
    };
  });

  // Trial feedback: rate an agent's draft (one rating per person per run; a second call changes
  // it), and the trial summary across Initiatives.
  app.put('/agent-runs/:id/rating', async (request) => {
    const principal = await who(request);
    const { id } = parseInput(idParams, request.params);
    return workflow.rateDraft(id, parseInput(ratingBody, request.body), principal);
  });

  app.get('/trial/summary', async (request) => workflow.trialSummary(await who(request)));

  app.post('/artifacts/:id/versions', async (request, reply) => {
    const principal = await who(request);
    const { id } = parseInput(idParams, request.params);
    const input = parseInput(saveVersionBody, request.body);
    return reply.status(HTTP_CREATED).send(await workflow.saveVersion(id, input, principal));
  });

  app.get('/versions/:id', async (request) => {
    const principal = await who(request);
    return workflow.getVersion(parseInput(idParams, request.params).id, principal);
  });

  app.post('/stage-runs/:id/packages', async (request, reply) => {
    const principal = await who(request);
    const { id } = parseInput(idParams, request.params);
    const { versionIds } = parseInput(submitPackageBody, request.body);
    return reply.status(HTTP_CREATED).send(await workflow.submitPackage(id, versionIds, principal));
  });

  // Ask the stage agent to draft again: resumes a drafting step paused after the agent failed,
  // or re-drafts a running one. The run happens on the job worker; this only queues it.
  app.post('/stage-runs/:id/agent-runs', async (request, reply) => {
    const principal = await who(request);
    const { id } = parseInput(idParams, request.params);
    return reply.status(HTTP_ACCEPTED).send(await workflow.requestAgentRun(id, principal));
  });

  app.post('/gate-runs/:id/decisions', async (request, reply) => {
    const principal = await who(request);
    const { id } = parseInput(idParams, request.params);
    const input = parseInput(decisionBody, request.body);
    return reply.status(HTTP_CREATED).send(await workflow.decide(id, input, principal));
  });

  app.post('/open-questions/:id/answer', async (request) => {
    const principal = await who(request);
    const { id } = parseInput(idParams, request.params);
    return workflow.answerQuestion(id, parseInput(answerBody, request.body), principal);
  });
}
