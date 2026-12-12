// @ts-check
import { useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from './api.js';
import { useApi } from './use-api.js';

/** The confirmation a new request needs while drafts go to the external model (ADR 0009). */
export const DATA_CONFIRMATION = 'This request contains no client, company or personal data';

/**
 * Whether the form must ask for the data confirmation: unless the platform says it doesn't, ask
 * (the server checks it either way).
 * @param {ReturnType<typeof useApi>} info The loaded `/platform-info`.
 * @returns {boolean} Whether to ask.
 */
function needsConfirmation(info) {
  return !(
    info.status === 'ready' &&
    !(/** @type {import('./types.js').PlatformInfo} */ (info.data).dataConfirmationRequired)
  );
}

/**
 * The new request form: title, the business request and optional notes, and the data
 * confirmation where required. Creating it starts the Brief, and the Brief agent drafts from it.
 * @returns {import('react').ReactElement} The form.
 */
export function NewRequest() {
  const id = useId();
  const navigate = useNavigate();
  const [error, setError] = useState(/** @type {string | null} */ (null));
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const ask = needsConfirmation(useApi('/platform-info'));
  /** @param {import('react').FormEvent<HTMLFormElement>} event Submit. */
  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const notes = String(form.get('notes'));
    setBusy(true);
    try {
      const created = /** @type {{ id: string }} */ (
        await api('/initiatives', {
          method: 'POST',
          body: {
            title: form.get('title'),
            request: form.get('request'),
            ...(notes === '' ? {} : { notes }),
            ...(ask ? { dataConfirmed: confirmed } : {}),
          },
        })
      );
      // Navigation completes on its own; nothing here waits for it.
      void navigate(`/initiatives/${created.id}`);
    } catch (failure) {
      setError(/** @type {Error} */ (failure).message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="stack">
      <h1>New request</h1>
      <label htmlFor={`${id}-title`}>Title</label>
      <input id={`${id}-title`} name="title" required maxLength={300} />
      <label htmlFor={`${id}-request`}>Business request</label>
      <textarea id={`${id}-request`} name="request" required rows={10} />
      <label htmlFor={`${id}-notes`}>Stakeholder notes (optional)</label>
      <textarea id={`${id}-notes`} name="notes" rows={5} />
      {ask ? (
        <label className="check">
          <input
            type="checkbox"
            name="dataConfirmed"
            required
            checked={confirmed}
            onChange={(event) => setConfirmed(event.currentTarget.checked)}
          />{' '}
          {DATA_CONFIRMATION}
        </label>
      ) : null}
      {error === null ? null : (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy || (ask && !confirmed)}>
        Create
      </button>
    </form>
  );
}
