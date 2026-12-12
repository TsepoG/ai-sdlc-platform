// @ts-check
import { Link } from 'react-router';
import { Status } from './Status.jsx';
import { useApi } from './use-api.js';

/**
 * Home: what is waiting for me (GET /me/inbox).
 * @returns {import('react').ReactElement} The inbox.
 */
export function Inbox() {
  const inbox = useApi('/me/inbox');
  if (inbox.status !== 'ready') {
    return <Status load={inbox} />;
  }
  const { gates, questions, pausedSteps } = /** @type {import('./types.js').InboxView} */ (
    inbox.data
  );
  return (
    <>
      <h1>Inbox</h1>
      <Section title="Waiting for my approval" items={gates} empty="Nothing to approve.">
        {(/** @type {import('./types.js').GateItem} */ gate) => (
          <li key={gate.gateRunId}>
            <Link to={`/initiatives/${gate.initiativeId}`}>
              {gate.initiativeKey} {gate.title}
            </Link>{' '}
            — {gate.stageKey}, as {gate.approverRole}
            {gate.dueAt === null ? null : <> (due {new Date(gate.dueAt).toLocaleString()})</>}
          </li>
        )}
      </Section>
      <Section
        title="Blocking questions on my Initiatives"
        items={questions}
        empty="No open blocking questions."
      >
        {(/** @type {import('./types.js').QuestionItem} */ question) => (
          <li key={question.questionId}>
            <Link to={`/initiatives/${question.initiativeId}`}>
              {question.initiativeKey} {question.title}
            </Link>
            : {question.text}
          </li>
        )}
      </Section>
      <Section
        title="Agent drafts that need a re-run"
        items={pausedSteps}
        empty="No paused agent drafts."
      >
        {(/** @type {import('./types.js').PausedStepItem} */ step) => (
          <li key={step.stepRunId}>
            <Link to={`/initiatives/${step.initiativeId}`}>
              {step.initiativeKey} {step.title}
            </Link>{' '}
            — {step.stageKey}: paused after the agent failed
          </li>
        )}
      </Section>
    </>
  );
}

/**
 * One list of the inbox.
 * @template T
 * @param {{ title: string, items: T[], empty: string, children: (item: T) => import('react').ReactNode }} props
 *   Heading, items, what to say when there are none, and how to show one.
 * @returns {import('react').ReactElement} The section.
 */
function Section({ title, items, empty, children }) {
  return (
    <section>
      <h2>{title}</h2>
      {items.length === 0 ? <p className="muted">{empty}</p> : <ul>{items.map(children)}</ul>}
    </section>
  );
}
