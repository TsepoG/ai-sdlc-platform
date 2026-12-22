// @ts-check
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { AgentRuns } from './AgentRuns.jsx';
import { DecidePanel, Questions, Readiness, RerunAgent, SubmitPackage } from './Review.jsx';
import { useMe } from './session.jsx';
import { Status } from './Status.jsx';
import { Timeline } from './Timeline.jsx';
import { useApi } from './use-api.js';

/** How the agent's status reads on the page. */
const AGENT_STATUS = /** @type {Record<string, string>} */ ({
  queued: 'Agent queued…',
  running: 'Agent drafting…',
  paused: 'Paused — the agent failed; it needs a re-run',
  succeeded: 'Agent draft ready',
  failed: 'Agent run failed',
  superseded: 'Agent draft discarded (the stage moved on)',
});

const HASH_SHOWN = 12;

/**
 * An Initiative: where it stands, stage by stage, with its outputs, packages and gates.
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
      {view.stageRuns.map((run) => (
        <StageRun key={run.id} run={run} reload={initiative.reload} />
      ))}
      <AgentRuns initiativeId={view.id} />
      <Timeline initiativeId={view.id} />
    </>
  );
}

/**
 * One stage run: its step under way, the agent, its outputs, packages and gates, with what the
 * person may do there. Hiding an action is only a convenience: the server checks every call.
 * @param {{ run: import('./types.js').StageRunView, reload: () => void }} props Run and reload.
 * @returns {import('react').ReactElement} The section.
 */
function StageRun({ run, reload }) {
  const me = useMe();
  // A refused decision's message lives here: the reload after it closes the gate's form.
  const [conflict, setConflict] = useState(/** @type {string | null} */ (null));
  // Open gates for the person's roles, each with the package it decides.
  const deciding = run.gates.flatMap((gate) => {
    const pkg = run.packages.find((each) => each.id === gate.packageId);
    return gate.state === 'open' && me.roles.includes(gate.approverRole) && pkg !== undefined
      ? [{ gate, packageHash: pkg.packageHash }]
      : [];
  });
  const current = run.steps.find((step) => ['running', 'waiting', 'paused'].includes(step.state));
  return (
    <section aria-label={`${run.stageKey} attempt ${run.attempt}`}>
      <h2>
        {run.stageKey} — attempt {run.attempt} ({run.state})
      </h2>
      <p>
        Step: {current === undefined ? 'none under way' : `${current.stepKey} (${current.state})`}
      </p>
      <AgentLine agent={run.agent} />
      <RerunAgent run={run} reload={reload} />
      <h3>Outputs</h3>
      <ul>
        {run.artifacts.map((artifact) => (
          <li key={artifact.id}>
            {artifact.title}:{' '}
            {artifact.latestVersionId === null ? (
              <span className="muted">no version yet</span>
            ) : (
              <Link to={`/versions/${artifact.latestVersionId}`}>
                version {artifact.latestNumber}
              </Link>
            )}
          </li>
        ))}
      </ul>
      {run.packages.length === 0 ? null : (
        <>
          <h3>Review packages</h3>
          <ul>
            {run.packages.map((pkg) => (
              <li key={pkg.id}>
                Package <code>{pkg.packageHash.slice(0, HASH_SHOWN)}</code>: {pkg.status}
                {run.gates
                  .filter((gate) => gate.packageId === pkg.id)
                  .map((gate) => (
                    <span key={gate.id}>
                      {' '}
                      · gate for {gate.approverRole}: {gate.state}
                    </span>
                  ))}
              </li>
            ))}
          </ul>
        </>
      )}
      <Questions run={run} reload={reload} />
      <Readiness run={run} />
      <SubmitPackage run={run} reload={reload} />
      {conflict !== null && (
        <p role="alert" className="error">
          {conflict}
        </p>
      )}
      {deciding.map(({ gate, packageHash }) => (
        <DecidePanel
          key={gate.id}
          gate={gate}
          packageHash={packageHash}
          reload={reload}
          onConflict={setConflict}
        />
      ))}
    </section>
  );
}

/**
 * What the stage agent is doing, with the latest run's model, tokens and cost.
 * @param {{ agent: import('./types.js').StageRunView['agent'] }} props Agent status.
 * @returns {import('react').ReactElement | null} The line, if the agent was ever asked.
 */
function AgentLine({ agent }) {
  if (agent === null) {
    return null;
  }
  const run = agent.latestRun;
  return (
    <p>
      {AGENT_STATUS[agent.status] ?? agent.status}
      {run === null ? null : (
        <span className="muted">
          {' '}
          — {run.model}, {run.tokensIn + run.tokensOut} tokens, US$ {run.costUsd.toFixed(4)}
          {run.errorCode === null ? '' : `, ${run.errorCode}`}
        </span>
      )}
    </p>
  );
}
