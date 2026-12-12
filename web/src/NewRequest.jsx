// @ts-check
import { useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from './api.js';

/**
 * The new request form: title, the business request and optional notes. Creating it starts the
 * Brief, and the Brief agent drafts from it.
 * @returns {import('react').ReactElement} The form.
 */
export function NewRequest() {
  const id = useId();
  const navigate = useNavigate();
  const [error, setError] = useState(/** @type {string | null} */ (null));
  const [busy, setBusy] = useState(false);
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
      {error === null ? null : (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy}>
        Create
      </button>
    </form>
  );
}
