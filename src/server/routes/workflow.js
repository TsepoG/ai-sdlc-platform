// @ts-check
import { requireMember } from '../identity.js';
import {
  answerBody,
  createInitiativeBody,
  decisionBody,
  idParams,
  parseInput,
  saveVersionBody,
  submitPackageBody,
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
   * Resolve the caller, or throw 401 (no identity) or 403 (no role).
   * @param {import('fastify').FastifyRequest} request Request.
   * @returns {Promise<import('../identity.js').Caller>} The caller.
   */
  const who = (request) => requireMember(identify, request);

  app.post('/initiatives', async (request, reply) => {
    const { actor } = await who(request);
    const input = parseInput(createInitiativeBody, request.body);
    return reply.status(HTTP_CREATED).send(await workflow.createInitiative(input, actor));
  });

  app.get('/initiatives/:id', async (request) => {
    await who(request);
    return workflow.getInitiative(parseInput(idParams, request.params).id);
  });

  app.get('/initiatives/:id/timeline', async (request) => {
    await who(request);
    return { events: await workflow.getTimeline(parseInput(idParams, request.params).id) };
  });

  app.post('/artifacts/:id/versions', async (request, reply) => {
    const { actor } = await who(request);
    const { id } = parseInput(idParams, request.params);
    const input = parseInput(saveVersionBody, request.body);
    return reply.status(HTTP_CREATED).send(await workflow.saveVersion(id, input, actor));
  });

  app.get('/versions/:id', async (request) => {
    await who(request);
    return workflow.getVersion(parseInput(idParams, request.params).id);
  });

  app.post('/stage-runs/:id/packages', async (request, reply) => {
    const { actor } = await who(request);
    const { id } = parseInput(idParams, request.params);
    const { versionIds } = parseInput(submitPackageBody, request.body);
    return reply.status(HTTP_CREATED).send(await workflow.submitPackage(id, versionIds, actor));
  });

  // Ask the stage agent to draft again: resumes a drafting step paused after the agent failed,
  // or re-drafts a running one. The run happens on the job worker; this only queues it.
  app.post('/stage-runs/:id/agent-runs', async (request, reply) => {
    const { actor } = await who(request);
    const { id } = parseInput(idParams, request.params);
    return reply.status(HTTP_ACCEPTED).send(await workflow.requestAgentRun(id, actor));
  });

  app.post('/gate-runs/:id/decisions', async (request, reply) => {
    const { actor, roles } = await who(request);
    const { id } = parseInput(idParams, request.params);
    const input = parseInput(decisionBody, request.body);
    return reply.status(HTTP_CREATED).send(await workflow.decide(id, input, actor, roles));
  });

  app.post('/open-questions/:id/answer', async (request) => {
    const { actor } = await who(request);
    const { id } = parseInput(idParams, request.params);
    return workflow.answerQuestion(id, parseInput(answerBody, request.body), actor);
  });
}
