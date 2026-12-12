// @ts-check
import { useState } from 'react';
import { api } from './api.js';
import { Status } from './Status.jsx';
import { actorOf, describeEvent, eventDetails } from './timeline-words.js';
import { useApi } from './use-api.js';

const PAGE = 50;

/**
 * An Initiative's history, newest first, in plain words, with each event's IDs and hashes on
 * demand, and a check that the history hasn't been tampered with.
 * @param {{ initiativeId: string }} props The Initiative.
 * @returns {import('react').ReactElement} The section.
 */
export function Timeline({ initiativeId }) {
  const first = useApi(`/initiatives/${initiativeId}/timeline?limit=${PAGE}`);
  const stages = useApi('/stages');
  const [older, setOlder] = useState(/** @type {import('./types.js').TimelinePage[]} */ ([]));
  const [error, setError] = useState(/** @type {string | null} */ (null));
  if (first.status !== 'ready') {
    return <Status load={first} />;
  }
  const pages = [/** @type {import('./types.js').TimelinePage} */ (first.data), ...older];
  const next = /** @type {import('./types.js').TimelinePage} */ (pages.at(-1)).nextBefore;
  const names = new Map(
    stages.status === 'ready'
      ? /** @type {{ stages: { key: string, name: string }[] }} */ (stages.data).stages.map(
          (stage) => [stage.key, stage.name],
        )
      : [],
  );
  const loadOlder = async () => {
    try {
      const page = /** @type {import('./types.js').TimelinePage} */ (
        await api(`/initiatives/${initiativeId}/timeline?limit=${PAGE}&before=${next}`)
      );
      setOlder((now) => [...now, page]);
    } catch (failure) {
      setError(/** @type {Error} */ (failure).message);
    }
  };
  return (
    <section aria-label="Timeline">
      <h2>Timeline</h2>
      <VerifyHistory initiativeId={initiativeId} />
      <ol className="timeline">
        {pages
          .flatMap((page) => page.events)
          .map((event) => (
            <li key={event.id}>
              <span>{describeEvent(event, names)}</span>{' '}
              <span className="muted">
                — {actorOf(event)}, {new Date(event.occurredAt).toLocaleString()}
              </span>
              <details>
                <summary>Details</summary>
                <dl>
                  {eventDetails(event).map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>
                        <code>{value}</code>
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
            </li>
          ))}
      </ol>
      {error === null ? null : (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {next === null ? null : (
        <button type="button" onClick={loadOlder}>
          Show older events
        </button>
      )}
    </section>
  );
}

/**
 * The Verify history button and what it found.
 * @param {{ initiativeId: string }} props The Initiative.
 * @returns {import('react').ReactElement} The control.
 */
function VerifyHistory({ initiativeId }) {
  const [result, setResult] = useState(/** @type {string | null} */ (null));
  const [busy, setBusy] = useState(false);
  const verify = async () => {
    setBusy(true);
    try {
      const found = /** @type {import('./types.js').ChainVerification} */ (
        await api(`/initiatives/${initiativeId}/timeline/verify`)
      );
      setResult(
        found.ok
          ? `History intact: ${found.checked} events checked`
          : `History broken at event ${found.firstBreak.seq} (${found.firstBreak.reason.replace('_', ' ')}); ` +
              `${found.checked} events checked before it`,
      );
    } catch (failure) {
      setResult(`Could not check the history: ${/** @type {Error} */ (failure).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <p>
      <button type="button" onClick={verify} disabled={busy}>
        Verify history
      </button>{' '}
      {result === null ? null : <output>{result}</output>}
    </p>
  );
}
