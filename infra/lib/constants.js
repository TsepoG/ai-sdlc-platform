// @ts-check

/** Prefix for every platform resource name. */
export const APP_NAME = 'ai-sdlc-platform';

/** Port the container listens on (matches the Dockerfile). */
export const CONTAINER_PORT = 8080;

/** Path the ALB target group and the deploy smoke test probe. */
export const HEALTH_PATH = '/health';

/** Image tag used for synth and tests, before CI supplies a real commit SHA. */
export const PLACEHOLDER_IMAGE_TAG = 'synth-placeholder';

/**
 * OIDC `sub` prefix of the repo the deploy role trusts; override with
 * `-c githubSubjectPrefix=...`. The repo uses GitHub's immutable subject claims, so the prefix
 * carries owner and repo IDs. Read it with
 * `gh api repos/<owner>/<repo>/actions/oidc/customization/sub` (field `sub_claim_prefix`).
 */
export const DEFAULT_GITHUB_SUBJECT_PREFIX = 'repo:TsepoG@66557542/ai-sdlc-platform@1423470779';

/** Default branch the deploy role trusts for jobs that run without a GitHub environment. */
export const DEPLOY_BRANCH = 'main';

/** Default CDK bootstrap qualifier; the deploy role may assume roles that carry it. */
export const CDK_BOOTSTRAP_QUALIFIER = 'hnb659fds';

/** Readiness path: checks the database. The ALB keeps probing /health (liveness). */
export const READY_PATH = '/ready';

/**
 * @typedef {object} EnvSettings
 * @property {number} natGateways NAT gateways in the VPC (cost vs. availability).
 * @property {boolean} containerInsights Whether ECS Container Insights is on.
 * @property {number} desiredCount Fargate tasks to run.
 * @property {boolean} protectData Prod-only protections: multi-AZ database, deletion
 *   protection, snapshot on delete, and a retained artifact bucket.
 */

/** Per-environment sizing, keyed by platform environment name. */
// dataClass and externalModel (ADR 0009): dev holds synthetic data only and drafts with the real
// model; prod is for live data and keeps the model off until security signs off (src/config
// refuses it there anyway).
export const ENV_SETTINGS = /** @type {const} */ ({
  'platform-dev': {
    natGateways: 1,
    containerInsights: false,
    desiredCount: 1,
    protectData: false,
    dataClass: 'synthetic',
    externalModel: true,
  },
  'platform-prod': {
    natGateways: 2,
    containerInsights: true,
    desiredCount: 2,
    protectData: true,
    dataClass: 'live',
    externalModel: false,
  },
});

/** Platform environments the stacks can be synthesised for. */
export const PLATFORM_ENVS = /** @type {(keyof typeof ENV_SETTINGS)[]} */ (
  Object.keys(ENV_SETTINGS)
);

/**
 * Name of the ECR repository for a platform environment.
 * @param {string} platformEnv Platform environment name.
 * @returns {string} Repository name.
 */
export function repositoryName(platformEnv) {
  return `${APP_NAME}-${platformEnv}`;
}
