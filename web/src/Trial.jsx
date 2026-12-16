// @ts-check
import { Link } from 'react-router';
import { RATING_LABELS } from './RateDraft.jsx';
import { Status } from './Status.jsx';
import { useApi } from './use-api.js';

const COST_DIGITS = 4;
const MS_PER_HOUR = 3_600_000;

/**
 * How long a request took to approve.
 * @param {number | null} ms Milliseconds, or null while not approved.
 * @returns {string} Hours, or a dash.
 */
function duration(ms) {
  return ms === null ? 'not approved' : `${(ms / MS_PER_HOUR).toFixed(1)} h`;
}

/**
 * The trial summary: per Initiative an agent drafted for, its rating and what approving it
 * took, and how many were rated a useful starting point (the trial passes at 3 of 5).
 * @returns {import('react').ReactElement} The page.
 */
export function Trial() {
  const load = useApi('/trial/summary');
  if (load.status !== 'ready') {
    return <Status load={load} />;
  }
  const { initiatives, totals } = /** @type {import('./types.js').TrialSummary} */ (load.data);
  return (
    <>
      <h1>Trial</h1>
      <p>
        {totals.useful} of {totals.rated} rated requests were a useful starting point (
        {totals.initiatives} drafted in all).
      </p>
      {initiatives.length === 0 ? (
        <p>No drafts yet.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th scope="col">Request</th>
              <th scope="col">Rating</th>
              <th scope="col">Edits before approval</th>
              <th scope="col">Rounds of changes</th>
              <th scope="col">Time to approval</th>
              <th scope="col">Tokens</th>
              <th scope="col">Cost</th>
            </tr>
          </thead>
          <tbody>
            {initiatives.map((row) => (
              <tr key={row.id}>
                <td>
                  <Link to={`/initiatives/${row.id}`}>
                    {row.key} {row.title}
                  </Link>
                </td>
                <td>
                  {row.rating === null
                    ? 'not rated'
                    : RATING_LABELS[
                        /** @type {import('./RateDraft.jsx').RatingValue} */ (row.rating)
                      ]}
                </td>
                <td>{row.humanEdits}</td>
                <td>{row.changeRounds}</td>
                <td>{duration(row.msToApproval)}</td>
                <td>{row.tokens}</td>
                <td>US$ {row.costUsd.toFixed(COST_DIGITS)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
