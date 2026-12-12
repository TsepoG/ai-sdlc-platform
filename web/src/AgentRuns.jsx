// @ts-check
import { RateDraft } from './RateDraft.jsx';
import { Status } from './Status.jsx';
import { useApi } from './use-api.js';

const COST_DIGITS = 4;
const MS_PER_SECOND = 1000;

/**
 * Every agent run of an Initiative: provider, model, template version, tokens, cost, duration and
 * how it ended. Those allowed to rate drafts can rate each finished one.
 * @param {{ initiativeId: string }} props The Initiative.
 * @returns {import('react').ReactElement | null} The table, or nothing before the first run.
 */
export function AgentRuns({ initiativeId }) {
  const load = useApi(`/initiatives/${initiativeId}/agent-runs`);
  const permissions = useApi('/me/permissions');
  const mayRate =
    permissions.status === 'ready' &&
    /** @type {Record<string, boolean>} */ (permissions.data)['draft.rate'] === true;
  if (load.status !== 'ready') {
    return <Status load={load} />;
  }
  const { runs } = /** @type {{ runs: import('./types.js').AgentRunDetails[] }} */ (load.data);
  if (runs.length === 0) {
    return null;
  }
  return (
    <section aria-label="Agent runs">
      <h2>Agent runs</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Stage</th>
            <th scope="col">Status</th>
            <th scope="col">Provider</th>
            <th scope="col">Model</th>
            <th scope="col">Template</th>
            <th scope="col">Tokens</th>
            <th scope="col">Cost</th>
            <th scope="col">Duration</th>
            {mayRate ? <th scope="col">Your rating</th> : null}
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => (
            <tr key={run.id}>
              <td>
                {run.stageKey} #{run.attempt}
              </td>
              <td>
                {run.status}
                {run.errorCode === null ? '' : ` (${run.errorCode})`}
              </td>
              <td>{run.provider}</td>
              <td>{run.model}</td>
              <td>{run.templateVersion}</td>
              <td>{(run.tokensIn ?? 0) + (run.tokensOut ?? 0)}</td>
              <td>US$ {(run.costUsd ?? 0).toFixed(COST_DIGITS)}</td>
              <td>
                {run.durationMs === null ? '—' : `${(run.durationMs / MS_PER_SECOND).toFixed(1)} s`}
              </td>
              {mayRate ? (
                <td>
                  {run.status === 'succeeded' ? (
                    <RateDraft runId={run.id} current={run.myRating} />
                  ) : null}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
