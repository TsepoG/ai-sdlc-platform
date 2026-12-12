// @ts-check
import { useParams } from 'react-router';
import { Status } from './Status.jsx';
import { useApi } from './use-api.js';

/**
 * An Initiative: where it stands, stage by stage.
 * @returns {import('react').ReactElement} The page.
 */
export function InitiativePage() {
  const { id } = useParams();
  const initiative = useApi(`/initiatives/${id}`);
  if (initiative.status !== 'ready') {
    return <Status load={initiative} />;
  }
  const view = /** @type {import('./types.js').InitiativeView} */ (initiative.data);
  return (
    <>
      <h1>
        {view.key} {view.title}
      </h1>
      <p>
        Status: {view.status} · Current stage: {view.currentStageKey}
      </p>
      <ul>
        {view.stageRuns.map((run) => (
          <li key={run.id}>
            {run.stageKey} (attempt {run.attempt}): {run.state}
          </li>
        ))}
      </ul>
    </>
  );
}
