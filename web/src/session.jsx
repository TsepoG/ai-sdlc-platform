// @ts-check
import { Outlet, useOutletContext } from 'react-router';
import { signOut } from './api.js';
import { Layout } from './Layout.jsx';
import { SignIn } from './SignIn.jsx';
import { Status } from './Status.jsx';
import { useApi } from './use-api.js';

/**
 * @typedef {object} Me
 * @property {string} id User ID.
 * @property {string} name Display name.
 * @property {string | null} email Email.
 * @property {string[]} roles Platform roles.
 */

/**
 * The session gate around every screen: sign-in when there is no session, "no access" when the
 * person has no role, otherwise the layout with the screen.
 * @returns {import('react').ReactElement} What to show.
 */
export function SessionGate() {
  const me = useApi('/me');
  if (me.status === 'error' && 'status' in me.error && me.error.status === 401) {
    return <SignIn onSignedIn={me.reload} />;
  }
  if (me.status !== 'ready') {
    return (
      <main className="narrow">
        <Status load={me} />
      </main>
    );
  }
  const person = /** @type {Me} */ (me.data);
  if (person.roles.length === 0) {
    return <NoAccess me={person} />;
  }
  return (
    <Layout me={person}>
      <Outlet context={person} />
    </Layout>
  );
}

/**
 * Signed in, but no group gives a platform role.
 * @param {{ me: Me }} props Who is signed in.
 * @returns {import('react').ReactElement} The screen.
 */
function NoAccess({ me }) {
  return (
    <main className="narrow">
      <h1>No access</h1>
      <p>
        You are signed in as {me.name}
        {me.email === null ? '' : ` (${me.email})`}, but you have no role on the platform yet. Ask a
        platform admin to add you to a group.
      </p>
      <button type="button" onClick={signOut}>
        Sign out
      </button>
    </main>
  );
}

/**
 * The signed-in person, for screens inside the session gate.
 * @returns {Me} Who is signed in.
 */
export function useMe() {
  return /** @type {Me} */ (useOutletContext());
}
