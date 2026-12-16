// @ts-check
import { useState } from 'react';
import { api } from './api.js';

/** How each rating reads (Phase 05, section E). */
export const RATING_LABELS = Object.freeze({
  useful: 'Useful starting point',
  partly_useful: 'Partly useful',
  not_useful: 'Not useful',
});

/** @typedef {keyof typeof RATING_LABELS} RatingValue */

/**
 * Rate one agent draft, or change the caller's earlier rating, with an optional comment.
 * @param {{ runId: string, current: { rating: string, comment: string | null } | null }} props
 *   The run and the caller's rating so far.
 * @returns {import('react').ReactElement} The form.
 */
export function RateDraft({ runId, current }) {
  const [rating, setRating] = useState(current?.rating ?? '');
  const [comment, setComment] = useState(current?.comment ?? '');
  const [state, setState] = useState(/** @type {'idle' | 'saving' | 'saved' | Error} */ ('idle'));

  /**
   * Save the rating.
   * @param {import('react').FormEvent} event Submit event.
   * @returns {Promise<void>}
   */
  async function save(event) {
    event.preventDefault();
    setState('saving');
    try {
      await api(`/agent-runs/${runId}/rating`, {
        method: 'PUT',
        body: comment.trim() === '' ? { rating } : { rating, comment: comment.trim() },
      });
      setState('saved');
    } catch (error) {
      setState(/** @type {Error} */ (error));
    }
  }

  return (
    <form className="rate-draft" onSubmit={save} aria-label="Rate this draft">
      <select
        aria-label="Rating"
        value={rating}
        onChange={(event) => setRating(event.target.value)}
        required
      >
        <option value="" disabled>
          Rate the draft…
        </option>
        {Object.entries(RATING_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <input
        aria-label="Comment (optional)"
        placeholder="Comment (optional)"
        maxLength={2000}
        value={comment}
        onChange={(event) => setComment(event.target.value)}
      />
      <button type="submit" disabled={rating === '' || state === 'saving'}>
        Save rating
      </button>
      {state === 'saved' ? <output>Saved</output> : null}
      {state instanceof Error ? <output className="error">{state.message}</output> : null}
    </form>
  );
}
