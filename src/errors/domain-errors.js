// @ts-check
import { AppError } from './app-error.js';

const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_UNSUPPORTED_MEDIA_TYPE = 415;
const HTTP_SERVER_ERROR = 500;
const HTTP_BAD_GATEWAY = 502;

/**
 * @typedef {object} CauseOptions
 * @property {unknown} [cause] Underlying error being wrapped.
 */

/**
 * @typedef {object} StageConfigIssue
 * @property {string} source File (or other source) the problem is in.
 * @property {string} path Dotted path inside that source, or `(root)`.
 * @property {string} message What is wrong.
 */

/**
 * An AppError whose status and code are fixed per subclass, declared as static fields, so each
 * error type is a two-line declaration rather than a repeated constructor.
 */
export class FixedAppError extends AppError {
  /** HTTP status this error maps to. */
  static statusCode = HTTP_SERVER_ERROR;
  /** Stable machine-readable code. */
  static code = 'INTERNAL_ERROR';

  /**
   * Create the error with its subclass's status and code.
   * @param {string} message Human-readable message; safe to show to API clients when status < 500.
   * @param {CauseOptions} [options] Underlying error being wrapped.
   */
  constructor(message, { cause } = {}) {
    const type = /** @type {typeof FixedAppError} */ (new.target);
    super(message, { statusCode: type.statusCode, code: type.code, cause });
  }
}

/** Stage configuration is invalid; the service must not start with it. */
export class StageConfigError extends AppError {
  /**
   * Create a stage configuration error listing every problem found.
   * @param {StageConfigIssue[]} issues Problems found, each naming its file and path.
   * @param {CauseOptions} [options] Underlying error being wrapped.
   */
  constructor(issues, { cause } = {}) {
    const lines = issues.map((issue) => `${issue.source}: ${issue.path}: ${issue.message}`);
    super(`Invalid stage configuration: ${lines.join('; ')}`, {
      statusCode: HTTP_SERVER_ERROR,
      code: 'STAGE_CONFIG_INVALID',
      cause,
    });
    /** @type {ReadonlyArray<Readonly<StageConfigIssue>>} */
    this.issues = Object.freeze(issues.map((issue) => Object.freeze({ ...issue })));
  }
}

/** AI routing configuration is invalid or no provider can serve a route. */
export class RoutingError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_SERVER_ERROR;
  /** @override */
  static code = 'ROUTING_INVALID';
}

/** A step outcome does not lead anywhere under the stage's rules. */
export class InvalidTransitionError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_CONFLICT;
  /** @override */
  static code = 'INVALID_TRANSITION';
}

/** A decision was made against a package hash that is no longer current. */
export class StalePackageError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_CONFLICT;
  /** @override */
  static code = 'STALE_PACKAGE';
}

/** The reviewer does not hold the role a gate requires. */
export class NotAuthorisedError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_FORBIDDEN;
  /** @override */
  static code = 'NOT_AUTHORISED';
}

/** The reviewer authored or edited a version in the package they are deciding. */
export class SeparationOfDutiesError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_FORBIDDEN;
  /** @override */
  static code = 'SEPARATION_OF_DUTIES';
}

/** A review package cannot be built: it is empty, or holds a malformed hash or a foreign version. */
export class InvalidPackageError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_BAD_REQUEST;
  /** @override */
  static code = 'PACKAGE_INVALID';
}

/** The requested record or content does not exist. */
export class NotFoundError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_NOT_FOUND;
  /** @override */
  static code = 'NOT_FOUND';
}

/** Stored content no longer matches the hash it was stored under. */
export class ContentIntegrityError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_SERVER_ERROR;
  /** @override */
  static code = 'CONTENT_CORRUPT';
}

/** A gate was decided concurrently, or is otherwise no longer open for a decision. */
export class GateNotOpenError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_CONFLICT;
  /** @override */
  static code = 'GATE_NOT_OPEN';
}

/** A package cannot be submitted while blocking open questions are unanswered. */
export class BlockingQuestionsError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_CONFLICT;
  /** @override */
  static code = 'BLOCKING_QUESTIONS_OPEN';
}

/** A request body or parameter failed validation. */
export class ValidationError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_BAD_REQUEST;
  /** @override */
  static code = 'VALIDATION_FAILED';
}

/** A database migration could not be applied, or an applied one was changed afterwards. */
export class MigrationError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_SERVER_ERROR;
  /** @override */
  static code = 'MIGRATION_FAILED';
}

/** The request carries no usable identity. */
export class UnauthenticatedError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_UNAUTHORIZED;
  /** @override */
  static code = 'UNAUTHENTICATED';
}

/** The caller is signed in but none of their groups maps to a platform role. */
export class NoAccessError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_FORBIDDEN;
  /** @override */
  static code = 'NO_ACCESS';
}

/** A state-changing request may come from another site (CSRF defence). */
export class CrossSiteRequestError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_FORBIDDEN;
  /** @override */
  static code = 'CROSS_SITE_REQUEST';
}

/** A request body is not JSON. */
export class UnsupportedMediaTypeError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_UNSUPPORTED_MEDIA_TYPE;
  /** @override */
  static code = 'UNSUPPORTED_MEDIA_TYPE';
}

/** Why a model provider call failed, in vendor-neutral terms. */
export const PROVIDER_FAILURES = /** @type {const} */ ([
  'rate_limited',
  'overloaded',
  'timeout',
  'connection',
  'server_error',
  'bad_request',
  'auth',
  'not_found',
  'refused',
  'model_not_configured',
  'invalid_output',
]);

/**
 * An error with a reason code and whether trying again can help. The job worker reads
 * `retryable` to skip pointless retries.
 * @template {string} R
 */
class RetryableError extends FixedAppError {
  /**
   * Create the error.
   * @param {string} message Short, secret-free description.
   * @param {{ reason: R, retryable: boolean, cause?: unknown }} details
   *   Reason code, whether a retry can help, and the wrapped error.
   */
  constructor(message, { reason, retryable, cause }) {
    super(message, { cause });
    /** @type {R} */
    this.reason = reason;
    /** @type {boolean} */
    this.retryable = retryable;
  }
}

/**
 * A model provider call failed. `retryable` says whether trying again can help (rate limit,
 * overload, timeout) or not (bad request, auth). The message never carries the request, the
 * response body or the API key.
 * @augments {RetryableError<typeof PROVIDER_FAILURES[number]>}
 */
export class ProviderError extends RetryableError {
  /** @override */
  static statusCode = HTTP_BAD_GATEWAY;
  /** @override */
  static code = 'PROVIDER_ERROR';
}

/** Why an agent run failed for a reason of its own (not the provider's). */
export const AGENT_RUN_FAILURES = /** @type {const} */ ([
  'external_model_not_allowed',
  'tool_turn_limit',
  'model_stopped',
  'output_cut_off',
  'invalid_draft',
  'agent_not_found',
]);

/**
 * An agent run failed: the data guard refused it, the tool loop ran too long, the model stopped
 * with an error, the draft did not fit the stage, or no agent is registered for it. `retryable`
 * says whether a new attempt can help. The message never carries model output or input content.
 * @augments {RetryableError<typeof AGENT_RUN_FAILURES[number]>}
 */
export class AgentRunError extends RetryableError {
  /** @override */
  static statusCode = HTTP_SERVER_ERROR;
  /** @override */
  static code = 'AGENT_RUN_FAILED';
}

/**
 * A notification could not be delivered (the channel answered with an error, or did not answer).
 * The message names the status, never the webhook URL or the card.
 */
export class NotificationError extends FixedAppError {
  /** @override */
  static statusCode = HTTP_BAD_GATEWAY;
  /** @override */
  static code = 'NOTIFICATION_FAILED';
}
