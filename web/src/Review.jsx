// @ts-check
import { useId, useState } from 'react';
import { api, ApiError } from './api.js';

/**
 * What a conflict means to the person, by the server's error code. The page reloads after one,
 * so they see where things stand now.
 */
const CONFLICT = /** @type {Record<string, string>} */ ({
  STALE_PACKAGE:
    'The package changed after you opened it, so nothing was decided. The page now shows the latest package: check it and decide again.',
  GATE_NOT_OPEN:
    'This gate is no longer open: someone has decided it, or a new package replaced it. The page now shows where it stands.',
});

/**
 * Run one change against the API: busy while it runs, the server's message if it is refused,
 * and a reload of the page once it is done. A conflict (409) reloads too, and says why.
 * @param {() => void} reload Reload the page's data.
 * @param {(message: string) => void} [onConflict] Show a conflict's message elsewhere: the
 *   reload can take this form off the page, and its message with it.
 * @returns {{ busy: boolean, error: string | null, run: (call: () => Promise<unknown>) => Promise<boolean> }}
 *   State, and `run`, which resolves to whether the call succeeded.
 */
export function useAction(reload, onConflict) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(/** @type {string | null} */ (null));
  /** @param {() => Promise<unknown>} call The API call. */
  const run = async (call) => {
    setBusy(true);
    setError(null);
    try {
      await call();
      reload();
      return true;
    } catch (failure) {
      const refused = failure instanceof ApiError && failure.status === 409;
      if (refused && onConflict !== undefined) {
        onConflict(CONFLICT[failure.code] ?? failure.message);
      } else {
        setError(
          refused
            ? (CONFLICT[failure.code] ?? failure.message)
            : /** @type {Error} */ (failure).message,
        );
      }
      if (refused) {
        reload();
      }
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/**
 * The server's message after a refused change.
 * @param {{ error: string | null }} props Message, if any.
 * @returns {import('react').ReactElement | null} The alert.
 */
function Refusal({ error }) {
  return error === null ? null : (
    <p role="alert" className="error">
      {error}
    </p>
  );
}

/**
 * A stage run's open questions, each with an answer form for people who may answer.
 * @param {{ run: import('./types.js').StageRunView, reload: () => void }} props Run and reload.
 * @returns {import('react').ReactElement | null} The section, if there are questions.
 */
export function Questions({ run, reload }) {
  const deferred = run.questions.filter((question) => question.status === 'deferred');
  const asked = run.questions.filter((question) => question.status !== 'deferred');
  return (
    <>
      <AskedQuestions questions={asked} run={run} reload={reload} />
      {deferred.length === 0 ? null : (
        <details>
          <summary>For requirements analysis ({deferred.length})</summary>
          <p className="muted">These need no answer now. Requirements analysis picks them up.</p>
          <ul>
            {deferred.map((question) => (
              <li key={question.id}>{question.text}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

/**
 * The questions the stage itself asks, answered or not.
 * @param {{ questions: import('./types.js').StageRunView['questions'], run: import('./types.js').StageRunView, reload: () => void }} props
 *   Questions, their run and reload.
 * @returns {import('react').ReactElement | null} The list, if there are questions.
 */
function AskedQuestions({ questions, run, reload }) {
  if (questions.length === 0) {
    return null;
  }
  return (
    <>
      <h3>Open questions</h3>
      <ul>
        {questions.map((question) => (
          <li key={question.id}>
            {question.text}
            {question.blocking ? <strong> (blocking)</strong> : null}
            {question.answer === null ? null : <p>Answer: {question.answer}</p>}
            {question.status === 'open' && run.allowed['question.answer'] ? (
              <AnswerForm questionId={question.id} reload={reload} />
            ) : null}
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Answer one question.
 * @param {{ questionId: string, reload: () => void }} props Question and reload.
 * @returns {import('react').ReactElement} The form.
 */
function AnswerForm({ questionId, reload }) {
  const id = useId();
  const { busy, error, run } = useAction(reload);
  /** @param {import('react').FormEvent<HTMLFormElement>} event Submit. */
  const submit = (event) => {
    event.preventDefault();
    const answer = String(new FormData(event.currentTarget).get('answer'));
    void run(() =>
      api(`/open-questions/${questionId}/answer`, { method: 'POST', body: { answer } }),
    );
  };
  return (
    <form onSubmit={submit} className="stack">
      <label htmlFor={id}>Your answer</label>
      <textarea id={id} name="answer" required rows={3} />
      <Refusal error={error} />
      <button type="submit" disabled={busy}>
        Answer
      </button>
    </form>
  );
}

/**
 * Whether the stage's draft is ready for approval: no blocking question is open. Worked out from
 * the questions on the page, so it is right again as soon as one is answered. Hidden until there
 * is a draft, and while the agent is writing a new one.
 * @param {{ run: import('./types.js').StageRunView }} props Run.
 * @returns {import('react').ReactElement | null} The line, if there is a draft to judge.
 */
export function Readiness({ run }) {
  const drafted = run.artifacts.some(
    (artifact) => artifact.isOutput && artifact.latestVersionId !== null,
  );
  const drafting = run.agent?.status === 'queued' || run.agent?.status === 'running';
  if (run.state !== 'active' || !drafted || drafting) {
    return null;
  }
  const blocking = run.questions.filter(
    (question) => question.blocking && question.status === 'open',
  ).length;
  const noun = blocking === 1 ? 'question' : 'questions';
  return (
    <p>
      <strong>
        {blocking === 0
          ? 'Ready for approval: no blocking questions are open.'
          : `Not ready: ${blocking} blocking ${noun}.`}
      </strong>
    </p>
  );
}

/**
 * Submit the latest versions for review. Each stage output is ticked; other artifacts (such as
 * the request itself) can be added.
 * @param {{ run: import('./types.js').StageRunView, reload: () => void }} props Run and reload.
 * @returns {import('react').ReactElement | null} The form, if the person may submit here.
 */
export function SubmitPackage({ run, reload }) {
  const { busy, error, run: call } = useAction(reload);
  const [hash, setHash] = useState(/** @type {string | null} */ (null));
  const drafted = run.artifacts.filter((artifact) => artifact.latestVersionId !== null);
  if (run.state !== 'active' || !run.allowed['package.submit'] || drafted.length === 0) {
    return null;
  }
  /** @param {import('react').FormEvent<HTMLFormElement>} event Submit. */
  const submit = (event) => {
    event.preventDefault();
    const versionIds = new FormData(event.currentTarget).getAll('versionId').map(String);
    void call(async () => {
      const sent = /** @type {{ packageHash: string }} */ (
        await api(`/stage-runs/${run.id}/packages`, { method: 'POST', body: { versionIds } })
      );
      setHash(sent.packageHash);
    });
  };
  return (
    <form onSubmit={submit} aria-label="Submit for review">
      <h3>Submit for review</h3>
      {drafted.map((artifact) => (
        <label key={artifact.id} className="inline">
          <input
            type="checkbox"
            name="versionId"
            value={/** @type {string} */ (artifact.latestVersionId)}
            defaultChecked={artifact.isOutput}
          />{' '}
          {artifact.title}, version {artifact.latestNumber}
        </label>
      ))}
      <Refusal error={error} />
      {hash === null ? null : (
        <p aria-live="polite">
          Submitted. Package hash <code>{hash}</code>
        </p>
      )}
      <button type="submit" disabled={busy}>
        Submit for review
      </button>
    </form>
  );
}

/**
 * Decide an open gate: approve, request changes (with feedback) or reject. The decision carries
 * the package hash on screen, so the server refuses it if the package has changed since.
 * @param {{ gate: import('./types.js').StageRunView['gates'][number], packageHash: string, reload: () => void, onConflict?: (message: string) => void }} props
 *   Gate, the hash of its package, reload and, optionally, where to show a conflict: the reload
 *   after one usually closes the gate, which takes this form off the page.
 * @returns {import('react').ReactElement} The form.
 */
export function DecidePanel({ gate, packageHash, reload, onConflict }) {
  const id = useId();
  const { busy, error, run } = useAction(reload, onConflict);
  const [outcome, setOutcome] = useState('approve');
  /** @param {import('react').FormEvent<HTMLFormElement>} event Submit. */
  const submit = (event) => {
    event.preventDefault();
    const feedback = String(new FormData(event.currentTarget).get('feedback'));
    void run(() =>
      api(`/gate-runs/${gate.id}/decisions`, {
        method: 'POST',
        body: { outcome, packageHash, ...(feedback === '' ? {} : { feedback }) },
      }),
    );
  };
  return (
    <form onSubmit={submit} aria-label={`Decide for ${gate.approverRole}`} className="stack">
      <h3>Your decision ({gate.approverRole})</h3>
      <p>
        Package <code>{packageHash}</code>
      </p>
      <fieldset>
        <legend>Outcome</legend>
        {[
          ['approve', 'Approve'],
          ['request_changes', 'Request changes'],
          ['reject', 'Reject (cancels the Initiative)'],
        ].map(([value, label]) => (
          <label key={value} className="inline">
            <input
              type="radio"
              name="outcome"
              value={value}
              checked={outcome === value}
              onChange={() => setOutcome(value)}
            />{' '}
            {label}
          </label>
        ))}
      </fieldset>
      <label htmlFor={id}>Feedback{outcome === 'request_changes' ? '' : ' (optional)'}</label>
      <textarea id={id} name="feedback" rows={4} required={outcome === 'request_changes'} />
      <Refusal error={error} />
      <button type="submit" disabled={busy}>
        Decide
      </button>
    </form>
  );
}

/**
 * Ask the stage agent to draft again, after it paused or failed.
 * @param {{ run: import('./types.js').StageRunView, reload: () => void }} props Run and reload.
 * @returns {import('react').ReactElement | null} The button, if a re-run is needed and allowed.
 */
export function RerunAgent({ run, reload }) {
  const { busy, error, run: call } = useAction(reload);
  const status = run.agent?.status;
  if (!run.allowed['agent.rerun'] || (status !== 'paused' && status !== 'failed')) {
    return null;
  }
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => call(() => api(`/stage-runs/${run.id}/agent-runs`, { method: 'POST' }))}
      >
        Re-run the agent
      </button>
      <Refusal error={error} />
    </>
  );
}
