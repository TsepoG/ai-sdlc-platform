// @ts-check
import { NavLink } from 'react-router';
import { signOut } from './api.js';
import { useApi } from './use-api.js';

/**
 * The frame around every signed-in screen: navigation, who is signed in, and sign-out.
 * @param {{ me: { name: string, roles: string[] }, children: import('react').ReactNode }} props Person
 *   and screen.
 * @returns {import('react').ReactElement} The layout.
 */
export function Layout({ me, children }) {
  const permissions = useApi('/me/permissions');
  const mayCreate =
    permissions.status === 'ready' &&
    /** @type {Record<string, boolean>} */ (permissions.data)['initiative.create'] === true;
  return (
    <>
      <header className="top">
        <span className="brand">AI SDLC platform</span>
        <nav aria-label="Main">
          <NavLink to="/" end>
            Inbox
          </NavLink>
          <NavLink to="/initiatives" end>
            Initiatives
          </NavLink>
          {mayCreate ? <NavLink to="/initiatives/new">New request</NavLink> : null}
        </nav>
        <span className="who">
          {me.name} <small>({me.roles.join(', ')})</small>
        </span>
        <button type="button" onClick={signOut}>
          Sign out
        </button>
      </header>
      <main>{children}</main>
    </>
  );
}
