// @ts-check
import { useId, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from './api.js';
import { Content } from './Markdown.jsx';
import { Status } from './Status.jsx';
import { useApi } from './use-api.js';
import { REOPEN_WARNING } from './VersionPage.jsx';

/**
 * Edit a version: nothing is changed in place; saving makes a new version derived from it.
 * @returns {import('react').ReactElement} The page.
 */
export function EditVersion() {
  const { id } = useParams();
  const load = useApi(`/versions/${id}`);
  if (load.status !== 'ready') {
    return <Status load={load} />;
  }
  return <Editor version={/** @type {import('./types.js').Version} */ (load.data)} />;
}

/**
 * The editor for a loaded version.
 * @param {{ version: import('./types.js').Version }} props Version to start from.
 * @returns {import('react').ReactElement} The editor.
 */
function Editor({ version }) {
  const id = useId();
  const navigate = useNavigate();
  const [content, setContent] = useState(version.content);
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState(/** @type {string | null} */ (null));
  const [busy, setBusy] = useState(false);
  const history = useApi(`/artifacts/${version.artifactId}/versions`);
  const reopens =
    history.status === 'ready' &&
    /** @type {import('./types.js').VersionHistory} */ (history.data).reopensReview;
  /** @param {import('react').FormEvent<HTMLFormElement>} event Submit. */
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const saved = /** @type {{ id: string }} */ (
        await api(`/artifacts/${version.artifactId}/versions`, {
          method: 'POST',
          body: { content, format: version.format, sourceVersionIds: [version.id] },
        })
      );
      void navigate(`/versions/${saved.id}`);
    } catch (failure) {
      setError(/** @type {Error} */ (failure).message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} className="stack">
      <h1>Edit version {version.number}</h1>
      <p className="muted">Saving makes a new version; version {version.number} stays as it is.</p>
      {reopens ? <p className="warning">{REOPEN_WARNING}</p> : null}
      <label htmlFor={`${id}-content`}>Content ({version.format})</label>
      <textarea
        id={`${id}-content`}
        rows={20}
        value={content}
        onChange={(event) => setContent(event.target.value)}
      />
      <button type="button" onClick={() => setPreview((now) => !now)}>
        {preview ? 'Hide preview' : 'Show preview'}
      </button>
      {preview ? (
        <section aria-label="Preview">
          <Content content={content} format={version.format} />
        </section>
      ) : null}
      {error === null ? null : (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <div className="row">
        <button type="submit" disabled={busy || content === version.content || content === ''}>
          Save as new version
        </button>
        <Link to={`/versions/${version.id}`}>Cancel</Link>
      </div>
    </form>
  );
}
