// @ts-check
import { useId, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { authorOf } from './author.js';

/** Shown wherever an edit would reopen an approved stage's review. */
export const REOPEN_WARNING = 'Saving reopens review of this stage.';
import { Content } from './Markdown.jsx';
import { Status } from './Status.jsx';
import { useApi } from './use-api.js';

/**
 * One version: its content, who wrote it, and the artifact's history to compare against.
 * @returns {import('react').ReactElement} The page.
 */
export function VersionPage() {
  const { id } = useParams();
  const load = useApi(`/versions/${id}`);
  if (load.status !== 'ready') {
    return <Status load={load} />;
  }
  const version = /** @type {import('./types.js').Version} */ (load.data);
  return <VersionWithHistory version={version} />;
}

/**
 * The version once loaded, with its artifact's history.
 * @param {{ version: import('./types.js').Version }} props The version.
 * @returns {import('react').ReactElement} The page.
 */
function VersionWithHistory({ version }) {
  const load = useApi(`/artifacts/${version.artifactId}/versions`);
  const history =
    load.status === 'ready' ? /** @type {import('./types.js').VersionHistory} */ (load.data) : null;
  return (
    <>
      <h1>
        {history?.title ?? 'Version'} — version {version.number}
      </h1>
      <p className="muted">
        {authorOf(version)}, {new Date(version.createdAt).toLocaleString()} · hash{' '}
        <code>{version.contentHash}</code>
      </p>
      <p>
        {history === null ? null : (
          <>
            <Link to={`/initiatives/${history.initiativeId}`}>Back to the Initiative</Link> ·{' '}
          </>
        )}
        {history?.canEdit === true ? <Link to={`/versions/${version.id}/edit`}>Edit</Link> : null}
      </p>
      {history?.canEdit === true && history.reopensReview ? (
        <p className="warning">This stage is approved. {REOPEN_WARNING}</p>
      ) : null}
      <Content content={version.content} format={version.format} />
      <Status load={load} />
      {history === null ? null : <History history={history} current={version} />}
    </>
  );
}

/**
 * The artifact's versions, and a form to compare any two.
 * @param {{ history: import('./types.js').VersionHistory, current: import('./types.js').Version }} props
 *   History and the version on show.
 * @returns {import('react').ReactElement} The section.
 */
function History({ history, current }) {
  const id = useId();
  const navigate = useNavigate();
  const { versions } = history;
  const index = versions.findIndex((v) => v.id === current.id);
  const [from, setFrom] = useState(versions[Math.max(0, index - 1)]?.id ?? current.id);
  const [to, setTo] = useState(current.id);
  /** @param {import('react').FormEvent<HTMLFormElement>} event Submit. */
  const compare = (event) => {
    event.preventDefault();
    void navigate(`/versions/${from}/compare/${to}`);
  };
  /**
   * The version choices for one side of the comparison.
   * @returns {import('react').ReactElement[]} Options.
   */
  const options = () =>
    versions.map((v) => (
      <option key={v.id} value={v.id}>
        Version {v.number} ({authorOf(v)})
      </option>
    ));
  return (
    <section>
      <h2>History</h2>
      <ol>
        {versions.map((v) => (
          <li key={v.id}>
            {v.id === current.id ? (
              <strong>Version {v.number}</strong>
            ) : (
              <Link to={`/versions/${v.id}`}>Version {v.number}</Link>
            )}{' '}
            — {authorOf(v)}, {new Date(v.createdAt).toLocaleString()}
          </li>
        ))}
      </ol>
      {versions.length < 2 ? null : (
        <form onSubmit={compare} className="row">
          <label htmlFor={`${id}-from`}>Compare</label>
          <select id={`${id}-from`} value={from} onChange={(e) => setFrom(e.target.value)}>
            {options()}
          </select>
          <label htmlFor={`${id}-to`}>with</label>
          <select id={`${id}-to`} value={to} onChange={(e) => setTo(e.target.value)}>
            {options()}
          </select>
          <button type="submit" disabled={from === to}>
            Compare
          </button>
        </form>
      )}
    </section>
  );
}
