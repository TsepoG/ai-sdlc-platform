// @ts-check
import { Link } from 'react-router';
import { Inbox } from './Inbox.jsx';
import { InitiativePage } from './InitiativePage.jsx';
import { Initiatives } from './Initiatives.jsx';
import { NewRequest } from './NewRequest.jsx';
import { SessionGate } from './session.jsx';

/** The web app is served under this path (ADR 0008). */
export const BASENAME = '/app';

/**
 * A path inside the app that matches no screen.
 * @returns {import('react').ReactElement} The message.
 */
function NotFound() {
  return (
    <>
      <h1>Not found</h1>
      <p>
        <Link to="/">Back to the inbox</Link>
      </p>
    </>
  );
}

/**
 * Every screen, inside the session gate.
 * @type {import('react-router').RouteObject[]}
 */
export const routes = [
  {
    path: '/',
    element: <SessionGate />,
    children: [
      { index: true, element: <Inbox /> },
      { path: 'initiatives', element: <Initiatives /> },
      { path: 'initiatives/new', element: <NewRequest /> },
      { path: 'initiatives/:id', element: <InitiativePage /> },
      { path: '*', element: <NotFound /> },
    ],
  },
];
